export function resolveApiBase(): string {
  const configured = import.meta.env.VITE_API_URL?.trim();
  return configured ? configured.replace(/\/+$/, '') : '';
}

/**
 * Resolves the WebSocket URL for `/ws?matchId=<id>&since=<seq>`.
 * Supports:
 *   1. Explicit VITE_WS_URL (e.g., wss://krikbuzz-api.onrender.com/ws)
 *   2. Derived from VITE_API_URL (https:// -> wss://, http:// -> ws://)
 *   3. Same-origin fallback (uses Vite dev proxy in local dev)
 */
export function resolveWsUrl(matchId: string, since: number): string {
  const explicit = import.meta.env.VITE_WS_URL?.trim();
  let base: string;

  if (explicit) {
    base = explicit.replace(/\/+$/, '');
  } else {
    const apiBase = resolveApiBase();
    if (apiBase) {
      base = `${apiBase.replace(/^http/i, 'ws')}/ws`;
    } else {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      base = `${protocol}//${window.location.host}/ws`;
    }
  }

  const params = new URLSearchParams({
    matchId,
    since: String(Math.max(0, Math.floor(since))),
  });
  return `${base}?${params.toString()}`;
}
