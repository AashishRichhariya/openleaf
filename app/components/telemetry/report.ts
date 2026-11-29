/*
 * The only telemetry code in the first-load bundle: puts an event in the queue the inline stub
 * created (stub.ts), which the sender drains once it has loaded after the page (sender.ts).
 */

export type ClientEventFields = Record<string, string | number | boolean | undefined>;

export interface ClientEvent extends ClientEventFields {
  event: string;
}

declare global {
  interface Window {
    __olLog?: ClientEvent[];
  }
}

export function reportClientEvent(event: ClientEvent): void {
  const queue = typeof window === 'undefined' ? undefined : window.__olLog;
  if (queue && queue.length < 20) queue.push(event);
}
