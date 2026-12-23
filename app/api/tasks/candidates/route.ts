import { NextResponse } from 'next/server';

import { auth } from '@/app/(auth)/auth';
import { listCommitmentCandidates } from '@/lib/synapse-cortex';

export const dynamic = 'force-dynamic';

/** Things the person said they would do that are not yet on their list. They decide whether to add them. */
export async function GET() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const result = await listCommitmentCandidates({ userId: session.user.id, limit: 10 });
  return NextResponse.json(
    { ok: true, data: (result?.candidates ?? []).map((c) => ({ key: c.key, title: c.title })) },
    { headers: { 'cache-control': 'no-store' } },
  );
}
