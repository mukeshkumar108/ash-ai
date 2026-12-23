import 'server-only';

import { getMessageCountByUserId } from '@/lib/db/queries';

/**
 * Who may use this deployment and how much. Operator settings, separate from anything the companion is told.
 *   SOPHIE_INVITE_ONLY=true        new accounts only for invited addresses; existing accounts are unaffected
 *   SOPHIE_INVITED_EMAILS=a@x,b@y
 *   ALLOW_GUEST_ACCESS=true        anonymous accounts (off unless set: they make spend unbounded)
 *   SOPHIE_DAILY_MESSAGES=300      messages one account may send in 24 hours
 */
export const guestsAllowed = () => process.env.ALLOW_GUEST_ACCESS === 'true';

export function mayCreateAccount(email: string): boolean {
  if (process.env.SOPHIE_INVITE_ONLY !== 'true') return true;
  const invited = (process.env.SOPHIE_INVITED_EMAILS ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
  return invited.includes(email.trim().toLowerCase());
}

export const DAILY_LIMIT_MESSAGE = 'That is as much as one day allows. It opens up again tomorrow.';

export async function overDailyLimit(userId: string): Promise<boolean> {
  const limit = Number(process.env.SOPHIE_DAILY_MESSAGES ?? 300);
  return (await getMessageCountByUserId({ id: userId, differenceInHours: 24 })) >= limit;
}
