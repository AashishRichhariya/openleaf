#!/bin/bash
# Inside the container. Builds and serves the app from the tree run.sh handed over, against DynamoDB
# Local, then runs the suite (or perf). Results go to /out.
#
#   inner.sh test   [playwright args...]   run the suite
#   inner.sh update [playwright args...]   record baselines for the chosen tests
#   inner.sh perf                          this tree against /job/ref.tgz
set -euo pipefail

MODE=$1
shift
OUT=/out
LOGS=$OUT/logs
mkdir -p "$LOGS"

# Only local settings, whatever the host has. No env file reaches /work (checked below).
export AWS_ENDPOINT_URL=http://127.0.0.1:8000 AWS_ENDPOINT_URL_DYNAMODB=http://127.0.0.1:8000 \
  AWS_REGION=ap-south-1 AWS_ACCESS_KEY_ID=local AWS_SECRET_ACCESS_KEY=local AWS_SESSION_TOKEN= \
  AWS_PROFILE= AWS_CONFIG_FILE=/dev/null AWS_SHARED_CREDENTIALS_FILE=/dev/null \
  AWS_EC2_METADATA_DISABLED=true NEXT_PUBLIC_UMAMI_WEBSITE_ID= NEXT_PUBLIC_UMAMI_SCRIPT_URL= NEXT_PUBLIC_UMAMI_HOST_URL= \
  NEXT_TELEMETRY_DISABLED=1
# Logs go to the local receiver below, with a header in the format production uses and a fake
# value. Nothing here names a real backend, and the VERCEL_* values stay unset, so every record
# says deployment.environment.name=local.
OTLP_PORT=4318
export OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:$OTLP_PORT \
  OTEL_EXPORTER_OTLP_HEADERS="Authorization=Basic%20$(printf 'fake:fake' | base64)" \
  VERCEL_ENV= VERCEL_GIT_COMMIT_SHA= VERCEL_REGION=

step() { echo "e2e: $*"; }

# Results are written as root; hand them to the host's user, or a Linux host cannot remove them.
give_back() { chown -R "${HOST_UID:-0}:${HOST_GID:-0}" "$OUT" 2>/dev/null || true; }
trap give_back EXIT

# Unpacks a tree and refuses to go on if it holds any env file.
unpack() {
  local archive=$1 dir=$2 found
  rm -rf "$dir" && mkdir -p "$dir"
  tar -xzf "$archive" -C "$dir" --no-same-owner --warning=no-unknown-keyword
  found=$(cd "$dir" && find . -name '.env*' ! -name '.env.example' -print)
  if [ -n "$found" ]; then
    echo "e2e: refusing to run, env files in the copied tree:" >&2
    echo "$found" >&2
    exit 3
  fi
}

# Installs, builds and starts one copy of the app. Logs go to $LOGS/<label>-*.log.
serve() {
  local dir=$1 table=$2 port=$3 label=$4
  cd "$dir"
  step "$label: installing"
  pnpm install --frozen-lockfile >"$LOGS/$label-install.log" 2>&1 \
    || { tail -30 "$LOGS/$label-install.log"; exit 1; }
  node /opt/e2e/create-table.mjs "$table"
  local cache="/next-cache/$label-${E2E_CACHE_KEY:-default}"
  mkdir -p .next "$cache" && ln -sfn "$cache" .next/cache
  step "$label: building"
  DOCUMENTS_TABLE=$table pnpm build >"$LOGS/$label-build.log" 2>&1 \
    || { tail -40 "$LOGS/$label-build.log"; exit 1; }
  DOCUMENTS_TABLE=$table nohup pnpm start -H 127.0.0.1 -p "$port" >"$LOGS/$label-app.log" 2>&1 &
  for _ in $(seq 1 90); do
    if curl -fs -o /dev/null "http://127.0.0.1:$port/robots.txt"; then
      step "$label: ready on 127.0.0.1:$port"
      return 0
    fi
    sleep 1
  done
  tail -30 "$LOGS/$label-app.log"
  exit 1
}

# The stand-in for an OpenTelemetry backend: keeps what the app sends, for the tests to read.
start_receiver() {
  nohup node /work/tests/e2e/docker/otlp-receiver.mjs "$OTLP_PORT" >"$LOGS/otlp-receiver.log" 2>&1 &
  for _ in $(seq 1 30); do
    if curl -fs -o /dev/null "http://127.0.0.1:$OTLP_PORT/requests"; then return 0; fi
    sleep 0.5
  done
  cat "$LOGS/otlp-receiver.log"
  exit 1
}

pnpm config set store-dir /pnpm-store >/dev/null

unpack /job/tree.tgz /work
step "no env files in /work: $(cd /work && find . -name '.env*' ! -name '.env.example' | wc -l) found"
start_receiver

if [ "$MODE" = perf ]; then
  unpack /job/ref.tgz /ref
  serve /ref openleaf-local-perf-reference 4100 reference
  serve /work openleaf-local-perf-candidate 4200 candidate
  cd /work
  step "perf: reference $(cat /job/ref.name), candidate: this tree"
  node tests/e2e/perf.mjs http://127.0.0.1:4100 openleaf-local-perf-reference \
    http://127.0.0.1:4200 openleaf-local-perf-candidate
  exit $?
fi

serve /work openleaf-local-e2e 4200 app
cd /work
E2E=/work/tests/e2e
export E2E_TABLE=openleaf-local-e2e E2E_BASE_URL=http://127.0.0.1:4200 \
  E2E_OTLP_URL=http://127.0.0.1:$OTLP_PORT E2E_APP_LOG="$LOGS/app-app.log"
if [ "$MODE" = update ]; then
  export E2E_RECORD=1
  set -- --update-snapshots=all "$@"
fi

step "playwright test $*"
status=0
./node_modules/.bin/playwright test -c tests/e2e/playwright.config.ts "$@" || status=$?

if [ "$MODE" = update ] && [ -d "$E2E/.recording" ]; then
  replace=
  if [ -n "${E2E_REPLACE:-}" ]; then
    if [ $status = 0 ]; then replace=--replace
    else step "tests failed: merging into the baselines instead of replacing them, so none is lost"; fi
  fi
  node tests/e2e/merge-recording.mjs $replace || status=1
fi

# Results always, and in update mode what was recorded.
for name in test-results playwright-report; do
  [ -d "$E2E/$name" ] && cp -R "$E2E/$name" "$OUT/"
done
if [ "$MODE" = update ]; then
  for name in expected screenshots .recording; do
    [ -d "$E2E/$name" ] && cp -R "$E2E/$name" "$OUT/"
  done
fi
step "playwright exit code $status"
exit $status
