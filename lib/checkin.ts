import 'server-only';

import { randomUUID } from 'node:crypto';
import { and, eq, gte, isNull, lt, ne, or } from 'drizzle-orm';

import { conversationHistoryForRuntime, currentChatAnchorForUser } from '@/lib/ai/relationship/store';
import { executeCompanionRuntimeProactiveTick } from '@/lib/companion-runtime';
import { db, getUserById, saveMessages } from '@/lib/db/queries';
import { calendarEventSync, checkIn } from '@/lib/db/schema';
import { listTasksForUser } from '@/lib/tasks/domain';

type Settings = typeof checkIn.$inferSelect;
/** Sent from the chosen time until this long after, so a late run still sends it and a much later one does not. */
const WINDOW_MINUTES = 120;

function local(now: Date, timeZone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  return { day: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute), clock: `${parts.hour}:${parts.minute}` };
}

/** What the app itself holds for today, one line each. */
async function todayFor(userId: string, timeZone: string, now: Date) {
  const today = local(now, timeZone).day;
  const lines: string[] = [];
  for (const task of await listTasksForUser(userId, { status: 'pending' })) {
    const at = task.reminders.map((r) => r.startAt).filter(Boolean).sort((a, b) => Number(a) - Number(b))[0] ?? task.dueAt;
    if (at && local(new Date(at), timeZone).day === today) lines.push(`On their to-do list today: ${task.title} (${local(new Date(at), timeZone).clock})`);
  }
  const events = await db
    .select()
    .from(calendarEventSync)
    .where(and(eq(calendarEventSync.userId, userId), gte(calendarEventSync.startAt, new Date(now.getTime() - 14 * 3_600_000)), lt(calendarEventSync.startAt, new Date(now.getTime() + 24 * 3_600_000))));
  for (const event of events) {
    if (event.startAt && event.title && local(event.startAt, timeZone).day === today)
      lines.push(`In their calendar today: ${event.title}${event.allDay ? '' : ` (${local(event.startAt, timeZone).clock})`}`);
  }
  return lines.slice(0, 12);
}

async function push(token: string, body: string, chatId: string) {
  const response = await fetch('https://exp.host/--/api/v2/push/send', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ to: token, title: 'Sophie', body, sound: 'default', data: { chatId } }),
    signal: AbortSignal.timeout(15_000),
  });
  const result = (await response.json().catch(() => null)) as { data?: { status?: string; details?: { error?: string } } } | null;
  return { ok: response.ok && result?.data?.status === 'ok', gone: result?.data?.details?.error === 'DeviceNotRegistered' };
}

/** Writes the check-in, puts it in the latest conversation so a reply carries on from it, and sends it to the phone. */
export async function sendCheckIn(settings: Settings, now = new Date()) {
  const { userId, timeZone } = settings;
  const anchor = await currentChatAnchorForUser(userId);
  if (!anchor) return { sent: false as const, reason: 'no_conversation_yet' };
  const person = await getUserById(userId);
  const result = await executeCompanionRuntimeProactiveTick({
    request_id: randomUUID(),
    user_id: userId,
    conversation_id: anchor.chatId,
    anchor_message_id: anchor.anchorMessageId,
    companion_id: 'sophie',
    trigger: 'morning_checkin',
    now: now.toISOString(),
    timezone: timeZone,
    recent_history: (await conversationHistoryForRuntime(anchor.chatId)).slice(-8),
    today: await todayFor(userId, timeZone, now),
    earlier: settings.recent.slice(-5),
    trusted_user_context: person?.rpLocation ? { profile: { home_town: person.rpLocation, time_zone: timeZone } } : undefined,
  });
  const text = result.outbound_text?.trim();
  if (!result.should_appear || !text) return { sent: false as const, reason: result.reason };
  await saveMessages({
    messages: [{ id: randomUUID(), chatId: anchor.chatId, role: 'assistant', parts: [{ type: 'text', text }], attachments: [], createdAt: new Date() }],
  });
  await db.update(checkIn).set({ recent: [...settings.recent, text].slice(-5) }).where(eq(checkIn.userId, userId));
  if (!settings.pushToken) return { sent: false as const, reason: 'no_device', text };
  const delivery = await push(settings.pushToken, text, anchor.chatId);
  if (delivery.gone) await db.update(checkIn).set({ pushToken: null }).where(eq(checkIn.userId, userId));
  return { sent: delivery.ok, reason: delivery.ok ? 'delivered' : 'push_failed', text };
}

export async function runCheckIns(now = new Date()) {
  const rows = await db.select().from(checkIn).where(eq(checkIn.enabled, true));
  let sent = 0;
  for (const row of rows) {
    const clock = local(now, row.timeZone);
    const [h, m] = row.at.split(':').map(Number);
    const start = h * 60 + m;
    if (clock.minutes < start || clock.minutes >= start + WINDOW_MINUTES || row.lastSentOn === clock.day) continue;
    // Claimed before writing, so two runs cannot both send it.
    const claimed = await db
      .update(checkIn)
      .set({ lastSentOn: clock.day })
      .where(and(eq(checkIn.userId, row.userId), or(isNull(checkIn.lastSentOn), ne(checkIn.lastSentOn, clock.day))))
      .returning();
    if (!claimed.length) continue;
    try {
      if ((await sendCheckIn(row, now)).sent) sent += 1;
    } catch (error) {
      console.warn('[check-in] failed, will retry', error instanceof Error ? error.message : error);
      await db.update(checkIn).set({ lastSentOn: row.lastSentOn }).where(eq(checkIn.userId, row.userId));
    }
  }
  return { due: rows.length, sent };
}
