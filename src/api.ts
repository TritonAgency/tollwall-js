// Minimal client for the TollWall SDK API (/v1/sdk/*). No cookies, no third parties.
import { TollwallError, UserSignatureError } from './types';

declare const __VERSION__: string;
export const VERSION: string = __VERSION__;

export interface ApiResponse<T> { status: number; data: T | null; etag: string | null }

export interface RequestOptions {
  etag?: string | null;
  timeoutMs?: number;
  keepalive?: boolean;
  /** User signature for this call. Omit for the current user's; null for none. */
  signature?: string | null;
}

export interface ApiClient {
  request<T>(method: 'GET' | 'POST', path: string, body?: unknown, opts?: RequestOptions): Promise<ApiResponse<T>>;
  /** Fire-and-forget POST that survives the page going away. False when the browser refused it. */
  beacon(path: string, body: unknown): boolean;
}

/** `signature` returns the current user's signature, or null (anonymous ids are never signed). */
export function createApi(origin: string, apiKey: string, signature: () => string | null = () => null): ApiClient {
  return {
    beacon(path: string, body: unknown): boolean {
      try {
        // A string body goes out as text/plain: no preflight, and the key travels in the query
        // string because a beacon cannot set headers.
        return !!navigator.sendBeacon && navigator.sendBeacon(origin + '/v1/sdk' + path + '?pk=' + encodeURIComponent(apiKey), JSON.stringify(body));
      } catch { return false; }
    },
    async request<T>(method: 'GET' | 'POST', path: string, body?: unknown, opts: RequestOptions = {}) {
      const headers: Record<string, string> = {
        Authorization: 'Bearer ' + apiKey,
        'X-Tollwall-Platform': 'web',
        'X-Tollwall-Sdk-Version': VERSION,
      };
      try { if (location.hostname) headers['X-Tollwall-App'] = location.hostname; } catch { /* no location */ }
      if (body !== undefined) headers['Content-Type'] = 'application/json';
      if (opts.etag) headers['If-None-Match'] = opts.etag;
      const sig = opts.signature === undefined ? signature() : opts.signature;
      if (sig) headers['X-Tollwall-User-Signature'] = sig;
      const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = ctl ? setTimeout(() => ctl.abort(), opts.timeoutMs || 10000) : null;
      let res: Response;
      try {
        res = await fetch(origin + '/v1/sdk' + path, {
          method, headers, body: body === undefined ? undefined : JSON.stringify(body),
          credentials: 'omit', mode: 'cors', keepalive: !!opts.keepalive, signal: ctl ? ctl.signal : undefined,
        });
      } catch (e) {
        const aborted = !!e && (e as Error).name === 'AbortError';
        throw new TollwallError(aborted ? 'timeout' : 'network', aborted ? 'TollWall request timed out' : 'TollWall is unreachable');
      } finally {
        if (timer) clearTimeout(timer);
      }
      const etag = res.headers.get('ETag');
      if (res.status === 304) return { status: 304, data: null, etag };
      let json: unknown = null;
      try { json = await res.json(); } catch { /* not JSON */ }
      if (!res.ok) {
        const err = (json as { error?: { code?: string; message?: string } } | null)?.error;
        const code = (err && err.code) || 'http_' + res.status;
        const message = (err && err.message) || 'TollWall request failed (' + res.status + ')';
        throw code === 'invalid_user_signature' || code === 'user_signature_required'
          ? new UserSignatureError(code, message, res.status)
          : new TollwallError(code, message, res.status);
      }
      return { status: res.status, data: json as T, etag };
    },
  };
}
