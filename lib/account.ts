import 'server-only';

import { eq, isNull, sql } from 'drizzle-orm';

import { db } from '@/lib/db/queries';
import { accountDeletion } from '@/lib/db/schema';
import { userObjectPrefix } from '@/lib/object-ownership';
import { runtimeFetch } from '@/lib/runtime-files';
import { deleteObject, listObjects } from '@/lib/storage';
import { disconnectGoogle } from '@/lib/workspace-connect';

/**
 * Removes a person: their files, their rows here, then her memory of them. Files and rows go straight away. The memory erasure
 * takes minutes, so it is asked for here and asked again by the scheduled job until the Runtime has verified nothing is left.
 */
export async function deleteAccount(userId: string) {
  await db.insert(accountDeletion).values({ userId }).onConflictDoNothing();
  await disconnectGoogle(userId).catch(() => console.warn('[account] Google could not be disconnected'));
  for (const key of await listObjects(userObjectPrefix(userId))) await deleteObject(key);
  await db.transaction(async (tx) => {
    const chats = sql`(select id from "Chat" where "userId" = ${userId})`;
    for (const table of ['Vote_v2', 'Vote', 'Stream', 'StreamTrace', 'Message_v2', 'Message'])
      await tx.execute(sql`delete from ${sql.identifier(table)} where "chatId" in ${chats}`);
    await tx.execute(sql`delete from "Suggestion" where "userId" = ${userId}`);
    for (const table of ['Chat', 'Document', 'Generation', 'ContinuityBrief'])
      await tx.execute(sql`delete from ${sql.identifier(table)} where "userId" = ${userId}`);
    await tx.execute(sql`delete from companion_runtime_turns where user_id::text = ${userId}`);
    // Everything else that names them goes with the person.
    await tx.execute(sql`delete from "User" where id = ${userId}`);
  });
  await eraseMemory(userId).catch(() => console.warn('[account] memory erasure will be retried'));
}

async function eraseMemory(userId: string) {
  const res = await runtimeFetch(`/v1/users/${encodeURIComponent(userId)}/erase`, { method: 'POST', body: JSON.stringify({ companion_id: 'sophie', confirm: userId }) });
  const body = (await res.json().catch(() => null)) as { status?: string } | null;
  if (body?.status === 'done') await db.update(accountDeletion).set({ memoryErasedAt: new Date() }).where(eq(accountDeletion.userId, userId));
  return body?.status ?? `http_${res.status}`;
}

/** The scheduled job: finish erasures still outstanding. */
export async function finishErasures() {
  const waiting = await db.select().from(accountDeletion).where(isNull(accountDeletion.memoryErasedAt)).limit(5);
  const results: string[] = [];
  for (const row of waiting) results.push(await eraseMemory(row.userId).catch(() => 'unreachable'));
  return results;
}
