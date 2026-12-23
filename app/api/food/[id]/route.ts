import { and, eq } from 'drizzle-orm';
import { z } from 'zod';

import { auth } from '@/app/(auth)/auth';
import { db } from '@/lib/db/queries';
import { foodEntry } from '@/lib/db/schema';
import { itemSchema, MEALS } from '@/lib/food';

export const runtime = 'nodejs';

const patch = z.object({
  title: z.string().min(1).max(200).optional(),
  mealType: z.enum(MEALS).optional(),
  eatenAt: z.coerce.date().optional(),
  items: z.array(itemSchema).min(1).max(30).optional(),
});
const UUID = /^[0-9a-f-]{36}$/i;

async function mine(context: { params: Promise<{ id: string }> }) {
  const session = await auth();
  const { id } = await context.params;
  return session?.user && UUID.test(id) ? and(eq(foodEntry.id, id), eq(foodEntry.userId, session.user.id)) : null;
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const where = await mine(context);
  const body = patch.safeParse(await request.json().catch(() => null));
  if (!where) return Response.json({ error: 'Not found' }, { status: 404 });
  if (!body.success || !Object.keys(body.data).length) return Response.json({ error: 'Bad request' }, { status: 400 });
  const [entry] = await db.update(foodEntry).set(body.data).where(where).returning();
  return entry ? Response.json({ entry }) : Response.json({ error: 'Not found' }, { status: 404 });
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  const where = await mine(context);
  if (!where) return Response.json({ error: 'Not found' }, { status: 404 });
  const [entry] = await db.delete(foodEntry).where(where).returning({ id: foodEntry.id });
  return entry ? Response.json({ ok: true }) : Response.json({ error: 'Not found' }, { status: 404 });
}
