import { NextResponse } from 'next/server';

import { auth } from '@/app/(auth)/auth';
import { listCommitmentCandidates } from '@/lib/synapse-cortex';
import { listTasksForUser } from '@/lib/tasks/domain';
import { likelySame } from '@/lib/tasks/similar';

export const dynamic = 'force-dynamic';

/** Things the person said they would do that are not yet on their list. They decide whether to add them. */
export async function GET() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const result = await listCommitmentCandidates({ userId: session.user.id, limit: 10 });
  // Not offered again if it is already on the list, or was done in the last fortnight.
  const recent = Date.now() - 14 * 86_400_000;
  const have = (await listTasksForUser(session.user.id)).filter((t) => t.status === 'pending' || (t.completedAt && t.completedAt.getTime() > recent));
  const fresh = (result?.candidates ?? []).filter((c, i, all) => !have.some((t) => likelySame(t.title, c.title)) && all.findIndex((o) => likelySame(o.title, c.title)) === i);
  return NextResponse.json(
    { ok: true, data: fresh.map((c) => ({ key: c.key, title: c.title })) },
    { headers: { 'cache-control': 'no-store' } },
  );
}
