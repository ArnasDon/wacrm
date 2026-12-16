import { describe, it, expect } from 'vitest';
import {
  contactsListReducer,
  initialContactsListState,
  type ContactsListState,
} from './contacts-list-state';
import type { Contact, Tag } from '@/types';

const tag = (id: string): Tag => ({ id, name: id, color: '#000' }) as Tag;
const contact = (id: string): Contact => ({ id }) as Contact;

function list(over: Partial<ContactsListState>): ContactsListState {
  return { ...initialContactsListState, ...over };
}

describe('contactsListReducer', () => {
  it('fetchStarted raises loading and drops the row selection', () => {
    const next = contactsListReducer(
      list({ loading: false, selected: new Set(['a']) }),
      { type: 'fetchStarted' }
    );
    expect(next.loading).toBe(true);
    expect(next.selected.size).toBe(0);
  });

  it('search and country changes reset to page 0', () => {
    const searched = contactsListReducer(list({ page: 5 }), {
      type: 'searchChanged',
      search: 'ada',
    });
    expect(searched).toMatchObject({ search: 'ada', page: 0 });

    const country = contactsListReducer(list({ page: 5 }), {
      type: 'countryChanged',
      countryCode: 'LT',
    });
    expect(country).toMatchObject({ countryCode: 'LT', page: 0 });
  });

  it('tag filter toggle and clear reset to page 0', () => {
    const added = contactsListReducer(
      list({ page: 3, selectedTagIds: ['a'] }),
      { type: 'tagFilterToggled', tagId: 'b' }
    );
    expect(added).toMatchObject({ selectedTagIds: ['a', 'b'], page: 0 });

    const removed = contactsListReducer(
      { ...added, page: 2 },
      { type: 'tagFilterToggled', tagId: 'a' }
    );
    expect(removed).toMatchObject({ selectedTagIds: ['b'], page: 0 });

    const cleared = contactsListReducer(
      { ...removed, page: 4 },
      { type: 'tagFiltersCleared' }
    );
    expect(cleared).toMatchObject({ selectedTagIds: [], page: 0 });
  });

  it('tagsLoaded prunes filters whose tag no longer exists', () => {
    const next = contactsListReducer(list({ selectedTagIds: ['a', 'gone'] }), {
      type: 'tagsLoaded',
      tagsMap: { a: tag('a') },
    });
    expect(next.selectedTagIds).toEqual(['a']);
  });

  it('tagsLoaded keeps the same selectedTagIds array when nothing is pruned', () => {
    const selectedTagIds = ['a'];
    const next = contactsListReducer(list({ selectedTagIds }), {
      type: 'tagsLoaded',
      tagsMap: { a: tag('a'), b: tag('b') },
    });
    expect(next.selectedTagIds).toBe(selectedTagIds);
  });

  it('pageSelectionToggled selects the page, then deselects only the page', () => {
    const start = list({
      contacts: [contact('a'), contact('b')],
      selected: new Set(['a', 'off-page']),
    });
    const all = contactsListReducer(start, { type: 'pageSelectionToggled' });
    expect([...all.selected].sort()).toEqual(['a', 'b', 'off-page']);

    const none = contactsListReducer(all, { type: 'pageSelectionToggled' });
    expect([...none.selected]).toEqual(['off-page']);
  });

  it('rowSelectionToggled flips a single row', () => {
    const on = contactsListReducer(list({}), {
      type: 'rowSelectionToggled',
      id: 'a',
    });
    expect(on.selected.has('a')).toBe(true);
    const off = contactsListReducer(on, {
      type: 'rowSelectionToggled',
      id: 'a',
    });
    expect(off.selected.has('a')).toBe(false);
  });
});
