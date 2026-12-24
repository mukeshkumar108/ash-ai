import 'server-only';

/** A request to the Companion Runtime, for one person, with the app's own key. */
export function runtimeFetch(path: string, init: RequestInit = {}) {
  const base = process.env.COMPANION_RUNTIME_URL?.trim().replace(/\/$/u, '');
  const secret = (process.env.COMPANION_RUNTIME_KEY || process.env.COMPANION_RUNTIME_SECRET)?.trim();
  if (!base || !secret) throw new Error('Companion Runtime is not configured');
  return fetch(`${base}${path}`, { ...init, headers: { 'X-Companion-Runtime-Key': secret, 'content-type': 'application/json' }, cache: 'no-store', signal: AbortSignal.timeout(30_000) });
}
