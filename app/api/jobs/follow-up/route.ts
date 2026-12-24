import { NextResponse } from 'next/server';
import { z } from 'zod';

import { auth } from '@/app/(auth)/auth';
import { conversationHistoryForRuntime } from '@/lib/ai/relationship/store';
import { companionRuntimeMessageId, executeCompanionRuntimeProactiveTick } from '@/lib/companion-runtime';
import { getChatById, saveMessages } from '@/lib/db/queries';

export const runtime = 'nodejs';

const bodySchema = z.object({ jobId: z.string().regex(/^[A-Za-z0-9_-]{1,80}$/u), timeZone: z.string().max(64).default('Europe/London') });

type Job = { chat_id: string; status: string; heard: boolean; title: string; result?: { summary?: string } };

/**
 * Work she said she would do has finished while nobody was typing: she says what came back, in the conversation it was asked in.
 * Asked for by the screen that is watching the job; the message id comes from the job, so it is only ever said once.
 */
export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  const base = process.env.COMPANION_RUNTIME_URL?.trim().replace(/\/$/u, '');
  const secret = (process.env.COMPANION_RUNTIME_KEY || process.env.COMPANION_RUNTIME_SECRET)?.trim();
  if (!base || !secret) return NextResponse.json({ error: 'Unavailable' }, { status: 503 });

  const userId = session.user.id;
  const found = await fetch(`${base}/v1/users/${encodeURIComponent(userId)}/jobs/${parsed.data.jobId}?companion_id=sophie`, {
    headers: { 'X-Companion-Runtime-Key': secret },
    cache: 'no-store',
  });
  if (!found.ok) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const job = (await found.json()) as Job;
  // Already in a reply of hers, or nothing to report.
  if (job.status !== 'done' || job.heard || !job.result?.summary) return NextResponse.json({ said: false });
  const chat = await getChatById({ id: job.chat_id });
  if (!chat || chat.userId !== userId) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const history = (await conversationHistoryForRuntime(chat.id)).slice(-8);
  const id = companionRuntimeMessageId('follow-up', chat.id, parsed.data.jobId);
  if (!history.length || history.some((m) => m.id === id)) return NextResponse.json({ said: false });
  const result = await executeCompanionRuntimeProactiveTick({
    request_id: id,
    user_id: userId,
    conversation_id: chat.id,
    anchor_message_id: history[history.length - 1].id,
    companion_id: 'sophie',
    trigger: 'follow_up',
    now: new Date().toISOString(),
    timezone: parsed.data.timeZone,
    recent_history: history,
    today: [`You looked into: ${job.title}`, job.result.summary],
  });
  const text = result.outbound_text?.trim();
  if (!result.should_appear || !text) return NextResponse.json({ said: false });
  try {
    await saveMessages({ messages: [{ id, chatId: chat.id, role: 'assistant', parts: [{ type: 'text', text }], attachments: [], createdAt: new Date() }] });
  } catch {
    return NextResponse.json({ said: false }); // two screens asked at once: the other one said it
  }
  return NextResponse.json({ said: true });
}
