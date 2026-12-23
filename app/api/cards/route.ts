import { NextResponse } from 'next/server';

import { auth } from '@/app/(auth)/auth';

export const runtime = 'nodejs';

const ID = /^[A-Za-z0-9_-]{1,80}$/;

/**
 * The bytes behind a card, fetched from the Companion Runtime for the signed-in
 * person only. The browser never sees the Runtime or its key.
 */
export async function GET(request: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const params = new URL(request.url).searchParams;
  const kind = params.get('kind');
  const id = params.get('id') ?? '';
  const format = params.get('format') ?? 'pdf';
  const base = process.env.COMPANION_RUNTIME_URL?.trim().replace(/\/$/u, '');
  const secret = (process.env.COMPANION_RUNTIME_KEY || process.env.COMPANION_RUNTIME_SECRET)?.trim();
  if (!base || !secret) return NextResponse.json({ error: 'Unavailable' }, { status: 503 });
  if (kind !== 'jobs' && !ID.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const user = encodeURIComponent(session.user.id);
  const url =
    kind === 'artifact'
      ? `${base}/v1/users/${user}/artifacts/${id}/content?companion_id=sophie`
      : kind === 'document' && ['pdf', 'docx', 'md'].includes(format)
        ? `${base}/v1/users/${user}/documents/${id}/export?companion_id=sophie&format=${format}`
        : kind === 'content'
          ? `${base}/v1/content/${id}/media?companion_id=sophie`
          : kind === 'video'
            ? `${base}/v1/users/${user}/videos/${id}?companion_id=sophie`
            : kind === 'audio'
              ? `${base}/v1/users/${user}/audio/${id}?companion_id=sophie`
              : kind === 'job'
                ? `${base}/v1/users/${user}/jobs/${id}?companion_id=sophie`
                : kind === 'jobs'
                  ? `${base}/v1/users/${user}/jobs?companion_id=sophie`
                  : null;
  if (!url) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const upstream = await fetch(url, { headers: { 'X-Companion-Runtime-Key': secret }, cache: 'no-store' });
  // A clip or piece of music still being made: the card asks again.
  if (upstream.status === 202) return new NextResponse(null, { status: 202 });
  if (!upstream.ok || !upstream.body) return NextResponse.json({ error: 'Not found' }, { status: upstream.status === 410 ? 410 : 404 });

  // The state of background work is read again and again: never cached.
  if (kind === 'job' || kind === 'jobs') return NextResponse.json(await upstream.json(), { headers: { 'Cache-Control': 'no-store' } });

  const mime = upstream.headers.get('content-type') ?? 'application/octet-stream';
  // Pictures, audio and video play in the page; everything else downloads.
  const inline = /^(image|audio|video)\//u.test(mime) && !mime.includes('svg');
  const disposition = inline
    ? 'inline'
    : (upstream.headers.get('content-disposition') ?? 'attachment');
  return new NextResponse(upstream.body, {
    headers: {
      'Content-Type': mime,
      'Content-Disposition': disposition,
      'Cache-Control': 'private, max-age=300',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
