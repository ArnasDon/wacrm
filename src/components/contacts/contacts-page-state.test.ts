import { describe, it, expect } from 'vitest';
import {
  contactsDialogsReducer,
  contactsListReducer,
  initialContactsDialogsState,
  initialContactsListState,
  type ContactsDialogsState,
  type ContactsListState,
} from './contacts-page-state';
import type { Contact, Tag } from '@/types';

const tag = (id: string): Tag => ({ id, name: id, color: '#000' }) as Tag;
const contact = (id: string): Contact => ({ id }) as Contact;

function list(over: Partial<ContactsListState>): ContactsListState {
  return { ...initialContactsListState, ...over };
}
function dialogs(over: Partial<ContactsDialogsState>): ContactsDialogsState {
  return { ...initialContactsDialogsState, ...over };
}

describe('contactsListReducer — fetching', () => {
  it('fetchStarted raises loading and drops the row selection', () => {
    const start = list({ loading: false, selected: new Set(['a']) });
    const next = contactsListReducer(start, { type: 'fetchStarted' });
    expect(next.loading).toBe(true);
    expect(next.selected.size).toBe(0);
    expect(start.selected.has('a')).toBe(true);
  });
});

describe('contactsListReducer — search and tag filters', () => {
  it('searchChanged sets the term and resets to page 0', () => {
    const next = contactsListReducer(list({ page: 5 }), {
      type: 'searchChanged',
      search: 'ada',
    });
    expect(next.search).toBe('ada');
    expect(next.page).toBe(0);
  });

  it('tagFilterToggled adds/removes the tag and resets to page 0', () => {
    const start = list({ page: 3, selectedTagIds: ['a'] });
    const added = contactsListReducer(start, {
      type: 'tagFilterToggled',
      tagId: 'b',
    });
    expect(added.selectedTagIds).toEqual(['a', 'b']);
    expect(added.page).toBe(0);
    expect(start.selectedTagIds).toEqual(['a']);

    const removed = contactsListReducer(
      { ...added, page: 2 },
      { type: 'tagFilterToggled', tagId: 'a' }
    );
    expect(removed.selectedTagIds).toEqual(['b']);
    expect(removed.page).toBe(0);
  });

  it('tagsLoaded prunes filter selections whose tag no longer exists', () => {
    const start = list({ selectedTagIds: ['a', 'gone', 'b'] });
    const tagsMap = { a: tag('a'), b: tag('b') };
    const next = contactsListReducer(start, { type: 'tagsLoaded', tagsMap });
    expect(next.tagsMap).toBe(tagsMap);
    expect(next.selectedTagIds).toEqual(['a', 'b']);
    expect(start.selectedTagIds).toEqual(['a', 'gone', 'b']);
  });

  it('tagsLoaded keeps the same selectedTagIds reference when nothing is pruned', () => {
    const start = list({ selectedTagIds: ['a'], page: 2 });
    const next = contactsListReducer(start, {
      type: 'tagsLoaded',
      tagsMap: { a: tag('a'), b: tag('b') },
    });
    expect(next.selectedTagIds).toBe(start.selectedTagIds);
    expect(next.page).toBe(2);
  });
});

describe('contactsListReducer — selection', () => {
  it('pageSelectionToggled selects all page ids when not all selected', () => {
    const start = list({ selected: new Set(['x', 'a']) });
    const next = contactsListReducer(start, {
      type: 'pageSelectionToggled',
      ids: ['a', 'b', 'c'],
      allSelected: false,
    });
    expect([...next.selected].sort()).toEqual(['a', 'b', 'c', 'x']);
    expect(next.selected).not.toBe(start.selected);
    expect([...start.selected].sort()).toEqual(['a', 'x']);
  });

  it('pageSelectionToggled deselects only the page ids when all selected', () => {
    const start = list({ selected: new Set(['x', 'a', 'b']) });
    const next = contactsListReducer(start, {
      type: 'pageSelectionToggled',
      ids: ['a', 'b'],
      allSelected: true,
    });
    expect([...next.selected]).toEqual(['x']);
    expect(start.selected.size).toBe(3);
  });
});

describe('contactsDialogsReducer — form and detail', () => {
  it('formOpenChanged(false) closes but keeps the target', () => {
    const c = contact('c2');
    const start = dialogs({
      form: { open: true, contact: c, contactTags: [] },
    });
    const next = contactsDialogsReducer(start, {
      type: 'formOpenChanged',
      open: false,
    });
    expect(next.form.open).toBe(false);
    expect(next.form.contact).toBe(c);
  });

  it('existingContactViewed closes the form (keeping its target) and opens the detail', () => {
    const c = contact('c1');
    const start = dialogs({
      form: { open: true, contact: c, contactTags: [] },
    });
    const next = contactsDialogsReducer(start, {
      type: 'existingContactViewed',
      contactId: 'c9',
    });
    expect(next.form).toEqual({ open: false, contact: c, contactTags: [] });
    expect(next.detail).toEqual({ open: true, contactId: 'c9' });
    expect(start.form.open).toBe(true);
  });
});
