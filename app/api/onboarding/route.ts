import { eq } from 'drizzle-orm';
import { z } from 'zod';

import { auth } from '@/app/(auth)/auth';
import { db, getUserById } from '@/lib/db/queries';
import { user } from '@/lib/db/schema';

export const runtime = 'nodejs';

const body = z.object({
  name: z.string().trim().max(60).optional(),
  language: z.enum(['en', 'es']).default('en'),
  ageRange: z.string().max(20).optional(),
  interests: z.array(z.string().max(40)).max(12).default([]),
});

/** What the person chose on first launch. `done` says whether to show the welcome again. */
export async function GET() {
  const session = await auth();
  if (!session?.user) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  const profile = await getUserById(session.user.id);
  const chosen = (profile?.preferences ?? null) as { onboardedAt?: string } | null;
  return Response.json({ done: Boolean(chosen?.onboardedAt), name: profile?.displayName ?? '', language: profile?.languagePreference ?? 'en', preferences: chosen });
}

export async function PUT(request: Request) {
  const session = await auth();
  if (!session?.user) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Bad request' }, { status: 400 });
  const { name, language, ageRange, interests } = parsed.data;
  await db
    .update(user)
    .set({ ...(name ? { displayName: name } : {}), languagePreference: language, preferences: { ageRange: ageRange ?? null, interests, onboardedAt: new Date().toISOString() } })
    .where(eq(user.id, session.user.id));
  return Response.json({ ok: true });
}
