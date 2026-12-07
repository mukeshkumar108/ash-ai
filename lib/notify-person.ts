import 'server-only';

/**
 * Ask the Companion Runtime to reach this person (push / Telegram). The app has
 * already decided to say something; this only delivers it, so there is still
 * exactly one thing deciding when a reminder goes out. Never throws.
 */
export async function runtimeFetch(path: string, init?: RequestInit): Promise<Response | null> {
  const base = process.env.COMPANION_RUNTIME_URL?.trim().replace(/\/$/u, '');
  const secret = (process.env.COMPANION_RUNTIME_KEY || process.env.COMPANION_RUNTIME_SECRET)?.trim();
  if (!base || !secret) return null;
  try {
    return await fetch(`${base}${path}`, {
      ...init,
      cache: 'no-store',
      signal: AbortSignal.timeout(15_000),
      headers: { 'X-Companion-Runtime-Key': secret, 'content-type': 'application/json' },
    });
  } catch {
    return null;
  }
}

export async function notifyPerson(userId: string, kind: string, title: string, body: string) {
  const response = await runtimeFetch(
    `/v1/users/${encodeURIComponent(userId)}/notify?companion_id=sophie`,
    {
      method: 'POST',
      body: JSON.stringify({ kind: kind.slice(0, 40), title: title.slice(0, 200), body: body.slice(0, 2000) }),
    },
  );
  if (!response?.ok) console.warn('[notify] not delivered', { status: response?.status ?? 'unreachable' });
}
