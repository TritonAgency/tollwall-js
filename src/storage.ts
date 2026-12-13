// localStorage / sessionStorage behind try/catch (private mode, blocked storage, quota), with an
// in-memory fallback so the SDK keeps working for the lifetime of the page.

export interface Store {
  get<T>(key: string): T | null;
  set(key: string, value: unknown): void;
  remove(key: string): void;
}

export function createStore(kind: 'localStorage' | 'sessionStorage', prefix: string): Store {
  const memory: Record<string, string> = {};
  const backend = (): Storage | null => {
    try { return typeof window !== 'undefined' ? window[kind] : null; } catch { return null; }
  };
  return {
    get<T>(key: string): T | null {
      const k = prefix + key;
      let raw: string | null = null;
      try { const b = backend(); raw = b ? b.getItem(k) : null; } catch { /* fall through */ }
      if (raw === null) raw = k in memory ? memory[k] : null;
      if (raw === null) return null;
      try { return JSON.parse(raw) as T; } catch { return null; }
    },
    set(key: string, value: unknown): void {
      const k = prefix + key;
      const raw = JSON.stringify(value);
      memory[k] = raw;
      try { const b = backend(); if (b) b.setItem(k, raw); } catch { /* memory only */ }
    },
    remove(key: string): void {
      const k = prefix + key;
      delete memory[k];
      try { const b = backend(); if (b) b.removeItem(k); } catch { /* ignore */ }
    },
  };
}
