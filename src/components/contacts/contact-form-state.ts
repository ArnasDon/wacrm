import type { Contact, Tag } from '@/types';
import type { ExistingContact } from '@/lib/contacts/dedupe';

interface ContactFormValues {
  name: string;
  phone: string;
  email: string;
  company: string;
}

function initialContactFormValues(
  contact: Contact | null | undefined
): ContactFormValues {
  return {
    name: contact?.name ?? '',
    phone: contact?.phone ?? '',
    email: contact?.email ?? '',
    company: contact?.company ?? '',
  };
}

export type DupMatch = { contact: ExistingContact; exact: boolean };

export interface ContactFormState {
  values: ContactFormValues;
  saving: boolean;
  // Duplicate-phone detection for NEW contacts. `exact` (same digits)
  // hard-blocks the save; a fuzzy trunk-variant match only warns. The
  // DB unique index (migration 022) is the real backstop — this is the
  // friendly heads-up before we get there.
  dup: { match: DupMatch | null; checking: boolean };
  tags: { all: Tag[]; selectedIds: string[]; loading: boolean };
}

type ContactFormAction =
  // Also marks tags as loading; fetchTags follows.
  | {
      type: 'formOpened';
      contact: Contact | null | undefined;
      selectedTagIds: string[];
    }
  | { type: 'fieldChanged'; key: keyof ContactFormValues; value: string }
  // Editing the phone invalidates any duplicate notice for the old number.
  | { type: 'phoneChanged'; phone: string }
  | { type: 'dupCleared' }
  | { type: 'dupCheckStarted' }
  | { type: 'dupCheckFinished'; match: DupMatch | null }
  // Lookup threw — stop the spinner, keep whatever notice is shown.
  | { type: 'dupCheckFailed' }
  // The unique index rejected the save — show the existing record.
  | { type: 'dupConflictFound'; match: DupMatch }
  // `tags` is null when the query returned no data — keep the old list.
  | { type: 'tagsLoadFinished'; tags: Tag[] | null }
  | { type: 'tagToggled'; tagId: string }
  | { type: 'saveStarted' }
  | { type: 'saveFinished' };

export const initialContactFormState: ContactFormState = {
  values: initialContactFormValues(null),
  saving: false,
  dup: { match: null, checking: false },
  tags: { all: [], selectedIds: [], loading: false },
};

export function contactFormReducer(
  state: ContactFormState,
  action: ContactFormAction
): ContactFormState {
  switch (action.type) {
    case 'formOpened':
      return {
        ...state,
        values: initialContactFormValues(action.contact),
        dup: { ...state.dup, match: null },
        tags: {
          ...state.tags,
          selectedIds: action.selectedTagIds,
          loading: true,
        },
      };
    case 'fieldChanged':
      return {
        ...state,
        values: { ...state.values, [action.key]: action.value },
      };
    case 'phoneChanged':
      return {
        ...state,
        values: { ...state.values, phone: action.phone },
        dup: state.dup.match ? { ...state.dup, match: null } : state.dup,
      };
    case 'dupCleared':
      return { ...state, dup: { ...state.dup, match: null } };
    case 'dupCheckStarted':
      return { ...state, dup: { ...state.dup, checking: true } };
    case 'dupCheckFinished':
      return { ...state, dup: { match: action.match, checking: false } };
    case 'dupCheckFailed':
      return { ...state, dup: { ...state.dup, checking: false } };
    case 'dupConflictFound':
      return { ...state, dup: { ...state.dup, match: action.match } };
    case 'tagsLoadFinished':
      return {
        ...state,
        tags: {
          ...state.tags,
          all: action.tags ?? state.tags.all,
          loading: false,
        },
      };
    case 'tagToggled':
      return {
        ...state,
        tags: {
          ...state.tags,
          selectedIds: state.tags.selectedIds.includes(action.tagId)
            ? state.tags.selectedIds.filter((id) => id !== action.tagId)
            : [...state.tags.selectedIds, action.tagId],
        },
      };
    case 'saveStarted':
      return { ...state, saving: true };
    case 'saveFinished':
      return { ...state, saving: false };
  }
}
