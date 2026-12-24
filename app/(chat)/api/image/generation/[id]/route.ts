import { NextResponse } from 'next/server';

import { auth } from '@/app/(auth)/auth';
import { deleteGenerationById, getGenerationById } from '@/lib/db/queries';
import { ownsObject } from '@/lib/object-ownership';
import { deleteObject } from '@/lib/storage';

export async function DELETE(
  _request: Request,
  props: { params: Promise<{ id: string }> },
) {
  const session = await auth();

  if (!session?.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id } = await props.params;

  try {
    // The files go first: a failure leaves a picture that can be deleted again, never a stored file nobody can see.
    const found = await getGenerationById({ id, userId: session.user.id });
    for (const image of (found?.images ?? []) as Array<{ pathname?: string }>) {
      if (ownsObject(session.user.id, image.pathname)) await deleteObject(image.pathname);
    }
    await deleteGenerationById({ id, userId: session.user.id });
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('[image-generation-delete] failed', error);
    return NextResponse.json({ error: 'Failed to delete' }, { status: 500 });
  }
}
