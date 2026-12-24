import { and, eq, ne } from 'drizzle-orm';
import { type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';

import { auth } from '@/app/(auth)/auth';
import { isIanaTimeZone } from '@/lib/agent/timezone';
import { sendCheckIn } from '@/lib/checkin';
import { db, withQueryContext } from '@/lib/db/queries';
import { checkIn } from '@/lib/db/schema';

export const maxDuration = 300;

const body = z.object({
  enabled: z.boolean().optional(),
  at: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
  timeZone: z.string().max(64).refine(isIanaTimeZone).optional(),
  /** null on signing out: nothing more goes to that phone. */
  pushToken: z.string().max(200).regex(/^Expo(nent)?PushToken\[[^\]]+\]$/).nullable().optional(),
  /** Send one now, to see what it is like. */
  now: z.boolean().optional(),
});

const view = (row?: typeof checkIn.$inferSelect) => ({ enabled: row?.enabled ?? false, at: row?.at ?? '08:00', device: Boolean(row?.pushToken) });

export async function GET() {
  return withQueryContext('GET /api/checkin', async () => {
    const session = await auth();
    if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const [row] = await db.select().from(checkIn).where(eq(checkIn.userId, session.user.id));
    return NextResponse.json(view(row));
  });
}

export async function PUT(request: NextRequest) {
  return withQueryContext('PUT /api/checkin', async () => {
    const session = await auth();
    if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const parsed = body.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Invalid check-in settings' }, { status: 400 });
    const { now, ...changes } = parsed.data;
    // A phone belongs to whoever registered it last.
    if (changes.pushToken) await db.update(checkIn).set({ pushToken: null }).where(and(eq(checkIn.pushToken, changes.pushToken), ne(checkIn.userId, session.user.id)));
    const [row] = await db
      .insert(checkIn)
      .values({ userId: session.user.id, ...changes })
      .onConflictDoUpdate({ target: checkIn.userId, set: { ...changes, userId: session.user.id } })
      .returning();
    const sample = now ? await sendCheckIn(row) : undefined;
    return NextResponse.json({ ...view(row), sample });
  });
}
