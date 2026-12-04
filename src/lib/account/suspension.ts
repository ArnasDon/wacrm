/**
 * Account suspension (migration 063).
 *
 * A platform admin can suspend a client account. Row-level security
 * already locks its members out (is_account_member answers false), but
 * code running with the service role bypasses RLS, so it checks here:
 * the WhatsApp webhook before running flows / automations / AI replies,
 * the automation and flow senders, and the public API key path.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

export class AccountSuspendedError extends Error {
  constructor(accountId: string) {
    super(`Account ${accountId} is suspended`);
    this.name = 'AccountSuspendedError';
  }
}

/**
 * True when the account is suspended. A lookup error answers false so a
 * database hiccup never silently stops a healthy account's traffic; the
 * error is logged.
 */
export async function isAccountSuspended(db: Db, accountId: string): Promise<boolean> {
  try {
    const { data, error } = await db
      .from('accounts')
      .select('suspended_at')
      .eq('id', accountId)
      .maybeSingle();
    if (error) {
      console.error('[suspension] lookup failed:', error.message ?? error);
      return false;
    }
    return Boolean(data?.suspended_at);
  } catch (err) {
    console.error('[suspension] lookup threw:', err);
    return false;
  }
}

/** Throws AccountSuspendedError when the account is suspended. */
export async function assertAccountActive(db: Db, accountId: string): Promise<void> {
  if (await isAccountSuspended(db, accountId)) {
    throw new AccountSuspendedError(accountId);
  }
}
