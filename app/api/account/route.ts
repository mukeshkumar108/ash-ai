import { type NextRequest, NextResponse } from 'next/server';

import { auth } from '@/app/(auth)/auth';
import { deleteAccount } from '@/lib/account';
import { withQueryContext } from '@/lib/db/queries';

export const maxDuration = 120;

/** Permanent. The body must say so, so a stray request cannot do it. */
export async function DELETE(request: NextRequest) {
  return withQueryContext('DELETE /api/account', async () => {
    const session = await auth();
    if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const body = (await request.json().catch(() => null)) as { confirm?: unknown } | null;
    if (body?.confirm !== 'DELETE') return NextResponse.json({ error: 'Not confirmed' }, { status: 400 });
    await deleteAccount(session.user.id);
    return NextResponse.json({ deleted: true });
  });
}
