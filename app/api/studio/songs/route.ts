import { and, desc, eq, sql } from 'drizzle-orm';

import { auth } from '@/app/(auth)/auth';
import { db } from '@/lib/db/queries';
import { chat, message } from '@/lib/db/schema';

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
