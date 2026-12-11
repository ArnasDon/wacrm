import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

// Mock the two collaborators `setContactTags` writes through so the
// tests can assert exactly which joins it adds and removes.
const resolveImportTagIds = vi.fn();
vi.mock('@/lib/contacts/resolve-import-tags', () => ({
  resolveImportTagIds: (...args: unknown[]) => resolveImportTagIds(...args),
}));
const addContactTagAndDispatch = vi.fn();
vi.mock('@/lib/contacts/tag-events', () => ({
  addContactTagAndDispatch: (...args: unknown[]) =>
    addContactTagAndDispatch(...args),
}));

import {
  serializeContact,
  findOrCreateContact,
  setContactTags,
  addContactTags,
  ContactError,
  contactSearchFilter,
} from './contacts';

describe('serializeContact', () => {
  it('flattens contact_tags(tags(*)) onto a tags array and nulls missing fields', () => {
    const row = {
      id: 'c1',
      phone: '+14155550123',
      name: 'Jane',
      email: null,
      company: 'Acme',
      avatar_url: null,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-02T00:00:00Z',
      contact_tags: [
        { tags: { id: 't1', name: 'vip', color: '#fff' } },
        { tags: null }, // orphaned join — dropped
      ],
    };
    expect(serializeContact(row)).toEqual({
      id: 'c1',
      phone: '+14155550123',
      name: 'Jane',
      email: null,
      company: 'Acme',
      avatar_url: null,
      tags: [{ id: 't1', name: 'vip', color: '#fff' }],
      referral_source: null,
      referral_received_at: null,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-02T00:00:00Z',
    });
  });

  it('tolerates a row with no contact_tags key', () => {
    const row = {
      id: 'c2',
      phone: '+1',
      name: null,
      email: null,
      company: null,
      avatar_url: null,
      created_at: 'a',
      updated_at: 'b',
    };
    expect(serializeContact(row).tags).toEqual([]);
  });

  it('exposes the stored first-touch referral source', () => {
    const row = {
      id: 'c3',
      phone: '+1',
      created_at: 'a',
      updated_at: 'b',
      referral_source: {
        source_type: 'ad',
        source_id: '120200000',
        source_url: 'https://fb.me/abc',
        headline: 'Spring sale',
        ctwa_clid: 'clid-1',
      },
      referral_received_at: '2026-11-01T10:00:00.000Z',
    };
    const contact = serializeContact(row);
    expect(contact.referral_source).toEqual({
      source_type: 'ad',
      source_id: '120200000',
      source_url: 'https://fb.me/abc',
      headline: 'Spring sale',
      ctwa_clid: 'clid-1',
    });
    expect(contact.referral_received_at).toBe('2026-11-01T10:00:00.000Z');
  });
});

describe('findOrCreateContact', () => {
  const noopDb = {} as SupabaseClient;

  it('rejects a non-E.164 phone with a 400 ContactError', async () => {
    await expect(
      findOrCreateContact(noopDb, 'acc', 'user', { phone: 'not-a-number' })
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      findOrCreateContact(noopDb, 'acc', 'user', { phone: 'not-a-number' })
    ).rejects.toBeInstanceOf(ContactError);
  });

  it('rejects a number without a leading + before any DB call (#586)', async () => {
    // "4155551212" is a US national number to the integrator but Meta
    // would deliver it to +41 (Switzerland); persisting it would repeat
    // that on every later send. Digits with a country code but no `+`
    // are refused too — the API can't tell the two apart.
    for (const phone of ['4155551212', '14155551212', '+1234567']) {
      await expect(
        findOrCreateContact(noopDb, 'acc', 'user', { phone })
      ).rejects.toMatchObject({ status: 400 });
    }
  });
});

describe('setContactTags', () => {
  /**
   * Fake just enough of the Supabase query builder for the two
   * `contact_tags` calls `setContactTags` makes: the current-joins read
   * and the diff delete. Records which tag ids were removed.
   */
  function fakeContactTagsDb(currentTagIds: string[], ownerAccountId = 'acc') {
    const removed: string[] = [];
    const contacts = {
      select: () => ({
        eq: () => ({
          eq: (_col: string, accountId: string) => ({
            maybeSingle: async () => ({
              data: accountId === ownerAccountId ? { id: 'c1' } : null,
              error: null,
            }),
          }),
        }),
      }),
    };
    const builder = {
      select: () => ({
        eq: async () => ({
          data: currentTagIds.map((tag_id) => ({ tag_id })),
          error: null,
        }),
      }),
      delete: () => ({
        eq: () => ({
          in: async (_col: string, ids: string[]) => {
            removed.push(...ids);
            return { error: null };
          },
        }),
      }),
    };
    const db = {
      from: (table: string) => {
        if (table === 'contacts') return contacts;
        expect(table).toBe('contact_tags');
        return builder;
      },
    } as unknown as SupabaseClient;
    return { db, removed };
  }

  const allAccountTags = new Map([
    ['a', 'tag-a'],
    ['b', 'tag-b'],
    ['c', 'tag-c'],
  ]);

  beforeEach(() => {
    resolveImportTagIds.mockReset();
    addContactTagAndDispatch.mockReset();
    resolveImportTagIds.mockResolvedValue({
      tagIdByKey: allAccountTags,
      skippedNames: [],
    });
    addContactTagAndDispatch.mockResolvedValue({
      added: true,
      dispatched: false,
    });
  });

  it('refuses a contact from another account before touching its tags', async () => {
    const { db, removed } = fakeContactTagsDb(['tag-c'], 'other-account');

    await expect(setContactTags(db, 'acc', 'user', 'c1', [])).rejects.toMatchObject({
      status: 404,
    });
    expect(removed).toEqual([]);
    expect(addContactTagAndDispatch).not.toHaveBeenCalled();
  });

  it('only attaches the requested tags and removes unrelated ones (#560)', async () => {
    // Contact currently has c; account also has a and b; request is ["a"].
    const { db, removed } = fakeContactTagsDb(['tag-c']);

    await setContactTags(db, 'acc', 'user', 'c1', ['a']);

    const added = addContactTagAndDispatch.mock.calls.map(
      ([input]) => (input as { tagId: string }).tagId
    );
    expect(added).toEqual(['tag-a']);
    expect(removed).toEqual(['tag-c']);
  });

  it('normalizes requested names like resolveImportTagIds (trim, case, empty, dupes)', async () => {
    const { db, removed } = fakeContactTagsDb([]);

    await setContactTags(db, 'acc', 'user', 'c1', [' A ', 'a', 'B', '', '  ']);

    const added = addContactTagAndDispatch.mock.calls.map(
      ([input]) => (input as { tagId: string }).tagId
    );
    expect(added.sort()).toEqual(['tag-a', 'tag-b']);
    expect(removed).toEqual([]);
  });

  it('addContactTags attaches only missing requested tags and removes nothing', async () => {
    const { db, removed } = fakeContactTagsDb(['tag-a', 'tag-c']);

    await addContactTags(db, 'acc', 'user', 'c1', ['a', 'b']);

    const added = addContactTagAndDispatch.mock.calls.map(
      ([input]) => (input as { tagId: string }).tagId
    );
    expect(added).toEqual(['tag-b']);
    expect(removed).toEqual([]);
  });

  it('clears every tag when passed an empty list', async () => {
    const { db, removed } = fakeContactTagsDb(['tag-a', 'tag-c']);

    await setContactTags(db, 'acc', 'user', 'c1', []);

    expect(addContactTagAndDispatch).not.toHaveBeenCalled();
    expect(removed.sort()).toEqual(['tag-a', 'tag-c']);
  });
});

describe('contactSearchFilter', () => {
  it('searches the phone column by digits only so a +E.164 query matches', () => {
    expect(contactSearchFilter('+1 (415) 555-1234')).toBe(
      'name.ilike.*+1 415 555-1234*,phone.ilike.*14155551234*'
    );
  });

  it('skips the phone condition when the search has no digits', () => {
    expect(contactSearchFilter('Jane')).toBe('name.ilike.*Jane*');
  });

  it('returns null for a search that sanitizes to nothing', () => {
    expect(contactSearchFilter('  ,()*%  ')).toBeNull();
  });

  it('strips PostgREST delimiters and ilike wildcards from the term', () => {
    expect(contactSearchFilter('a,b)c(d*e%f')).toBe('name.ilike.*abcdef*');
  });

  it('escapes the single-character ilike wildcard', () => {
    expect(contactSearchFilter('jane_doe')).toBe('name.ilike.*jane\\_doe*');
  });
});
