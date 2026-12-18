import 'server-only';

import { isbot } from 'isbot';

import { cut } from './log';

/*
 * Who made a request, from its User-Agent header, for the logs: `agent` on document.load,
 * slug.create, page.not_found, document.save and legacy-save, and the raw header as `user_agent`
 * for anything but a browser. A browser's user agent is never logged.
 *
 * Order: no header (or a blank one) is `none`; then our lists below, in the order of CATEGORIES
 * (specific before generic); then whatever isbot calls a bot is `bot`; everything else is
 * `browser`. Matching ignores case. Each list is compiled once, into one regular expression, when
 * the module loads.
 *
 * Every entry has a real example user agent that the tests send (tests/e2e/support/agents.ts says
 * where each comes from: the operator's documentation or source where there is one, else isbot's
 * fixtures; vercel-screenshot's is unverified). Honest bots name themselves; a scanner pretending
 * to be Chrome is a `browser` here.
 */

export type Agent =
  | 'browser'
  | 'preview'
  | 'search'
  | 'ai-crawler'
  | 'ai-user'
  | 'seo'
  | 'monitor'
  | 'script'
  | 'scanner'
  | 'bot'
  | 'none';

/** A list entry: a piece of the user agent (any case), or a pattern where that is too loose */
type Entry = string | RegExp;

/** Link previews of chat and social apps */
export const PREVIEW: readonly Entry[] = [
  // WhatsApp (`WhatsApp/2.22.20.72 A`); Signal's apps send `WhatsApp/2` too. Only at the start:
  // no browser sends it there
  /^whatsapp\b/,
  'telegrambot',
  'discordbot',
  'slackbot-linkexpanding',
  'slack-imgproxy',
  // Facebook, Messenger and Instagram; also KakaoTalk (`kakaotalk-scrap`), LINE (`line-poker`) and
  // iMessage (`... facebookexternalhit/1.1 Facebot Twitterbot/1.0`), which add it to their own
  'facebookexternalhit',
  // Not `facebot/1.6.5 ... Electron`: a desktop Messenger client, a person
  /facebot(?!\/\d+\.\d+\.\d)/,
  'twitterbot',
  'linkedinbot',
  'skypeuripreview',
  // Teams and Outlook
  'microsoftpreview',
  'redditbot',
  // Not `[Pinterest/Android]`: the app's browser
  /pinterestbot|^pinterest\/0\./,
  'snap url preview',
  // Only at the start: Viber's in-app browser ends its user agent with `Viber/11.9.5.8`
  /^viber/,
  // Not `kakaotalk`: KakaoTalk's in-app browser
  'kakaotalk-scrap',
  'line-poker',
  'iframely',
  'embedly',
  // Mastodon servers: `Mastodon/4.3.2 (http.rb/5.2.0; +https://mastodon.social/)`, and before 4.x
  // `http.rb/3.2.0 (Mastodon/2.4.3; +https://uwu.social/)`. Not `Mastodon/` alone: an app could say it
  /mastodon\/\d[^)]*\(http\.rb|http\.rb\/[\d.]+ \(mastodon\//,
  // Bluesky
  'cardyb',
  'vkshare',
  'googlemessages',
  // With its `)`: Googlebot's `Web Preview Analytics` isn't one
  'google web preview)',
  'yahoo link preview',
  // Matrix (Element) servers' URL previews. Not `synapse` alone: an HTTP library of that name
  'synapse (bot',
  // Misskey
  'summalybot',
  'steamchaturllookup',
  'mattermost-bot',
  'bitrix link preview',
  'discourse forum onebox',
  'quora link preview',
];

/**
 * Search engines' crawlers and tools.
 *
 * Not here: Google-Extended and Applebot-Extended. They are robots.txt names only; those fetches
 * arrive as Googlebot and Applebot (search).
 */
export const SEARCH: readonly Entry[] = [
  'googlebot',
  'google-inspectiontool',
  'storebot-google',
  'adsbot-google',
  // AdSense
  'mediapartners-google',
  'googleother',
  'google-safety',
  'feedfetcher-google',
  'googleproducer',
  'google-site-verification',
  'apis-google',
  // Also Bing Ads' adidxbot, whose user agent links to bingbot.htm
  'bingbot',
  'adidxbot',
  'bingpreview',
  'duckduckbot',
  // Not `yandex`: Yandex's browser (YaBrowser)
  /yandex(?:bot|mobilebot|images|video|media)\//,
  'baiduspider',
  'applebot',
  'petalbot',
  'seznambot',
  // Naver. Not `naver`: its app's browser
  /\byeti\//,
  // Not `sogou`: Sogou's mobile browser
  /sogou.{0,12}spider/,
  /qwant(?:bot|ify)/,
  'mojeekbot',
  'kagibot',
  'coccocbot',
  // Not `daum` alone: it is inside other words
  /\bdaum\//,
  'yahoo! slurp',
];

/** AI crawlers: they collect pages for training, or index them for an AI's answers */
export const AI_CRAWLER: readonly Entry[] = [
  'gptbot',
  // ChatGPT search's index
  'oai-searchbot',
  'claudebot',
  'claude-searchbot',
  // Anthropic's older names, no longer documented
  'anthropic-ai',
  'claude-web',
  'perplexitybot',
  // Common Crawl, which AI training uses
  'ccbot',
  // ByteDance
  'bytespider',
  'amazonbot',
  'amzn-searchbot',
  'meta-externalagent',
  'meta-webindexer',
  // Cohere's old name: its page lists no crawler today
  'cohere-ai',
  'diffbot',
  // You.com. Not `ShowyouBot`, another crawler
  /(?:^|[^a-z])youbot/,
  'duckassistbot',
  'mistralai-index',
  'mistralai-training',
  // Allen AI
  'ai2bot',
  'google-cloudvertexbot',
  // Exa. Not `exabot`: Exalead's search crawler
  'exasearchbot',
  // Huawei
  'pangubot',
  'cotoyogi',
];

/**
 * AI assistants and agents fetching a page because a person asked them to. Before AI_CRAWLER:
 * Claude-User's user agent names claudebot@anthropic.com, Amzn-User's links to amazonbot
 */
export const AI_USER: readonly Entry[] = [
  'chatgpt-user',
  'claude-user',
  // A browser Anthropic hosts, acting for a person
  'claude-agent',
  'perplexity-user',
  'mistralai-user',
  'meta-externalfetcher',
  'amzn-user',
  'google-agent',
  // Gemini's notebooks, formerly NotebookLM
  'google-gemininotebook',
  'google-notebooklm',
  'manus-user',
  'devin/',
];

/** SEO tools' crawlers */
export const SEO: readonly Entry[] = [
  // AhrefsBot and AhrefsSiteAudit
  'ahrefs',
  'semrushbot',
  // Semrush's others
  'siteauditbot',
  'splitsignalbot',
  'rytebot',
  // Majestic
  'mj12bot',
  // Moz
  'dotbot',
  'rogerbot',
  'blexbot',
  // Babbar
  'barkrowler',
  'dataforseobot',
  'serpstatbot',
  'serankingbacklinksbot',
  'screaming frog',
  'sitebulb',
  'linkdexbot',
  'megaindex',
  'seokicks',
];

/** Uptime and performance monitors */
export const MONITOR: readonly Entry[] = [
  'uptimerobot',
  'pingdom',
  'statuscake',
  'better uptime bot',
  // Vercel's screenshots of deployments. Not in Vercel's documentation: only a user's forum post
  // shows `vercel-screenshot/1.0`
  'vercel-screenshot',
  'datadogsynthetics',
  'datadog/synthetics',
  'checkly',
  'ohdear',
  'hetrixtools',
  'updown.io',
  // isbot takes it for a browser
  'gtmetrix',
  // Lighthouse and PageSpeed Insights
  'chrome-lighthouse',
  'uptime-kuma',
  'site24x7',
  'freshpingbot',
  'newrelicsynthetics',
  'cloudflare-healthchecks',
  'cloudflare-traffic-manager',
  'nodeping',
];

/**
 * HTTP libraries, command-line tools and headless browsers. Last: preview fetchers, crawlers and
 * monitors run on them, and name themselves first (serpstatbot's user agent holds `curl/7.58.0`)
 */
export const SCRIPT: readonly Entry[] = [
  // At the start: attacks put `curl` and `wget` commands in other headers' values, and user agents
  /^curl\//,
  /^wget2?(?:\/|$)/,
  'python-requests/',
  'python-httpx/',
  'python-urllib/',
  'aiohttp/',
  'go-http-client/',
  'node-fetch',
  'axios/',
  // undici's fetch: `undici` on its own, exactly `node` inside Node. Not `node` anywhere else:
  // Mixnode and NodePing have it
  /^undici$/,
  /^node$/,
  /^bun\//,
  /^deno\//,
  'okhttp/',
  // Java's HttpURLConnection and HttpClient. Not `java` alone: old phones' browsers say `(Java; U; MIDP`
  /(?:^|\s)java\/\d/,
  'java-http-client/',
  'apache-httpclient/',
  // Not `libwww` alone: the Lynx browser
  'libwww-perl',
  'scrapy/',
  'postmanruntime/',
  'guzzlehttp/',
  // Ruby's Net::HTTP
  /^ruby$/,
  /^faraday v/,
  '(dart:io)',
  'httpie/',
  /^fasthttp/,
  'headlesschrome',
  'phantomjs',
];

/** Port and vulnerability scanners */
export const SCANNER: readonly Entry[] = [
  'zgrab',
  'masscan',
  // ProjectDiscovery's Nuclei. At the start: `nuclei` is a word
  /^nuclei\b/,
  // Not `nmap` alone: it is inside attack payloads (`ConfigurationMap`)
  'nmap scripting engine',
  'censysinspect',
  // Palo Alto's Cortex Xpanse. At the start: `expanse` is a word
  /^expanse\b/,
  // LeakIX
  'l9explore',
  'l9tcpid',
  'l9scan',
  'internetmeasurement',
  'modatscanner',
  'bitsightbot',
  'netcraftsurveyagent',
  'keydrop',
  'visionheight.com/scan',
  'nessus',
  '(compatible; qualys',
  'openvas',
  'nikto',
  'sqlmap/',
  'wpscan',
  'acunetix',
];

// Specific before generic: a preview fetcher or a named crawler wins over the library it runs on
const CATEGORIES: ReadonlyArray<readonly [Agent, readonly Entry[]]> = [
  ['preview', PREVIEW],
  ['ai-user', AI_USER],
  ['ai-crawler', AI_CRAWLER],
  ['search', SEARCH],
  ['seo', SEO],
  ['monitor', MONITOR],
  ['scanner', SCANNER],
  ['script', SCRIPT],
];

// An empty entry would match every user agent, and log every browser's: refused, like a regular
// expression with flags or groups, which would change once the entries are joined into one
for (const [agent, entries] of CATEGORIES) {
  for (const entry of entries) {
    const bad = typeof entry === 'string' ? !entry.trim() : !entry.source || !!entry.flags || /\((?!\?)/.test(entry.source.replace(/\\./g, ''));
    if (bad) throw new Error(`server/agent.ts: unusable ${agent} entry ${String(entry)}`);
  }
}

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** One case-insensitive expression per category, built once */
const MATCHERS: ReadonlyArray<readonly [Agent, RegExp]> = CATEGORIES
  .filter(([, entries]) => entries.length > 0)
  .map(([agent, entries]) => [
    agent,
    new RegExp(entries.map((entry) => (typeof entry === 'string' ? escape(entry) : entry.source)).join('|'), 'i'),
  ]);

/** The longest user agent logged */
export const MAX_USER_AGENT = 200;

export interface Visitor {
  agent: Agent;
  /** The user agent, cut to MAX_USER_AGENT characters: never set for a browser */
  userAgent?: string;
}

/** What kind of visitor sent this User-Agent header */
export function classifyAgent(userAgent: string | null | undefined): Visitor {
  if (!userAgent?.trim()) return { agent: 'none' };
  const logged = cut(userAgent, MAX_USER_AGENT);
  for (const [agent, matcher] of MATCHERS) {
    if (matcher.test(userAgent)) return { agent, userAgent: logged };
  }
  if (isbot(userAgent)) return { agent: 'bot', userAgent: logged };
  return { agent: 'browser' };
}

/** The log fields of a request's visitor */
export interface AgentFields {
  agent: Agent;
  user_agent?: string;
}

/** The log fields of a request's User-Agent header: `agent`, and `user_agent` unless a browser */
export function agentFields(userAgent: string | null | undefined): AgentFields {
  const { agent, userAgent: logged } = classifyAgent(userAgent);
  return logged === undefined ? { agent } : { agent, user_agent: logged };
}
