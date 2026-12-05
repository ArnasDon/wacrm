import type { Contact, Tag, ContactNote, CustomField, Deal } from '@/types';

interface ContactDetailsValues {
  editName: string;
  editPhone: string;
  editEmail: string;
  editCompany: string;
}

function initialContactDetailsValues(
  contact: Contact | null
): ContactDetailsValues {
  return {
    editName: contact?.name ?? '',
    editPhone: contact?.phone ?? '',
    editEmail: contact?.email ?? '',
    editCompany: contact?.company ?? '',
  };
}

// One slice per tab.
export interface ContactDetailState {
  details: {
    contact: Contact | null;
    loading: boolean;
    values: ContactDetailsValues;
    saving: boolean;
  };
  tags: { all: Tag[]; selectedIds: string[]; saving: boolean };
  notes: {
    items: ContactNote[];
    draft: string;
    loading: boolean;
    saving: boolean;
  };
  custom: {
    fields: CustomField[];
    values: Record<string, string>;
    loading: boolean;
    saving: boolean;
  };
  deals: { items: Deal[]; loading: boolean };
}

type ContactDetailAction =
  | { type: 'contactLoadStarted' }
  // `contact` is null when the row wasn't found — keep what's on screen.
  | { type: 'contactLoadFinished'; contact: Contact | null }
  | {
      type: 'detailsFieldChanged';
      key: keyof ContactDetailsValues;
      value: string;
    }
  | { type: 'detailsSaveStarted' }
  | { type: 'detailsSaveFinished' }
  // Tags — each list is only replaced when its query returned data.
  | { type: 'tagsLoaded'; all: Tag[] | null; selectedIds: string[] | null }
  | { type: 'tagSaveStarted' }
  | { type: 'tagToggled'; tagId: string; selected: boolean }
  | { type: 'tagSaveFinished' }
  | { type: 'notesLoadStarted' }
  | { type: 'notesLoadFinished'; items: ContactNote[] | null }
  | { type: 'noteDraftChanged'; draft: string }
  | { type: 'noteSaveStarted' }
  | { type: 'noteAdded' }
  | { type: 'noteSaveFinished' }
  | { type: 'noteDeleted'; noteId: string }
  // Custom fields — same "only replace on data" rule as tags.
  | { type: 'customLoadStarted' }
  | {
      type: 'customLoadFinished';
      fields: CustomField[] | null;
      values: Record<string, string> | null;
    }
  | { type: 'customValueChanged'; fieldId: string; value: string }
  | { type: 'customSaveStarted' }
  | { type: 'customSaveFinished' }
  | { type: 'dealsLoadStarted' }
  | { type: 'dealsLoaded'; items: Deal[] };

export const initialContactDetailState: ContactDetailState = {
  details: {
    contact: null,
    loading: false,
    values: initialContactDetailsValues(null),
    saving: false,
  },
  tags: { all: [], selectedIds: [], saving: false },
  notes: { items: [], draft: '', loading: false, saving: false },
  custom: { fields: [], values: {}, loading: false, saving: false },
  deals: { items: [], loading: false },
};

export function contactDetailReducer(
  state: ContactDetailState,
  action: ContactDetailAction
): ContactDetailState {
  switch (action.type) {
    case 'contactLoadStarted':
      return { ...state, details: { ...state.details, loading: true } };
    case 'contactLoadFinished':
      return {
        ...state,
        details: action.contact
          ? {
              ...state.details,
              contact: action.contact,
              values: initialContactDetailsValues(action.contact),
              loading: false,
            }
          : { ...state.details, loading: false },
      };
    case 'detailsFieldChanged':
      return {
        ...state,
        details: {
          ...state.details,
          values: { ...state.details.values, [action.key]: action.value },
        },
      };
    case 'detailsSaveStarted':
      return { ...state, details: { ...state.details, saving: true } };
    case 'detailsSaveFinished':
      return { ...state, details: { ...state.details, saving: false } };

    case 'tagsLoaded':
      return {
        ...state,
        tags: {
          ...state.tags,
          all: action.all ?? state.tags.all,
          selectedIds: action.selectedIds ?? state.tags.selectedIds,
        },
      };
    case 'tagSaveStarted':
      return { ...state, tags: { ...state.tags, saving: true } };
    case 'tagToggled':
      return {
        ...state,
        tags: {
          ...state.tags,
          selectedIds: action.selected
            ? [...state.tags.selectedIds, action.tagId]
            : state.tags.selectedIds.filter((id) => id !== action.tagId),
        },
      };
    case 'tagSaveFinished':
      return { ...state, tags: { ...state.tags, saving: false } };

    case 'notesLoadStarted':
      return { ...state, notes: { ...state.notes, loading: true } };
    case 'notesLoadFinished':
      return {
        ...state,
        notes: {
          ...state.notes,
          items: action.items ?? state.notes.items,
          loading: false,
        },
      };
    case 'noteDraftChanged':
      return { ...state, notes: { ...state.notes, draft: action.draft } };
    case 'noteSaveStarted':
      return { ...state, notes: { ...state.notes, saving: true } };
    case 'noteAdded':
      return { ...state, notes: { ...state.notes, draft: '' } };
    case 'noteSaveFinished':
      return { ...state, notes: { ...state.notes, saving: false } };
    case 'noteDeleted':
      return {
        ...state,
        notes: {
          ...state.notes,
          items: state.notes.items.filter((n) => n.id !== action.noteId),
        },
      };

    case 'customLoadStarted':
      return { ...state, custom: { ...state.custom, loading: true } };
    case 'customLoadFinished':
      return {
        ...state,
        custom: {
          ...state.custom,
          fields: action.fields ?? state.custom.fields,
          values: action.values ?? state.custom.values,
          loading: false,
        },
      };
    case 'customValueChanged':
      return {
        ...state,
        custom: {
          ...state.custom,
          values: { ...state.custom.values, [action.fieldId]: action.value },
        },
      };
    case 'customSaveStarted':
      return { ...state, custom: { ...state.custom, saving: true } };
    case 'customSaveFinished':
      return { ...state, custom: { ...state.custom, saving: false } };

    case 'dealsLoadStarted':
      return { ...state, deals: { ...state.deals, loading: true } };
    case 'dealsLoaded':
      return { ...state, deals: { items: action.items, loading: false } };
  }
}
