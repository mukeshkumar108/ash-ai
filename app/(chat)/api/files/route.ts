import { NextResponse } from 'next/server';

import { auth } from '@/app/(auth)/auth';
import { deleteObject, getObject } from '@/lib/storage';
import { ownsObject } from '@/lib/object-ownership';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const session = await auth();

  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const pathname = searchParams.get('pathname');

  if (!pathname) {
    return NextResponse.json({ error: 'Missing pathname' }, { status: 400 });
  }

  if (!ownsObject(session.user.id, pathname)) {
    return new NextResponse('Not found', { status: 404 });
  }

  try {
    const result = await getObject(pathname);

    if (!result) {
      return new NextResponse('Not found', { status: 404 });
    }

    return new NextResponse(result.stream, {
      headers: {
        'Cache-Control': 'private, no-cache',
        'Content-Type': result.contentType ?? 'application/octet-stream',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    return NextResponse.json({ error: 'Failed to fetch file' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  const session = await auth();

  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const pathname = searchParams.get('pathname');

  if (!pathname) {
    return NextResponse.json({ error: 'Missing pathname' }, { status: 400 });
  }

  if (!ownsObject(session.user.id, pathname)) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  try {
    await deleteObject(pathname);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: 'Failed to delete file' }, { status: 500 });
  }
}
