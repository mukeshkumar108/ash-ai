import 'server-only';

import { and, asc, eq, gte, inArray, lte } from 'drizzle-orm';

import { announceTasksChanged } from '@/lib/awareness-events';
import { db } from '@/lib/db/queries';
import {
  task as taskTable,
  taskReminder as taskReminderTable,
  type Task,
  type TaskReminder,
} from '@/lib/db/schema';
import { postObjectState } from '@/lib/synapse-cortex';
import { resolveCurrentBestChatId } from './anchoring';
import { recordTurnAction } from './turn-actions';
import { evaluateCommitment } from './reminder-state';
import { sameTitle } from './similar';
import { nextOccurrence, type Repeat } from './repeat';
import { validTimeZone } from './runtime-view';

/**
 * Canonical task/reminder domain. The app's Postgres is the single source of
 * truth; Synapse-Cortex only derives lifecycle/attention state from these
 * objects via the stable source-link contract (source system `app_task`,
 * object id = task id, version = cortexVersion).
 *
 * Ownership is `userId` alone. `chatId` is origin provenance and may be null
 * (manual/system tasks); the Cortex projection anchors to the user's current
 * best chat at push time when no origin chat exists.
 *
 * Every mutation bumps cortexVersion and pushes deterministically to Cortex.
 * A failed push leaves the row dirty; the cron sweep re-pushes it later, so
 * the projection is eventually consistent without a separate delivery system.
 * Fast-path callers pass `originMessageId` so the background watcher can
 * canonicalize its own same-turn duplicates (reconciliation contract).
 */

export const MAX_REMINDER_WINDOWS = 3;
const CORTEX_PUSH_TIMEOUT_MS = Number(
  process.env.SYNAPSE_CORTEX_INGEST_TIMEOUT_MS ?? 20_000,
);

export type ReminderWindowInput = {
  startAt: Date;
  endAt?: Date | null;
  label?: string | null;
};

export type TaskOrigin =
  | 'conversation'
  | 'manual'
  | 'sophie_accepted'
  | 'api'
  | 'system';

export type CreateTaskInput = {
  userId: string;
  chatId?: string | null;
  title: string;
  notes?: string | null;
  dueAt?: Date | null;
  reminders?: ReminderWindowInput[];
  repeat?: Repeat | null;
  sourceMessageId?: string | null;
  source?: TaskOrigin;
  // Fast-path provenance: enables slow→fast canonicalization in Cortex.
  originMessageId?: string | null;
  originEvidence?: string | null;
  // Candidate promotion provenance (idempotency key).
  materializedCandidateKey?: string | null;
  absorbs?: Array<{ kind: 'expectation' | 'open_loop'; id: string }> | null;
};

export type TaskWithReminders = Task & { reminders: TaskReminder[] };

export type MutationProvenance = {
  originMessageId?: string | null;
  evidenceClass?: string | null;
  evidenceText?: string | null;
};

function isUniqueConstraintError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = (error as { code?: string | number }).code;
  return code === '23505' || code === 23505;
}

/**
 * The TurnAction row is the message-scoped idempotency claim. When a
 * message-scoped action's ledger insert conflicts (no new row), the same
 * logical (message, action, task) was ALREADY applied — the mutation must roll
 * back instead of proceeding without a corresponding ledger row.
 * Message-less (manual UI) actions keep the legacy no-op semantics: the
 * partial unique index collapses them by (user, task), a documented
 * under-specification that does not flow into fast/slow reconciliation.
 */
export class TaskActionAlreadyAppliedError extends Error {
  readonly code = 'TASK_ACTION_ALREADY_APPLIED';

  constructor(taskId: string) {
    super(`task action already applied: ${taskId}`);
    this.name = 'TaskActionAlreadyAppliedError';
  }
}

function normalizeReminderWindows(
  reminders: ReminderWindowInput[] | undefined,
): Array<{ startAt: Date; endAt: Date | null; label: string | null }> {
  return (reminders ?? [])
    .filter(
      (window) =>
        window.startAt instanceof Date &&
        !Number.isNaN(window.startAt.getTime()),
    )
    .slice(0, MAX_REMINDER_WINDOWS)
    .map((window) => ({
      startAt: window.startAt,
      endAt: window.endAt ?? null,
      label: window.label ?? null,
    }));
}

async function pushTaskToCortex(input: {
  userId: string;
  chatId: string | null;
  taskId: string;
  version: number;
  action: 'created' | 'updated' | 'completed' | 'cancelled';
  title: string;
  notes: string | null;
  dueAt: Date | null;
  reminders: Array<{ startAt: Date; endAt: Date | null; label: string | null }>;
  timeZone?: string | null;
  now?: Date;
  originMessageId?: string | null;
  originEvidence?: string | null;
  absorbs?: Array<{ kind: 'expectation' | 'open_loop'; id: string }> | null;
}): Promise<boolean> {
  // Origin chat is provenance only: chatless tasks anchor to the user's
  // current best chat at push time (owner-scoped continuity makes the
  // coordinate irrelevant to visibility).
  let chatId = input.chatId;
  if (!chatId) {
    chatId = await resolveCurrentBestChatId(input.userId);
  }
  const result = await postObjectState(
    {
      userId: input.userId,
      chatId: chatId ?? input.userId,
      now: input.now,
      timeZone: input.timeZone ?? undefined,
      source: {
        system: 'app_task',
        objectId: input.taskId,
        version: input.version,
        kind: 'task',
      },
      action: input.action,
      title: input.title,
      notes: input.notes,
      dueAt: input.dueAt,
      reminderWindows: input.reminders.map((window) => ({
        start: window.startAt,
        end: window.endAt,
        label: window.label,
      })),
      origin: input.originMessageId
        ? {
            messageId: input.originMessageId,
            evidenceSpan: input.originEvidence,
          }
        : null,
      absorbs: input.absorbs ?? null,
    },
    { timeoutMs: CORTEX_PUSH_TIMEOUT_MS },
  );
  if (!result.pushed) {
    console.warn('[tasks] cortex projection push failed (row stays dirty)', {
      taskId: input.taskId,
      action: input.action,
      error: result.error,
    });
  }
  return result.pushed;
}

async function createTaskCore(
  input: CreateTaskInput,
): Promise<TaskWithReminders> {
  const reminders = normalizeReminderWindows(input.reminders);
  const candidateKey = input.materializedCandidateKey ?? null;
  // Something she heard or suggested that is already on the list is that item, not a second one. What the person types themselves is always kept.
  if (input.source === 'conversation' || input.source === 'sophie_accepted' || input.source === undefined) {
    const pending = await db.select().from(taskTable).where(and(eq(taskTable.userId, input.userId), eq(taskTable.status, 'pending')));
    const wanted = input.dueAt ?? reminders[0]?.startAt ?? null;
    const twin = pending.find((t) => sameTitle(t.title, input.title) && (!wanted || (t.dueAt !== null && Math.abs(t.dueAt.getTime() - wanted.getTime()) < 12 * 3_600_000)));
    if (twin) {
      const existing = await getTaskWithReminders(input.userId, twin.id);
      if (existing) return existing;
    }
  }
  let created: Task;
  try {
    // Canonical row + reminders + the created TurnAction commit atomically so a
    // fast/slow reconciliation source can never see a Task without its ledger
    // row (mutation+ledger integrity). The Cortex push stays outside: a failed
    // push leaves the row dirty and the sweep converges it.
    created = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(taskTable)
        .values({
          userId: input.userId,
          // Origin provenance only — nullable for manual/system tasks.
          chatId: input.chatId ?? null,
          title: input.title,
          notes: input.notes ?? null,
          dueAt: input.dueAt ?? null,
          repeat: input.repeat ?? null,
          source: input.source ?? 'conversation',
          sourceMessageId: input.sourceMessageId ?? null,
          materializedCandidateKey: candidateKey,
          status: 'pending',
          cortexVersion: 1,
          cortexDirty: true,
        })
        .returning();
      if (reminders.length) {
        await tx.insert(taskReminderTable).values(
          reminders.map((window) => ({
            taskId: row.id,
            userId: input.userId,
            startAt: window.startAt,
            endAt: window.endAt,
            label: window.label,
            status: 'scheduled' as const,
          })),
        );
      }
      await recordTurnAction(
        {
          userId: input.userId,
          messageId: input.originMessageId ?? null,
          taskId: row.id,
          action: 'created',
          evidenceClass: input.source ?? null,
          evidenceText: input.originEvidence ?? null,
          candidateKey: input.materializedCandidateKey ?? null,
        },
        tx,
      );
      return row;
    });
  } catch (error) {
    // Candidate promotion idempotency: the (userId, materializedCandidateKey)
    // unique index rejects a second materialization of the same candidate under
    // retries/races. The whole insert transaction rolled back; return the
    // already-materialized task instead of failing.
    if (candidateKey && isUniqueConstraintError(error)) {
      const [existing] = await db
        .select()
        .from(taskTable)
        .where(
          and(
            eq(taskTable.userId, input.userId),
            eq(taskTable.materializedCandidateKey, candidateKey),
          ),
        )
        .limit(1);
      if (existing) {
        const persisted = await getTaskWithReminders(input.userId, existing.id);
        return persisted ?? { ...existing, reminders: [] };
      }
    }
    throw error;
  }

  const pushed = await pushTaskToCortex({
    userId: input.userId,
    chatId: input.chatId ?? null,
    taskId: created.id,
    version: created.cortexVersion,
    action: 'created',
    title: created.title,
    notes: created.notes,
    dueAt: created.dueAt,
    reminders,
    originMessageId: input.originMessageId,
    originEvidence: input.originEvidence,
    absorbs: input.absorbs,
  });
  if (pushed) {
    await markTaskSynced(created.id, created.cortexVersion);
  }
  const persisted = await getTaskWithReminders(input.userId, created.id);
  return persisted ?? { ...created, reminders: [] };
}

async function markTaskSynced(taskId: string, version: number) {
  await db
    .update(taskTable)
    .set({
      cortexSyncedAt: new Date(),
      cortexDirty: false,
      updatedAt: new Date(),
    })
    .where(and(eq(taskTable.id, taskId), eq(taskTable.cortexVersion, version)));
}

async function loadTaskOwned(
  userId: string,
  taskId: string,
): Promise<Task | null> {
  const [row] = await db
    .select()
    .from(taskTable)
    .where(and(eq(taskTable.id, taskId), eq(taskTable.userId, userId)))
    .limit(1);
  return row ?? null;
}

export async function getTaskWithReminders(
  userId: string,
  taskId: string,
): Promise<TaskWithReminders | null> {
  const row = await loadTaskOwned(userId, taskId);
  if (!row) return null;
  const reminders = await db
    .select()
    .from(taskReminderTable)
    .where(eq(taskReminderTable.taskId, taskId))
    .orderBy(asc(taskReminderTable.startAt));
  return { ...row, reminders };
}

export async function listTasksForUser(
  userId: string,
  options: { status?: 'pending' | 'completed' | 'cancelled' } = {},
): Promise<TaskWithReminders[]> {
  const conditions = [eq(taskTable.userId, userId)];
  if (options.status) conditions.push(eq(taskTable.status, options.status));
  const rows = await db
    .select()
    .from(taskTable)
    .where(and(...conditions))
    .orderBy(asc(taskTable.dueAt), asc(taskTable.createdAt));
  if (rows.length === 0) return [];
  const reminders = await db
    .select()
    .from(taskReminderTable)
    .where(
      inArray(
        taskReminderTable.taskId,
        rows.map((row) => row.id),
      ),
    )
    .orderBy(asc(taskReminderTable.startAt));
  return rows.map((row) => ({
    ...row,
    reminders: reminders.filter((reminder) => reminder.taskId === row.id),
  }));
}

export type MutateOutcome = {
  ok: boolean;
  reason?: 'not_found' | 'invalid_state';
  task?: TaskWithReminders;
  evaluation?: ReturnType<typeof evaluateCommitment<TaskReminder>>;
};

async function completeTaskCore(
  userId: string,
  taskId: string,
  options: {
    now?: Date;
    timeZone?: string | null;
    provenance?: MutationProvenance;
  } = {},
): Promise<MutateOutcome> {
  const row = await loadTaskOwned(userId, taskId);
  if (!row) return { ok: false, reason: 'not_found' };
  if (row.status !== 'pending') return { ok: false, reason: 'invalid_state' };
  const now = options.now ?? new Date();
  // Atomic: status transition + reminder cancellation + the completed ledger
  // row commit together or not at all.
  const updated = await db.transaction(async (tx) => {
    const [changed] = await tx
      .update(taskTable)
      .set({
        status: 'completed',
        completedAt: now,
        updatedAt: now,
        cortexVersion: row.cortexVersion + 1,
        cortexDirty: true,
      })
      .where(and(eq(taskTable.id, taskId), eq(taskTable.status, 'pending')))
      .returning();
    if (!changed) return null;
    await tx
      .update(taskReminderTable)
      .set({ status: 'cancelled', updatedAt: now })
      .where(
        and(
          eq(taskReminderTable.taskId, taskId),
          eq(taskReminderTable.status, 'scheduled'),
        ),
      );
    const provenance = options.provenance;
    const claimed = await recordTurnAction(
      {
        userId,
        messageId: provenance?.originMessageId ?? null,
        taskId,
        action: 'completed',
        evidenceClass: provenance?.evidenceClass ?? null,
        evidenceText: provenance?.evidenceText ?? null,
      },
      tx,
    );
    if (claimed === null && provenance?.originMessageId != null) {
      throw new TaskActionAlreadyAppliedError(taskId);
    }
    return changed;
  });
  if (!updated) return { ok: false, reason: 'invalid_state' };
  const provenance = options.provenance;
  const task = await getTaskWithReminders(userId, taskId);
  const pushed = await pushTaskToCortex({
    userId,
    chatId: updated.chatId,
    taskId,
    version: updated.cortexVersion,
    action: 'completed',
    title: updated.title,
    notes: updated.notes,
    dueAt: updated.dueAt,
    reminders: [],
    timeZone: options.timeZone,
    now,
    originMessageId: provenance?.originMessageId,
    originEvidence: provenance?.evidenceText,
  });
  if (pushed) {
    await markTaskSynced(taskId, updated.cortexVersion);
  }
  return { ok: true, task: task ?? undefined };
}

async function cancelTaskCore(
  userId: string,
  taskId: string,
  options: {
    now?: Date;
    timeZone?: string | null;
    provenance?: MutationProvenance;
  } = {},
): Promise<MutateOutcome> {
  const row = await loadTaskOwned(userId, taskId);
  if (!row) return { ok: false, reason: 'not_found' };
  if (row.status !== 'pending') return { ok: false, reason: 'invalid_state' };
  const now = options.now ?? new Date();
  // Atomic: status transition + reminder cancellation + the cancelled ledger
  // row commit together or not at all.
  const updated = await db.transaction(async (tx) => {
    const [changed] = await tx
      .update(taskTable)
      .set({
        status: 'cancelled',
        cancelledAt: now,
        updatedAt: now,
        cortexVersion: row.cortexVersion + 1,
        cortexDirty: true,
      })
      .where(and(eq(taskTable.id, taskId), eq(taskTable.status, 'pending')))
      .returning();
    if (!changed) return null;
    await tx
      .update(taskReminderTable)
      .set({ status: 'cancelled', updatedAt: now })
      .where(
        and(
          eq(taskReminderTable.taskId, taskId),
          eq(taskReminderTable.status, 'scheduled'),
        ),
      );
    const provenance = options.provenance;
    const claimed = await recordTurnAction(
      {
        userId,
        messageId: provenance?.originMessageId ?? null,
        taskId,
        action: 'cancelled',
        evidenceClass: provenance?.evidenceClass ?? null,
        evidenceText: provenance?.evidenceText ?? null,
      },
      tx,
    );
    if (claimed === null && provenance?.originMessageId != null) {
      throw new TaskActionAlreadyAppliedError(taskId);
    }
    return changed;
  });
  if (!updated) return { ok: false, reason: 'invalid_state' };
  const provenance = options.provenance;
  const task = await getTaskWithReminders(userId, taskId);
  const pushed = await pushTaskToCortex({
    userId,
    chatId: updated.chatId,
    taskId,
    version: updated.cortexVersion,
    action: 'cancelled',
    title: updated.title,
    notes: updated.notes,
    dueAt: updated.dueAt,
    reminders: [],
    timeZone: options.timeZone,
    now,
    originMessageId: provenance?.originMessageId,
    originEvidence: provenance?.evidenceText,
  });
  if (pushed) {
    await markTaskSynced(taskId, updated.cortexVersion);
  }
  return { ok: true, task: task ?? undefined };
}

/** Move the due date and shift every scheduled reminder by the same offset. */
async function snoozeTaskCore(
  userId: string,
  taskId: string,
  input: {
    offsetMinutes?: number;
    until?: Date;
    timeZone?: string | null;
    provenance?: MutationProvenance;
  },
): Promise<MutateOutcome> {
  const row = await loadTaskOwned(userId, taskId);
  if (!row) return { ok: false, reason: 'not_found' };
  if (row.status !== 'pending') return { ok: false, reason: 'invalid_state' };
  const now = new Date();
  let nextDue: Date | null = row.dueAt;
  if (input.until) {
    nextDue = input.until;
  } else if (row.dueAt) {
    const offsetMs = (input.offsetMinutes ?? 60) * 60_000;
    nextDue = new Date(row.dueAt.getTime() + offsetMs);
  }
  const reminders = await db
    .select()
    .from(taskReminderTable)
    .where(
      and(
        eq(taskReminderTable.taskId, taskId),
        eq(taskReminderTable.status, 'scheduled'),
      ),
    )
    .orderBy(asc(taskReminderTable.startAt));
  // Shift the reminder set with the due date when one exists; without a due
  // date, snoozing shifts reminders relative to now so they stay meaningful.
  const shiftMs =
    nextDue && row.dueAt ? nextDue.getTime() - row.dueAt.getTime() : null;
  const updatedReminders: Array<{
    startAt: Date;
    endAt: Date | null;
    label: string | null;
  }> = [];
  const provenance = input.provenance;
  // Atomic: reminder shifts + due change + the updated ledger row commit
  // together or not at all.
  const updated = await db.transaction(async (tx) => {
    for (const reminder of reminders) {
      const startAt = shiftMs
        ? new Date(reminder.startAt.getTime() + shiftMs)
        : new Date(now.getTime() + (input.offsetMinutes ?? 60) * 60_000);
      const endAt = shiftMs
        ? reminder.endAt
          ? new Date(reminder.endAt.getTime() + shiftMs)
          : null
        : null;
      await tx
        .update(taskReminderTable)
        .set({ startAt, endAt, updatedAt: now })
        .where(eq(taskReminderTable.id, reminder.id));
      updatedReminders.push({ startAt, endAt, label: reminder.label });
    }
    const [changed] = await tx
      .update(taskTable)
      .set({
        dueAt: nextDue,
        snoozeCount: row.snoozeCount + 1,
        updatedAt: now,
        cortexVersion: row.cortexVersion + 1,
        cortexDirty: true,
      })
      .where(eq(taskTable.id, taskId))
      .returning();
    const claimed = await recordTurnAction(
      {
        userId,
        messageId: provenance?.originMessageId ?? null,
        taskId,
        action: 'updated',
        evidenceClass: provenance?.evidenceClass ?? null,
        evidenceText: provenance?.evidenceText ?? null,
      },
      tx,
    );
    if (claimed === null && provenance?.originMessageId != null) {
      throw new TaskActionAlreadyAppliedError(taskId);
    }
    return changed;
  });
  const task = await getTaskWithReminders(userId, taskId);
  const pushed = await pushTaskToCortex({
    userId,
    chatId: updated.chatId,
    taskId,
    version: updated.cortexVersion,
    action: 'updated',
    title: updated.title,
    notes: updated.notes,
    dueAt: updated.dueAt,
    reminders: updatedReminders,
    timeZone: input.timeZone,
    now,
    originMessageId: provenance?.originMessageId,
    originEvidence: provenance?.evidenceText,
  });
  if (pushed) {
    await markTaskSynced(taskId, updated.cortexVersion);
  }
  return { ok: true, task: task ?? undefined };
}

/** Reschedule the due date and/or replace the explicit reminder windows. */
async function rescheduleTaskCore(
  userId: string,
  taskId: string,
  input: {
    dueAt?: Date | null;
    reminders?: ReminderWindowInput[];
    timeZone?: string | null;
    provenance?: MutationProvenance;
  },
): Promise<MutateOutcome> {
  const row = await loadTaskOwned(userId, taskId);
  if (!row) return { ok: false, reason: 'not_found' };
  if (row.status !== 'pending') return { ok: false, reason: 'invalid_state' };
  const now = new Date();
  const replaceReminders = input.reminders !== undefined;
  const reminders = normalizeReminderWindows(input.reminders);
  const provenance = input.provenance;
  // Atomic: due change + reminder replacement + the updated ledger row commit
  // together or not at all.
  const updated = await db.transaction(async (tx) => {
    const [changed] = await tx
      .update(taskTable)
      .set({
        dueAt: input.dueAt !== undefined ? input.dueAt : row.dueAt,
        updatedAt: now,
        cortexVersion: row.cortexVersion + 1,
        cortexDirty: true,
      })
      .where(eq(taskTable.id, taskId))
      .returning();
    if (replaceReminders) {
      await tx
        .update(taskReminderTable)
        .set({ status: 'cancelled', updatedAt: now })
        .where(
          and(
            eq(taskReminderTable.taskId, taskId),
            eq(taskReminderTable.status, 'scheduled'),
          ),
        );
      if (reminders.length) {
        await tx.insert(taskReminderTable).values(
          reminders.map((window) => ({
            taskId,
            userId,
            startAt: window.startAt,
            endAt: window.endAt,
            label: window.label,
            status: 'scheduled' as const,
          })),
        );
      }
    }
    const claimed = await recordTurnAction(
      {
        userId,
        messageId: provenance?.originMessageId ?? null,
        taskId,
        action: 'updated',
        evidenceClass: provenance?.evidenceClass ?? null,
        evidenceText: provenance?.evidenceText ?? null,
      },
      tx,
    );
    if (claimed === null && provenance?.originMessageId != null) {
      throw new TaskActionAlreadyAppliedError(taskId);
    }
    return changed;
  });
  const task = await getTaskWithReminders(userId, taskId);
  if (!task) return { ok: false, reason: 'not_found' };
  const activeReminders = task.reminders
    .filter((reminder) => reminder.status === 'scheduled')
    .map((reminder) => ({
      startAt: reminder.startAt,
      endAt: reminder.endAt,
      label: reminder.label,
    }));
  const pushed = await pushTaskToCortex({
    userId,
    chatId: updated.chatId,
    taskId,
    version: updated.cortexVersion,
    action: 'updated',
    title: updated.title,
    notes: updated.notes,
    dueAt: updated.dueAt,
    reminders: replaceReminders ? reminders : activeReminders,
    timeZone: input.timeZone,
    now,
    originMessageId: provenance?.originMessageId,
    originEvidence: provenance?.evidenceText,
  });
  if (pushed) {
    await markTaskSynced(taskId, updated.cortexVersion);
  }
  return { ok: true, task };
}

/** Edit canonical title/notes (Things drawer). */
async function editTaskCore(
  userId: string,
  taskId: string,
  input: {
    title?: string;
    notes?: string | null;
    repeat?: Repeat | null;
    timeZone?: string | null;
    provenance?: MutationProvenance;
  },
): Promise<MutateOutcome> {
  const row = await loadTaskOwned(userId, taskId);
  if (!row) return { ok: false, reason: 'not_found' };
  if (row.status !== 'pending') return { ok: false, reason: 'invalid_state' };
  const now = new Date();
  // Atomic: title/notes update + the updated ledger row commit together.
  const updated = await db.transaction(async (tx) => {
    const [changed] = await tx
      .update(taskTable)
      .set({
        title: input.title?.trim() || row.title,
        notes: input.notes !== undefined ? input.notes : row.notes,
        repeat: input.repeat !== undefined ? input.repeat : row.repeat,
        updatedAt: now,
        cortexVersion: row.cortexVersion + 1,
        cortexDirty: true,
      })
      .where(eq(taskTable.id, taskId))
      .returning();
    const provenance = input.provenance;
    const claimed = await recordTurnAction(
      {
        userId,
        messageId: provenance?.originMessageId ?? null,
        taskId,
        action: 'updated',
        evidenceClass: provenance?.evidenceClass ?? null,
        evidenceText: provenance?.evidenceText ?? null,
      },
      tx,
    );
    if (claimed === null && provenance?.originMessageId != null) {
      throw new TaskActionAlreadyAppliedError(taskId);
    }
    return changed;
  });
  const task = await getTaskWithReminders(userId, taskId);
  const pushed = await pushTaskToCortex({
    userId,
    chatId: updated.chatId,
    taskId,
    version: updated.cortexVersion,
    action: 'updated',
    title: updated.title,
    notes: updated.notes,
    dueAt: updated.dueAt,
    reminders: (task?.reminders ?? [])
      .filter((reminder) => reminder.status === 'scheduled')
      .map((reminder) => ({
        startAt: reminder.startAt,
        endAt: reminder.endAt,
        label: reminder.label,
      })),
    timeZone: input.timeZone,
    now,
  });
  if (pushed) {
    await markTaskSynced(taskId, updated.cortexVersion);
  }
  return { ok: true, task: task ?? undefined };
}

export function evaluateTaskCommitment(
  taskRow: Task,
  reminders: TaskReminder[],
  now: Date = new Date(),
) {
  return evaluateCommitment(
    {
      dueAt: taskRow.dueAt,
      reminders: reminders.filter(
        (reminder) => reminder.status === 'scheduled',
      ),
    },
    now,
  );
}

/**
 * Initiative-side consumption: a reminder wake-up fires at most once. When
 * the initiative scan claims it, the reminder is marked fired regardless of
 * the editorial outcome — the continuity packet still surfaces the task
 * reactively, but the deterministic proactive wake-up never re-offers.
 */
export async function markTaskReminderFired(
  reminderId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const result = await db
    .update(taskReminderTable)
    .set({ status: 'fired', firedAt: now, updatedAt: now })
    .where(
      and(
        eq(taskReminderTable.id, reminderId),
        eq(taskReminderTable.status, 'scheduled'),
      ),
    )
    .returning({ id: taskReminderTable.id });
  return result.length > 0;
}

/**
 * Cron-side projection sweep: re-push tasks whose Cortex projection is dirty
 * (failed direct push, or pushes from before a Cortex outage). Idempotent by
 * construction — Cortex treats same-version delivery as a no-op.
 */
export async function sweepDirtyTaskProjections(
  options: { limit?: number; now?: Date } = {},
): Promise<{ processed: number; pushed: number }> {
  const limit = Math.max(1, Math.min(options.limit ?? 25, 100));
  const dirty = await db
    .select()
    .from(taskTable)
    .where(eq(taskTable.cortexDirty, true))
    .orderBy(asc(taskTable.updatedAt))
    .limit(limit);
  let pushed = 0;
  for (const row of dirty) {
    const reminders = await db
      .select()
      .from(taskReminderTable)
      .where(
        and(
          eq(taskReminderTable.taskId, row.id),
          eq(taskReminderTable.status, 'scheduled'),
        ),
      )
      .orderBy(asc(taskReminderTable.startAt));
    const outcome = await pushTaskToCortex({
      userId: row.userId,
      chatId: row.chatId,
      taskId: row.id,
      version: row.cortexVersion,
      action:
        row.status === 'completed'
          ? 'completed'
          : row.status === 'cancelled'
            ? 'cancelled'
            : row.cortexVersion === 1
              ? 'created'
              : 'updated',
      title: row.title,
      notes: row.notes,
      dueAt: row.dueAt,
      reminders:
        row.status === 'pending'
          ? reminders.map((reminder) => ({
              startAt: reminder.startAt,
              endAt: reminder.endAt,
              label: reminder.label,
            }))
          : [],
    });
    if (outcome) {
      await markTaskSynced(row.id, row.cortexVersion);
      pushed += 1;
    }
  }
  return { processed: dirty.length, pushed };
}

/**
 * A pending task that already has a scheduled reminder at (about) this instant. The same promise reaches the canonical list by more than one route (the
 * companion setting it in the conversation, the post-turn interpreter reading the person's words); two reminders for one moment are one reminder, whatever
 * words either route used for it. Time is the language-independent key.
 */
export const REMINDER_SLOT_TOLERANCE_MS = 5 * 60_000;
export async function findPendingReminderNear(
  userId: string,
  at: Date,
  toleranceMs: number = REMINDER_SLOT_TOLERANCE_MS,
): Promise<TaskWithReminders | null> {
  if (Number.isNaN(at.getTime())) return null;
  const hits = await db
    .select({ taskId: taskReminderTable.taskId })
    .from(taskReminderTable)
    .innerJoin(taskTable, eq(taskTable.id, taskReminderTable.taskId))
    .where(
      and(
        eq(taskReminderTable.userId, userId),
        eq(taskReminderTable.status, 'scheduled'),
        eq(taskTable.status, 'pending'),
        gte(taskReminderTable.startAt, new Date(at.getTime() - toleranceMs)),
        lte(taskReminderTable.startAt, new Date(at.getTime() + toleranceMs)),
      ),
    )
    .limit(1);
  if (hits.length === 0) return null;
  return getTaskWithReminders(userId, hits[0].taskId);
}

// A change to the task list tells the companion's prepared day (fire and forget; never affects the change itself).
export async function createTask(...args: Parameters<typeof createTaskCore>): ReturnType<typeof createTaskCore> {
  const result = await createTaskCore(...args);
  void announceTasksChanged(typeof args[0] === 'string' ? args[0] : (args[0] as { userId?: string }).userId);
  return result;
}
/** A repeating item that has been done goes back on the list for its next time. The finished one stays, as the record that it was done. */
async function bringRoundAgain(done: TaskWithReminders, now: Date, timeZone?: string | null) {
  const repeat = done.repeat as Repeat;
  const from = done.dueAt ?? done.reminders[0]?.startAt ?? now;
  const next = nextOccurrence(from, repeat, now, validTimeZone(timeZone));
  await createTask({
    userId: done.userId,
    chatId: done.chatId,
    title: done.title,
    notes: done.notes,
    dueAt: next,
    reminders: [{ startAt: next }],
    repeat,
    source: 'system',
  }).catch((error) => console.warn('[tasks] next occurrence was not created', { taskId: done.id, error: String(error) }));
}

export async function completeTask(...args: Parameters<typeof completeTaskCore>): ReturnType<typeof completeTaskCore> {
  const result = await completeTaskCore(...args);
  if (result.ok && result.task?.repeat) await bringRoundAgain(result.task, args[2]?.now ?? new Date(), args[2]?.timeZone);
  void announceTasksChanged(typeof args[0] === 'string' ? args[0] : (args[0] as { userId?: string }).userId);
  return result;
}
export async function cancelTask(...args: Parameters<typeof cancelTaskCore>): ReturnType<typeof cancelTaskCore> {
  const result = await cancelTaskCore(...args);
  void announceTasksChanged(typeof args[0] === 'string' ? args[0] : (args[0] as { userId?: string }).userId);
  return result;
}
export async function snoozeTask(...args: Parameters<typeof snoozeTaskCore>): ReturnType<typeof snoozeTaskCore> {
  const result = await snoozeTaskCore(...args);
  void announceTasksChanged(typeof args[0] === 'string' ? args[0] : (args[0] as { userId?: string }).userId);
  return result;
}
export async function rescheduleTask(...args: Parameters<typeof rescheduleTaskCore>): ReturnType<typeof rescheduleTaskCore> {
  const result = await rescheduleTaskCore(...args);
  void announceTasksChanged(typeof args[0] === 'string' ? args[0] : (args[0] as { userId?: string }).userId);
  return result;
}
export async function editTask(...args: Parameters<typeof editTaskCore>): ReturnType<typeof editTaskCore> {
  const result = await editTaskCore(...args);
  void announceTasksChanged(typeof args[0] === 'string' ? args[0] : (args[0] as { userId?: string }).userId);
  return result;
}
