// Minimal client for the TollWall SDK API (/v1/sdk/*). No cookies, no third parties.
import { TollwallError } from './types';

declare const __VERSION__: string;
export const VERSION: string = __VERSION__;

export interface ApiResponse<T> { status: number; data: T | null; etag: string | null }

export interface ApiClient {
  request<T>(method: 'GET' | 'POST', path: string, body?: unknown, opts?: { etag?: string | null; timeoutMs?: number; keepalive?: boolean }): Promise<ApiResponse<T>>;
}

export function createApi(origin: string, apiKey: string): ApiClient {
  return {
    async request<T>(method: 'GET' | 'POST', path: string, body?: unknown, opts: { etag?: string | null; timeoutMs?: number; keepalive?: boolean } = {}) {
      const headers: Record<string, string> = {
        Authorization: 'Bearer ' + apiKey,
        'X-Tollwall-Platform': 'web',
        'X-Tollwall-Sdk-Version': VERSION,
      };
      try { if (location.hostname) headers['X-Tollwall-App'] = location.hostname; } catch { /* no location */ }
      if (body !== undefined) headers['Content-Type'] = 'application/json';
      if (opts.etag) headers['If-None-Match'] = opts.etag;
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
        throw new TollwallError((err && err.code) || 'http_' + res.status, (err && err.message) || 'TollWall request failed (' + res.status + ')', res.status);
      }
      return { status: res.status, data: json as T, etag };
    },
  };
}
