import type { Contact, Tag } from '@/types';

export interface ContactWithTags extends Contact {
  tags?: Tag[];
}

export interface ContactsListState {
  contacts: ContactWithTags[];
  loading: boolean;
  totalCount: number;
  page: number;
  search: string;
  // Contacts shown must have ANY of these tags (OR).
  selectedTagIds: string[];
  countryCode: string | null;
  tagsMap: Record<string, Tag>;
  // Page-scoped: only the loaded rows are selectable.
  selected: Set<string>;
}

export type ContactsListAction =
  | { type: 'fetchStarted' }
  | { type: 'fetchFailed' }
  | { type: 'totalCountLoaded'; totalCount: number }
  | { type: 'pageCorrected'; page: number }
  | { type: 'pageLoaded'; contacts: ContactWithTags[] }
  | { type: 'pageStepped'; delta: 1 | -1 }
  | { type: 'searchChanged'; search: string }
  | { type: 'countryChanged'; countryCode: string | null }
  | { type: 'tagFilterToggled'; tagId: string }
  | { type: 'tagFiltersCleared' }
  | { type: 'tagsLoaded'; tagsMap: Record<string, Tag> }
  | { type: 'pageSelectionToggled' }
  | { type: 'rowSelectionToggled'; id: string }
  | { type: 'selectionCleared' };

export const initialContactsListState: ContactsListState = {
  contacts: [],
  loading: true,
  totalCount: 0,
  page: 0,
  search: '',
  selectedTagIds: [],
  countryCode: null,
  tagsMap: {},
  selected: new Set(),
};

export function contactsListReducer(
  state: ContactsListState,
  action: ContactsListAction
): ContactsListState {
  switch (action.type) {
    // The rows are about to change, so a selection of the old rows must not
    // survive into the bulk bar.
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
    // Filter changes reset to page 0: page N may no longer exist.
    case 'searchChanged':
      return { ...state, search: action.search, page: 0 };
    case 'countryChanged':
      return { ...state, countryCode: action.countryCode, page: 0 };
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
    // Drop filters for deleted tags; keep the same array when nothing was
    // dropped so the fetch effect doesn't refire.
    case 'tagsLoaded': {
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
      const allOnPageSelected =
        state.contacts.length > 0 &&
        state.contacts.every((c) => state.selected.has(c.id));
      for (const c of state.contacts) {
        if (allOnPageSelected) next.delete(c.id);
        else next.add(c.id);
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
