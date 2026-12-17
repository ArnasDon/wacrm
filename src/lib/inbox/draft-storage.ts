import { isUnsent, type OutgoingMessage } from './outgoing';

// What the agent wrote and has not been sent: drafts, and messages that
// failed. `sessionStorage`, one entry per user and account, so a reload does
// not lose it; InboxDataProvider removes it when the session ends.

const PREFIX = 'wacrm:inbox:drafts:';

export interface PendingWork {
  drafts: [conversation: string, text: string][];
  unsent: OutgoingMessage[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

export function loadPendingWork(scope: string | null): PendingWork {
  const work: PendingWork = { drafts: [], unsent: [] };
  if (!scope || typeof sessionStorage === 'undefined') return work;
  try {
    const stored: unknown = JSON.parse(
      sessionStorage.getItem(PREFIX + scope) ?? 'null'
    );
    if (!isRecord(stored)) return work;
    if (Array.isArray(stored.drafts))
      work.drafts = stored.drafts.filter(
        (row): row is [string, string] =>
          Array.isArray(row) &&
          typeof row[0] === 'string' &&
          typeof row[1] === 'string'
      );
    if (Array.isArray(stored.unsent))
      work.unsent = (stored.unsent as OutgoingMessage[])
        .filter(
          (row) =>
            isRecord(row) &&
            typeof row.id === 'string' &&
            typeof row.conversation_id === 'string' &&
            typeof row.created_at === 'string' &&
            isUnsent(row)
        )
        // The page went away while it was being sent: nobody knows.
        .map(
          (row): OutgoingMessage =>
            row.status === 'sending'
              ? { ...row, status: 'failed', failure: 'no_answer' }
              : row
        );
  } catch {
    // Corrupt or forbidden storage must not break the inbox.
  }
  return work;
}

export function savePendingWork(scope: string | null, work: PendingWork) {
  if (!scope || typeof sessionStorage === 'undefined') return;
  try {
    if (work.drafts.length || work.unsent.length)
      sessionStorage.setItem(PREFIX + scope, JSON.stringify(work));
    else sessionStorage.removeItem(PREFIX + scope);
  } catch {
    // Best effort: the copy in memory is still there.
  }
}

/** Keep only this user's work in this account; null removes all of it. */
export function forgetOtherWork(scope: string | null) {
  if (typeof sessionStorage === 'undefined') return;
  try {
    for (const key of Object.keys(sessionStorage))
      if (key.startsWith(PREFIX) && key !== PREFIX + scope)
        sessionStorage.removeItem(key);
  } catch {
    // See above.
  }
}
