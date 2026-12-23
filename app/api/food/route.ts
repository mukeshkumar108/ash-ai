import { and, desc, eq, gte } from 'drizzle-orm';

import { auth } from '@/app/(auth)/auth';
import { db, getUserById } from '@/lib/db/queries';
import { foodEntry } from '@/lib/db/schema';
import { NotFood, readMeal } from '@/lib/food';
import { ownsObject } from '@/lib/object-ownership';

export const runtime = 'nodejs';
const DAILY = () => Number(process.env.FOOD_DAILY_ENTRIES ?? 30);

export async function GET(request: Request) {
  const session = await auth();
  if (!session?.user) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  const days = Math.min(90, Math.max(1, Number(new URL(request.url).searchParams.get('days')) || 30));
  const entries = await db
    .select()
    .from(foodEntry)
    .where(and(eq(foodEntry.userId, session.user.id), gte(foodEntry.eatenAt, new Date(Date.now() - days * 86400_000))))
    .orderBy(desc(foodEntry.eatenAt))
    .limit(400);
  return Response.json({ entries });
}

/** Log a meal: { text?, photoPathname?, localTime? }. */
export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { text?: unknown; photoPathname?: unknown; localTime?: unknown } | null;
  const text = typeof body?.text === 'string' ? body.text.trim().slice(0, 2000) : '';
  const photo = typeof body?.photoPathname === 'string' ? body.photoPathname : undefined;
  if (!text && !photo) return Response.json({ error: 'Add a photo or say what you had.' }, { status: 400 });
  if (photo && !ownsObject(session.user.id, photo)) return Response.json({ error: 'That photo could not be used.' }, { status: 403 });
  const recent = await db.select({ id: foodEntry.id }).from(foodEntry).where(and(eq(foodEntry.userId, session.user.id), gte(foodEntry.createdAt, new Date(Date.now() - 86400_000))));
  if (recent.length >= DAILY()) return Response.json({ error: 'That is as many meals as one day holds.' }, { status: 429 });
  try {
    const profile = await getUserById(session.user.id);
    const reading = await readMeal({ text, photoPathname: photo, localTime: typeof body?.localTime === 'string' ? body.localTime.slice(0, 40) : new Date().toISOString(), language: profile?.languagePreference || 'en' });
    const [entry] = await db
      .insert(foodEntry)
      .values({ userId: session.user.id, eatenAt: new Date(), mealType: reading.meal, title: reading.title, note: text || null, items: reading.items, photoPathname: photo ?? null })
      .returning();
    return Response.json({ entry });
  } catch (error) {
    if (error instanceof NotFood) return Response.json({ error: 'No food or drink found in that.' }, { status: 422 });
    console.error('[food] failed', error instanceof Error ? error.message : error);
    return Response.json({ error: 'That could not be read. Try again.' }, { status: 502 });
  }
}
