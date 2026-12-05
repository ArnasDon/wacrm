import type { Contact, Deal, DealStatus, PipelineStage } from '@/types';

export interface DealFormValues {
  title: string;
  value: string;
  currency: string;
  contactId: string;
  stageId: string;
  assignedTo: string;
  expectedCloseDate: string;
  notes: string;
}

export function initialDealFormValues(
  deal: Deal | null | undefined,
  defaultStageId: string | undefined,
  stages: PipelineStage[],
  defaultCurrency: string
): DealFormValues {
  if (deal) {
    return {
      title: deal.title,
      value: String(deal.value ?? ''),
      currency: deal.currency || defaultCurrency,
      // contact_id is nullable when the contact has been deleted
      // (migration 004: ON DELETE SET NULL). "" means "no selection".
      contactId: deal.contact_id ?? '',
      stageId: deal.stage_id,
      assignedTo: deal.assigned_to ?? '',
      expectedCloseDate: deal.expected_close_date ?? '',
      notes: deal.notes ?? '',
    };
  }
  return {
    title: '',
    value: '',
    currency: defaultCurrency,
    contactId: '',
    stageId: defaultStageId || stages[0]?.id || '',
    assignedTo: '',
    expectedCloseDate: '',
    notes: '',
  };
}

export interface DealFormState {
  values: DealFormValues;
  contactPicker: {
    search: string;
    // The contact behind `values.contactId`, kept so it stays listed
    // even when the current search results don't include it.
    picked: Contact | null;
  };
  confirmDelete: boolean;
  saving: boolean;
  statusAction: DealStatus | null;
  deleting: boolean;
}

type DealFormAction =
  | { type: 'sheetOpened'; values: DealFormValues; picked: Contact | null }
  | { type: 'fieldChanged'; key: keyof DealFormValues; value: string }
  | { type: 'contactSearchChanged'; search: string }
  | { type: 'contactPicked'; contactId: string; contact: Contact | null }
  | { type: 'saveStarted' }
  | { type: 'saveFinished' }
  | { type: 'statusChangeStarted'; status: DealStatus }
  | { type: 'statusChangeFinished' }
  | { type: 'deleteConfirmRequested' }
  | { type: 'deleteConfirmDismissed' }
  | { type: 'deleteStarted' }
  | { type: 'deleteFinished' };

export function initialDealFormState(defaultCurrency: string): DealFormState {
  return {
    values: initialDealFormValues(null, undefined, [], defaultCurrency),
    contactPicker: { search: '', picked: null },
    confirmDelete: false,
    saving: false,
    statusAction: null,
    deleting: false,
  };
}

export function dealFormReducer(
  state: DealFormState,
  action: DealFormAction
): DealFormState {
  switch (action.type) {
    case 'sheetOpened':
      // In-flight flags are deliberately left as they are.
      return {
        ...state,
        values: action.values,
        contactPicker: { search: '', picked: action.picked },
        confirmDelete: false,
      };
    case 'fieldChanged':
      return {
        ...state,
        values: { ...state.values, [action.key]: action.value },
      };
    case 'contactSearchChanged':
      return {
        ...state,
        contactPicker: { ...state.contactPicker, search: action.search },
      };
    case 'contactPicked':
      return {
        ...state,
        values: { ...state.values, contactId: action.contactId },
        contactPicker: { ...state.contactPicker, picked: action.contact },
      };
    case 'saveStarted':
      return { ...state, saving: true };
    case 'saveFinished':
      return { ...state, saving: false };
    case 'statusChangeStarted':
      return { ...state, statusAction: action.status };
    case 'statusChangeFinished':
      return { ...state, statusAction: null };
    case 'deleteConfirmRequested':
      return { ...state, confirmDelete: true };
    case 'deleteConfirmDismissed':
      return { ...state, confirmDelete: false };
    case 'deleteStarted':
      return { ...state, deleting: true };
    case 'deleteFinished':
      return { ...state, deleting: false };
  }
}
