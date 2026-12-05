import type { Contact, Tag, ContactTag } from '@/types';

export interface ContactWithTags extends Contact {
  tags?: Tag[];
}

export interface ContactsListState {
  contacts: ContactWithTags[];
  loading: boolean;
  totalCount: number;
  page: number;
  search: string;
  // Tag filter — contacts shown must have ANY of these tags (OR).
  selectedTagIds: string[];
  // All tags for display
  tagsMap: Record<string, Tag>;
  // Bulk selection (page-scoped — only the loaded rows are selectable)
  selected: Set<string>;
}

type ContactsListAction =
  // The visible rows are about to change — drop any selection that
  // referred to the old page/search results so the bulk bar can't
  // act on rows the user can no longer see.
  | { type: 'fetchStarted' }
  | { type: 'fetchFailed' }
  | { type: 'totalCountLoaded'; totalCount: number }
  // The requested page fell outside the result set — jump to one that
  // exists (the page change triggers a fresh fetch).
  | { type: 'pageCorrected'; page: number }
  | { type: 'pageLoaded'; contacts: ContactWithTags[] }
  | { type: 'pageStepped'; delta: 1 | -1 }
  // Search and tag-filter changes reset to page 0 — the result set
  // shrinks/grows, so page N may no longer be valid.
  | { type: 'searchChanged'; search: string }
  | { type: 'tagFilterToggled'; tagId: string }
  | { type: 'tagFiltersCleared' }
  | { type: 'tagsLoaded'; tagsMap: Record<string, Tag> }
  | { type: 'pageSelectionToggled'; ids: string[]; allSelected: boolean }
  | { type: 'rowSelectionToggled'; id: string }
  | { type: 'selectionCleared' };

export const initialContactsListState: ContactsListState = {
  contacts: [],
  loading: true,
  totalCount: 0,
  page: 0,
  search: '',
  selectedTagIds: [],
  tagsMap: {},
  selected: new Set(),
};

export function contactsListReducer(
  state: ContactsListState,
  action: ContactsListAction
): ContactsListState {
  switch (action.type) {
    case 'fetchStarted':
      return { ...state, loading: true, selected: new Set() };
    case 'fetchFailed':
      return { ...state, loading: false };
    case 'totalCountLoaded':
      return { ...state, totalCount: action.totalCount };
    case 'pageCorrected':
      return { ...state, page: action.page };
    case 'pageLoaded':
      return { ...state, contacts: action.contacts, loading: false };
    case 'pageStepped':
      return { ...state, page: state.page + action.delta };
    case 'searchChanged':
      return { ...state, search: action.search, page: 0 };
    case 'tagFilterToggled':
      return {
        ...state,
        selectedTagIds: state.selectedTagIds.includes(action.tagId)
          ? state.selectedTagIds.filter((id) => id !== action.tagId)
          : [...state.selectedTagIds, action.tagId],
        page: 0,
      };
    case 'tagFiltersCleared':
      return { ...state, selectedTagIds: [], page: 0 };
    case 'tagsLoaded': {
      // Drop any filter selections whose tag no longer exists (e.g. a tag
      // deleted elsewhere) so it can't linger invisibly in the query.
      const pruned = state.selectedTagIds.filter((id) => action.tagsMap[id]);
      return {
        ...state,
        tagsMap: action.tagsMap,
        selectedTagIds:
          pruned.length === state.selectedTagIds.length
            ? state.selectedTagIds
            : pruned,
      };
    }
    case 'pageSelectionToggled': {
      const next = new Set(state.selected);
      if (action.allSelected) {
        action.ids.forEach((id) => next.delete(id));
      } else {
        action.ids.forEach((id) => next.add(id));
      }
      return { ...state, selected: next };
    }
    case 'rowSelectionToggled': {
      const next = new Set(state.selected);
      if (next.has(action.id)) next.delete(action.id);
      else next.add(action.id);
      return { ...state, selected: next };
    }
    case 'selectionCleared':
      return { ...state, selected: new Set() };
  }
}

// Dialog open flags + the record each targets. Closing only flips `open`
// and keeps the target, so the dialog content doesn't blank out
// mid-animation.
export interface ContactsDialogsState {
  form: { open: boolean; contact: Contact | null; contactTags: ContactTag[] };
  detail: { open: boolean; contactId: string | null };
  deleteConfirm: { open: boolean; target: Contact | null };
  bulkDeleteOpen: boolean;
  // Shared by single and bulk delete.
  deleting: boolean;
}

type ContactsDialogsAction =
  | { type: 'addFormOpened' }
  | { type: 'editFormOpened'; contact: Contact; contactTags: ContactTag[] }
  | { type: 'formOpenChanged'; open: boolean }
  | { type: 'detailOpened'; contactId: string }
  | { type: 'detailOpenChanged'; open: boolean }
  // Duplicate notice in the form → close it and show the existing contact.
  | { type: 'existingContactViewed'; contactId: string }
  | { type: 'deleteRequested'; contact: Contact }
  | { type: 'deleteConfirmOpenChanged'; open: boolean }
  | { type: 'deleteConfirmed' }
  | { type: 'deleteFinished' }
  | { type: 'bulkDeleteOpenChanged'; open: boolean }
  | { type: 'bulkDeleteConfirmed' }
  | { type: 'bulkDeleteFinished' };

export const initialContactsDialogsState: ContactsDialogsState = {
  form: { open: false, contact: null, contactTags: [] },
  detail: { open: false, contactId: null },
  deleteConfirm: { open: false, target: null },
  bulkDeleteOpen: false,
  deleting: false,
};

export function contactsDialogsReducer(
  state: ContactsDialogsState,
  action: ContactsDialogsAction
): ContactsDialogsState {
  switch (action.type) {
    case 'addFormOpened':
      return { ...state, form: { open: true, contact: null, contactTags: [] } };
    case 'editFormOpened':
      return {
        ...state,
        form: {
          open: true,
          contact: action.contact,
          contactTags: action.contactTags,
        },
      };
    case 'formOpenChanged':
      return { ...state, form: { ...state.form, open: action.open } };
    case 'detailOpened':
      return { ...state, detail: { open: true, contactId: action.contactId } };
    case 'detailOpenChanged':
      return { ...state, detail: { ...state.detail, open: action.open } };
    case 'existingContactViewed':
      return {
        ...state,
        form: { ...state.form, open: false },
        detail: { open: true, contactId: action.contactId },
      };
    case 'deleteRequested':
      return {
        ...state,
        deleteConfirm: { open: true, target: action.contact },
      };
    case 'deleteConfirmOpenChanged':
      return {
        ...state,
        deleteConfirm: { ...state.deleteConfirm, open: action.open },
      };
    case 'deleteConfirmed':
      return { ...state, deleting: true };
    case 'deleteFinished':
      return {
        ...state,
        deleting: false,
        deleteConfirm: { open: false, target: null },
      };
    case 'bulkDeleteOpenChanged':
      return { ...state, bulkDeleteOpen: action.open };
    case 'bulkDeleteConfirmed':
      return { ...state, deleting: true };
    case 'bulkDeleteFinished':
      return { ...state, deleting: false, bulkDeleteOpen: false };
  }
}
