// Analytics events, batched to POST /v1/sdk/events (at most 50 per call).
import type { ApiClient } from './api';

export interface SdkEvent {
  name: string; at: string; placement?: string; rule_id?: string; variant_id?: string;
  paywall_id?: string; product_identifier?: string; params?: Record<string, unknown>;
}

const MAX_BATCH = 50;
const MAX_PARAMS_BYTES = 1000; // the API allows 1 kB
const MAX_BODY_BYTES = 120 * 1024; // the API allows 128 kB
const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;
const FLUSH_MS = 2000;

export class EventQueue {
  private queue: SdkEvent[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private api: ApiClient, private userId: () => string, private signature: () => string | null = () => null, private onTrack: (ev: SdkEvent) => void = () => {}) {}

  track(name: string, fields: Omit<SdkEvent, 'name' | 'at'> = {}): void {
    const ev: SdkEvent = { name, at: new Date().toISOString() };
    for (const k of Object.keys(fields) as (keyof typeof fields)[]) {
      const v = fields[k];
      if (v !== undefined && v !== null) (ev as unknown as Record<string, unknown>)[k] = v;
    }
    // Oversized params are dropped rather than the event.
    if (ev.params && bytes(ev.params) > MAX_PARAMS_BYTES) delete ev.params;
    this.queue.push(ev);
    this.onTrack(ev);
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
   * Sends what is queued. `unload` (the page is going away) uses `navigator.sendBeacon`, falling
   * back to a keepalive request. Nothing is ever retried: a failed batch, and events the API
   * reports as dropped (`202 { accepted, dropped }`, the project's daily cap), are gone.
   */
  async flush(unload = false): Promise<void> {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    while (this.queue.length) {
      const batch = this.queue.splice(0, MAX_BATCH);
      const body: Record<string, unknown> = { app_user_id: this.userId(), events: batch };
      const sig = this.signature();
      if (sig) body.user_signature = sig; // a beacon has no headers
      while (batch.length > 1 && bytes(body) > MAX_BODY_BYTES) this.queue.unshift(batch.pop() as SdkEvent);
      if (unload && this.api.beacon('/events', body)) continue;
      try {
        await this.api.request('POST', '/events', body, { keepalive: unload, timeoutMs: 8000 });
      } catch { /* analytics never break the page */ }
    }
  }
}
