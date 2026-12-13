// Analytics events, batched to POST /v1/sdk/events (at most 50 per call).
import type { ApiClient } from './api';

export interface SdkEvent {
  name: string; at: string; placement?: string; rule_id?: string; variant_id?: string;
  paywall_id?: string; product_identifier?: string; params?: Record<string, unknown>;
}

const MAX_BATCH = 50;
const FLUSH_MS = 2000;

export class EventQueue {
  private queue: SdkEvent[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private api: ApiClient, private userId: () => string) {}

  track(name: string, fields: Omit<SdkEvent, 'name' | 'at'> = {}): void {
    const ev: SdkEvent = { name, at: new Date().toISOString() };
    for (const k of Object.keys(fields) as (keyof typeof fields)[]) {
      const v = fields[k];
      if (v !== undefined && v !== null) (ev as unknown as Record<string, unknown>)[k] = v;
    }
    // The API caps params at 2 kB; drop oversized ones rather than lose the event.
    if (ev.params && JSON.stringify(ev.params).length > 1800) delete ev.params;
    this.queue.push(ev);
    if (this.queue.length >= 20) void this.flush();
    else if (!this.timer) this.timer = setTimeout(() => void this.flush(), FLUSH_MS);
  }

  /** Drops the queue and its timer. */
  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.queue = [];
  }

  /**
   * Sends what is queued. `unload` uses a keepalive request so it survives the page going away
   * (the API authenticates with a header, which `navigator.sendBeacon` cannot send).
   */
  async flush(unload = false): Promise<void> {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    while (this.queue.length) {
      const batch = this.queue.splice(0, MAX_BATCH);
      try {
        await this.api.request('POST', '/events', { app_user_id: this.userId(), events: batch }, { keepalive: unload, timeoutMs: 8000 });
      } catch { /* analytics never break the page; the batch is dropped */ }
    }
  }
}
