import { and, desc, eq, sql } from 'drizzle-orm';

import { auth } from '@/app/(auth)/auth';
import { db } from '@/lib/db/queries';
import { chat, message } from '@/lib/db/schema';
import { runtimeFetch } from '@/lib/runtime-files';

export const runtime = 'nodejs';

/** Every piece of music made in this person's conversations, newest first, from the cards saved on the replies. */
export async function GET() {
  const session = await auth();
  if (!session?.user) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  const rows = await db
    .select({ parts: message.parts, createdAt: message.createdAt })
    .from(message)
    .innerJoin(chat, eq(message.chatId, chat.id))
    .where(and(eq(chat.userId, session.user.id), eq(message.role, 'assistant'), sql`${message.parts}::text ~ '"type": ?"audio"'`))
    .orderBy(desc(message.createdAt))
    .limit(60);
  const songs = rows.flatMap((row) =>
    (row.parts as Array<{ type?: string; data?: Array<{ type?: string; job_id?: string; artifact_id?: string; title?: string; name?: string }> }>)
      .filter((part) => part.type === 'data-cards')
      .flatMap((part) => part.data ?? [])
      .filter((card) => card.type === 'audio')
      .map((card) => ({ jobId: card.job_id ?? null, artifactId: card.artifact_id ?? null, title: card.title ?? card.name ?? 'Untitled', createdAt: row.createdAt.toISOString() })),
  );
  return Response.json({ songs });
}

/** Removes one piece of music: the sound itself, then its card wherever it appears in their conversations. */
export async function DELETE(request: Request) {
  const session = await auth();
  if (!session?.user?.id) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  const params = new URL(request.url).searchParams;
  const jobId = params.get('jobId') ?? '';
  let artifactId = params.get('artifactId') ?? '';
  if (![jobId, artifactId].some(Boolean) || ![jobId, artifactId].every((v) => !v || /^[A-Za-z0-9_-]{1,80}$/.test(v))) return Response.json({ error: 'Not found' }, { status: 404 });
  const user = encodeURIComponent(session.user.id);
  if (!artifactId) {
    const piece = await runtimeFetch(`/v1/users/${user}/audio/${jobId}?companion_id=sophie`);
    if (piece.status === 202) return Response.json({ error: 'It is still being made. Try again in a minute.' }, { status: 409 });
    artifactId = piece.headers.get('x-artifact-id') ?? '';
    await piece.body?.cancel();
  }
  if (artifactId) {
    const removed = await runtimeFetch(`/v1/users/${user}/artifacts/${artifactId}?companion_id=sophie`, { method: 'DELETE' });
    if (!removed.ok && removed.status !== 404) return Response.json({ error: 'It could not be deleted just now.' }, { status: 502 });
  }
  const rows = await db
    .select({ id: message.id, parts: message.parts })
    .from(message)
    .innerJoin(chat, eq(message.chatId, chat.id))
    .where(and(eq(chat.userId, session.user.id), sql`${message.parts}::text ~ '"type": ?"audio"'`));
  type Card = { type?: string; job_id?: string; artifact_id?: string };
  const gone = (card: Card) => card.type === 'audio' && ((jobId && card.job_id === jobId) || (artifactId && card.artifact_id === artifactId));
  for (const row of rows) {
    const parts = row.parts as Array<{ type?: string; data?: Card[] }>;
    if (!parts.some((part) => part.type === 'data-cards' && part.data?.some(gone))) continue;
    await db
      .update(message)
      .set({ parts: parts.map((part) => (part.type === 'data-cards' ? { ...part, data: (part.data ?? []).filter((card) => !gone(card)) } : part)) })
      .where(eq(message.id, row.id));
  }
  return Response.json({ deleted: true });
}
