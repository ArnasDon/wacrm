import { describe, expect, it } from 'vitest';
import { resolveAssigneeProfileId } from './round-robin';

// The pick itself is made in the database: see round-robin.db.test.ts.
function fakeDb(profilesByUserId: Record<string, { id: string }>) {
  const filters: Record<string, string> = {};
  const query = {
    select: () => query,
    eq(column: string, value: string) {
      filters[column] = value;
      return query;
    },
    maybeSingle: async () => ({ data: profilesByUserId[filters.user_id] ?? null, error: null }),
  };
  return { from: () => query };
}

describe('resolveAssigneeProfileId', () => {
  it('resolves an auth.users id (the AgentSelect picker value) to its profiles.id', async () => {
    const db = fakeDb({ 'user-1': { id: 'profile-1' } });
    expect(await resolveAssigneeProfileId(db, 'acc-1', 'user-1')).toBe('profile-1');
  });

  it('returns null for a user id with no matching profile in this account', async () => {
    const db = fakeDb({});
    expect(await resolveAssigneeProfileId(db, 'acc-1', 'user-404')).toBeNull();
  });
});
