import { NextResponse } from 'next/server';

import { auth } from '@/app/(auth)/auth';

export const runtime = 'nodejs';

const KEY = /^[A-Za-z0-9:_-]{1,120}$/u;

/** What the signed-in person has done in their cards, kept by the Companion Runtime so it follows them between devices. */
async function runtimeState(query: string, init?: RequestInit) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const base = process.env.COMPANION_RUNTIME_URL?.trim().replace(/\/$/u, '');
  const secret = (process.env.COMPANION_RUNTIME_KEY || process.env.COMPANION_RUNTIME_SECRET)?.trim();
  if (!base || !secret) return NextResponse.json({ error: 'Unavailable' }, { status: 503 });
  const upstream = await fetch(`${base}/v1/users/${encodeURIComponent(session.user.id)}/card-state?companion_id=sophie${query}`, {
    ...init,
    headers: { 'X-Companion-Runtime-Key': secret, 'Content-Type': 'application/json' },
    cache: 'no-store',
  });
  return NextResponse.json(upstream.ok ? await upstream.json() : { error: 'Not saved' }, { status: upstream.ok ? 200 : 502 });
}

export async function GET(request: Request) {
  const prefix = new URL(request.url).searchParams.get('prefix') ?? '';
  if (!KEY.test(prefix)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return runtimeState(`&prefix=${encodeURIComponent(prefix)}`);
}

export async function PUT(request: Request) {
  const body = await request.text();
  if (body.length > 9000) return NextResponse.json({ error: 'Too large' }, { status: 413 });
  return runtimeState('', { method: 'PUT', body });
}
