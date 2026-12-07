import { NextResponse } from 'next/server';

import { auth } from '@/app/(auth)/auth';
import { runtimeFetch } from '@/lib/notify-person';

export const runtime = 'nodejs';

/** Whether this person can be reached, and the key a browser needs to subscribe. */
export async function GET() {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const user = encodeURIComponent(session.user.id);
  const [key, channels] = await Promise.all([
    runtimeFetch('/v1/notifications/push-key'),
    runtimeFetch(`/v1/users/${user}/channels?companion_id=sophie`),
  ]);
  if (!key?.ok || !channels?.ok) return NextResponse.json({ error: 'Unavailable' }, { status: 503 });
  return NextResponse.json({ ...(await key.json()), ...(await channels.json()) });
}

/** Register this browser for the signed-in person, then send one test notification. */
export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const subscription = await request.json().catch(() => null);
  if (!subscription?.endpoint) return NextResponse.json({ error: 'Invalid' }, { status: 400 });
  const user = encodeURIComponent(session.user.id);
  const linked = await runtimeFetch(`/v1/users/${user}/channels/webpush?companion_id=sophie`, {
    method: 'PUT',
    body: JSON.stringify({ target: JSON.stringify(subscription) }),
  });
  if (!linked?.ok) return NextResponse.json({ error: 'Not registered' }, { status: 502 });
  const test = await runtimeFetch(`/v1/users/${user}/notify?companion_id=sophie`, {
    method: 'POST',
    body: JSON.stringify({ kind: 'test', title: 'Sophie', body: 'Notifications are on.' }),
  });
  const result = test?.ok ? await test.json() : { status: 'failed' };
  return NextResponse.json({ status: result.status });
}
