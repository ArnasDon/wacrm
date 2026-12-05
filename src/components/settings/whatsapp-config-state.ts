import type { WhatsAppConfig as WhatsAppConfigType } from '@/types';

export const MASKED_TOKEN = '••••••••••••••••';

export type ConnectionStatus = 'connected' | 'disconnected' | 'unknown';
export type ResetReason = 'token_corrupted' | 'meta_api_error' | null;

// `meta` object the config route attaches to every failed Meta call
// (issue #505): what a user quotes to Meta support.
export type MetaErrorMeta = {
  code: number | null;
  subcode: number | null;
  fbtrace_id: string | null;
  step: string;
  field?: string | null;
  message?: string | null;
};
export type MetaFailure = { message: string; meta: MetaErrorMeta | null };
export type WabaSubscription = {
  checked: boolean;
  subscribed: boolean | null;
  app_id_match: boolean | null;
  error?: string;
};

// Result of the last health check against Meta.
export type ConnectionHealth = {
  connectionStatus: ConnectionStatus;
  resetReason: ResetReason;
  statusMessage: string;
  // Structured details of the last failed Meta call (health check or
  // save) — rendered as small muted text under the actionable message.
  statusMeta: MetaErrorMeta | null;
  wabaSubscription: WabaSubscription | null;
};

export type ConnectionHealthAction =
  | { type: 'connected'; wabaSubscription: WabaSubscription | null }
  | {
      type: 'disconnected';
      resetReason: ResetReason;
      statusMessage: string;
      statusMeta: MetaErrorMeta | null;
    }
  // Health check itself threw — flip the status but keep the last
  // message/meta/subscription on screen.
  | { type: 'checkFailed' }
  // No config row (or it was just reset): disconnected with nothing to say.
  | { type: 'cleared' };

export const initialConnectionHealth: ConnectionHealth = {
  connectionStatus: 'unknown',
  resetReason: null,
  statusMessage: '',
  statusMeta: null,
  wabaSubscription: null,
};

export function connectionHealthReducer(
  state: ConnectionHealth,
  action: ConnectionHealthAction
): ConnectionHealth {
  switch (action.type) {
    case 'connected':
      return {
        connectionStatus: 'connected',
        resetReason: null,
        statusMessage: '',
        statusMeta: null,
        wabaSubscription: action.wabaSubscription,
      };
    case 'disconnected':
      return {
        connectionStatus: 'disconnected',
        resetReason: action.resetReason,
        statusMessage: action.statusMessage,
        statusMeta: action.statusMeta,
        wabaSubscription: null,
      };
    case 'checkFailed':
      return { ...state, connectionStatus: 'disconnected' };
    case 'cleared':
      return { ...initialConnectionHealth, connectionStatus: 'disconnected' };
  }
}

// Body of GET /api/whatsapp/config (only the fields the health state reads).
export type HealthPayload = {
  connected?: boolean;
  needs_reset?: boolean;
  reason?: string;
  message?: string;
  meta?: MetaErrorMeta | null;
  waba_subscription?: WabaSubscription | null;
};

export function healthActionFromPayload(
  payload: HealthPayload
): ConnectionHealthAction {
  if (payload.connected) {
    return {
      type: 'connected',
      wabaSubscription: payload.waba_subscription ?? null,
    };
  }
  return {
    type: 'disconnected',
    resetReason: payload.needs_reset
      ? 'token_corrupted'
      : payload.reason === 'meta_api_error'
        ? 'meta_api_error'
        : null,
    statusMessage: payload.message || '',
    statusMeta: payload.meta ?? null,
  };
}

export type CredentialsFormValues = {
  phoneNumberId: string;
  wabaId: string;
  accessToken: string;
  verifyToken: string;
  pin: string;
  tokenEdited: boolean;
  verifyEdited: boolean;
};

export function credentialsFromRow(
  row: Pick<
    WhatsAppConfigType,
    'phone_number_id' | 'waba_id' | 'verify_token'
  > | null
): CredentialsFormValues {
  if (!row) {
    return {
      phoneNumberId: '',
      wabaId: '',
      accessToken: '',
      verifyToken: '',
      pin: '',
      tokenEdited: false,
      verifyEdited: false,
    };
  }
  return {
    phoneNumberId: row.phone_number_id || '',
    wabaId: row.waba_id || '',
    accessToken: MASKED_TOKEN,
    // Same treatment as the access token: the row carries the encrypted
    // value, which is enough to know one exists. Show a mask instead of
    // an empty box so nobody concludes the token was never saved.
    verifyToken: row.verify_token ? MASKED_TOKEN : '',
    verifyEdited: false,
    pin: '',
    tokenEdited: false,
  };
}

export type ConfigState = {
  config: WhatsAppConfigType | null;
  form: CredentialsFormValues;
  // Inbound-media mirror (issue #466) — see the note in the component.
  mirrorMedia: boolean;
  savingMirror: boolean;
  saving: boolean;
  saveFailure: MetaFailure | null;
};

export type ConfigAction =
  | { type: 'configLoaded'; row: WhatsAppConfigType | null }
  | {
      type: 'fieldChanged';
      field: 'phoneNumberId' | 'wabaId' | 'pin';
      value: string;
    }
  // Typing in (or focusing a masked) token box marks it as edited.
  | { type: 'accessTokenEdited'; value: string }
  | { type: 'verifyTokenEdited'; value: string }
  | { type: 'pinCleared' }
  | { type: 'mirrorToggleStarted'; next: boolean }
  | { type: 'mirrorToggleSucceeded'; next: boolean }
  | { type: 'mirrorToggleFailed'; previous: boolean }
  | { type: 'mirrorToggleSettled' }
  | { type: 'saveStarted' }
  | { type: 'saveRejected'; failure: MetaFailure }
  | { type: 'saveAccepted' }
  | { type: 'registrationFailedAfterSave'; failure: MetaFailure }
  | { type: 'saveSettled' }
  | { type: 'resetCompleted' };

export const initialConfigState: ConfigState = {
  config: null,
  form: credentialsFromRow(null),
  mirrorMedia: true,
  savingMirror: false,
  saving: false,
  saveFailure: null,
};

export function configReducer(
  state: ConfigState,
  action: ConfigAction
): ConfigState {
  switch (action.type) {
    case 'configLoaded':
      return {
        ...state,
        config: action.row,
        form: credentialsFromRow(action.row),
        // Undefined on a row read before migration 039 — treat that as
        // on, matching the webhook's own default.
        mirrorMedia: action.row
          ? action.row.mirror_inbound_media !== false
          : true,
      };
    case 'fieldChanged':
      return {
        ...state,
        form: { ...state.form, [action.field]: action.value },
      };
    case 'accessTokenEdited':
      return {
        ...state,
        form: { ...state.form, accessToken: action.value, tokenEdited: true },
      };
    case 'verifyTokenEdited':
      return {
        ...state,
        form: { ...state.form, verifyToken: action.value, verifyEdited: true },
      };
    case 'pinCleared':
      return { ...state, form: { ...state.form, pin: '' } };
    case 'mirrorToggleStarted':
      return { ...state, mirrorMedia: action.next, savingMirror: true };
    case 'mirrorToggleSucceeded':
      return {
        ...state,
        config: state.config
          ? { ...state.config, mirror_inbound_media: action.next }
          : state.config,
      };
    case 'mirrorToggleFailed':
      // Roll the optimistic switch back rather than leaving the UI ahead
      // of the row.
      return { ...state, mirrorMedia: action.previous };
    case 'mirrorToggleSettled':
      return { ...state, savingMirror: false };
    case 'saveStarted':
      return { ...state, saving: true };
    case 'saveRejected':
      return { ...state, saving: false, saveFailure: action.failure };
    case 'saveAccepted':
      return { ...state, saveFailure: null };
    case 'registrationFailedAfterSave':
      return { ...state, saveFailure: action.failure };
    case 'saveSettled':
      return { ...state, saving: false };
    case 'resetCompleted':
      return {
        ...state,
        config: null,
        // Reset clears the credentials but leaves the PIN as typed.
        form: { ...credentialsFromRow(null), pin: state.form.pin },
        saveFailure: null,
      };
  }
}

export type RegistrationProbe = {
  live: boolean;
  checks: Record<string, boolean | null>;
  errors?: string[];
  last_registration_error?: string | null;
  registered_at?: string | null;
  subscribed_apps_at?: string | null;
};

export type RegistrationCheck = {
  verifyingRegistration: boolean;
  registrationProbe: RegistrationProbe | null;
};

export type RegistrationCheckAction =
  | { type: 'verifyStarted' }
  | { type: 'probeReceived'; probe: RegistrationProbe }
  // Stale probe results are dropped whenever the row is reloaded.
  | { type: 'probeCleared' }
  | { type: 'verifySettled' };

export const initialRegistrationCheck: RegistrationCheck = {
  verifyingRegistration: false,
  registrationProbe: null,
};

export function registrationCheckReducer(
  state: RegistrationCheck,
  action: RegistrationCheckAction
): RegistrationCheck {
  switch (action.type) {
    case 'verifyStarted':
      return { verifyingRegistration: true, registrationProbe: null };
    case 'probeReceived':
      return { ...state, registrationProbe: action.probe };
    case 'probeCleared':
      return { ...state, registrationProbe: null };
    case 'verifySettled':
      return { ...state, verifyingRegistration: false };
  }
}
