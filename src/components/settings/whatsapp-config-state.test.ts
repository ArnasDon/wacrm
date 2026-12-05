import { describe, it, expect } from 'vitest';
import {
  MASKED_TOKEN,
  configReducer,
  connectionHealthReducer,
  credentialsFromRow,
  healthActionFromPayload,
  initialConfigState,
  type ConfigState,
  type ConnectionHealth,
  type MetaErrorMeta,
} from './whatsapp-config-state';
import type { WhatsAppConfig as WhatsAppConfigType } from '@/types';

function makeRow(
  overrides: Partial<WhatsAppConfigType> = {}
): WhatsAppConfigType {
  return {
    id: 'cfg-1',
    user_id: 'user-1',
    access_token: 'encrypted-access',
    status: 'connected',
    phone_number_id: '123456',
    waba_id: '987654',
    verify_token: 'encrypted-verify',
    mirror_inbound_media: true,
    ...overrides,
  };
}

const meta: MetaErrorMeta = {
  code: 190,
  subcode: 463,
  fbtrace_id: 'trace-1',
  step: 'verify_phone',
};

function freeze<T>(value: T): T {
  return Object.freeze(value);
}

describe('credentialsFromRow', () => {
  it('masks the access token and masks the verify token only when one is stored', () => {
    expect(credentialsFromRow(makeRow())).toMatchObject({
      phoneNumberId: '123456',
      wabaId: '987654',
      accessToken: MASKED_TOKEN,
      verifyToken: MASKED_TOKEN,
    });
    expect(
      credentialsFromRow(makeRow({ verify_token: undefined })).verifyToken
    ).toBe('');
  });
});

describe('configReducer', () => {
  it('configLoaded reads mirror_inbound_media, defaulting to on when undefined', () => {
    const off = configReducer(initialConfigState, {
      type: 'configLoaded',
      row: makeRow({ mirror_inbound_media: false }),
    });
    expect(off.mirrorMedia).toBe(false);

    const legacy = configReducer(
      { ...initialConfigState, mirrorMedia: false },
      {
        type: 'configLoaded',
        row: makeRow({ mirror_inbound_media: undefined }),
      }
    );
    expect(legacy.mirrorMedia).toBe(true);
  });

  it('configLoaded with null clears config and form and turns mirroring back on', () => {
    const loaded = configReducer(initialConfigState, {
      type: 'configLoaded',
      row: makeRow({ mirror_inbound_media: false }),
    });
    const next = configReducer(loaded, { type: 'configLoaded', row: null });
    expect(next.config).toBeNull();
    expect(next.form).toEqual(credentialsFromRow(null));
    expect(next.mirrorMedia).toBe(true);
  });

  it('token-edited actions set the value and the matching edited flag only', () => {
    const state = freeze(
      configReducer(initialConfigState, {
        type: 'configLoaded',
        row: makeRow(),
      })
    );
    const a = configReducer(state, { type: 'accessTokenEdited', value: '' });
    expect(a.form.accessToken).toBe('');
    expect(a.form.tokenEdited).toBe(true);
    expect(a.form.verifyEdited).toBe(false);
    expect(a.form.verifyToken).toBe(MASKED_TOKEN);

    const v = configReducer(state, {
      type: 'verifyTokenEdited',
      value: 'new-verify',
    });
    expect(v.form.verifyToken).toBe('new-verify');
    expect(v.form.verifyEdited).toBe(true);
    expect(v.form.tokenEdited).toBe(false);
    expect(v.form.accessToken).toBe(MASKED_TOKEN);

    expect(state.form.tokenEdited).toBe(false);
    expect(state.form.verifyEdited).toBe(false);
  });

  it('resetCompleted keeps the typed PIN and clears config, credentials and failure', () => {
    const loaded = configReducer(initialConfigState, {
      type: 'configLoaded',
      row: makeRow(),
    });
    const state: ConfigState = freeze({
      ...loaded,
      form: {
        ...loaded.form,
        pin: '654321',
        accessToken: 'typed',
        tokenEdited: true,
      },
      saveFailure: { message: 'boom', meta },
      mirrorMedia: false,
    });
    const next = configReducer(state, { type: 'resetCompleted' });
    expect(next.config).toBeNull();
    expect(next.saveFailure).toBeNull();
    expect(next.form).toEqual({ ...credentialsFromRow(null), pin: '654321' });
    // Untouched by reset.
    expect(next.mirrorMedia).toBe(false);
    expect(state.form.accessToken).toBe('typed');
  });

  describe('mirror toggle', () => {
    const loaded = freeze(
      configReducer(initialConfigState, {
        type: 'configLoaded',
        row: makeRow(),
      })
    );

    it('fail rolls the switch back to the previous value; settle clears busy', () => {
      const started = configReducer(loaded, {
        type: 'mirrorToggleStarted',
        next: false,
      });
      const failed = configReducer(started, {
        type: 'mirrorToggleFailed',
        previous: true,
      });
      expect(failed.mirrorMedia).toBe(true);
      expect(failed.config?.mirror_inbound_media).toBe(true);
      const settled = configReducer(failed, { type: 'mirrorToggleSettled' });
      expect(settled.savingMirror).toBe(false);
    });

    it('success merges the new value into a copy of the config row', () => {
      const started = configReducer(loaded, {
        type: 'mirrorToggleStarted',
        next: false,
      });
      const ok = configReducer(started, {
        type: 'mirrorToggleSucceeded',
        next: false,
      });
      expect(ok.config?.mirror_inbound_media).toBe(false);
      expect(ok.config?.phone_number_id).toBe('123456');
      expect(ok.config).not.toBe(loaded.config);
      expect(loaded.config?.mirror_inbound_media).toBe(true);
    });
  });
});

describe('healthActionFromPayload', () => {
  it('maps needs_reset to token_corrupted, even when a reason is also given', () => {
    expect(
      healthActionFromPayload({
        connected: false,
        needs_reset: true,
        reason: 'meta_api_error',
        message: 'Token cannot be decrypted',
      })
    ).toEqual({
      type: 'disconnected',
      resetReason: 'token_corrupted',
      statusMessage: 'Token cannot be decrypted',
      statusMeta: null,
    });
  });

  it('maps reason meta_api_error and carries the meta through', () => {
    expect(
      healthActionFromPayload({
        reason: 'meta_api_error',
        message: 'Bad id',
        meta,
      })
    ).toEqual({
      type: 'disconnected',
      resetReason: 'meta_api_error',
      statusMessage: 'Bad id',
      statusMeta: meta,
    });
  });

  it('maps any other failure to a null reset reason and empty message', () => {
    expect(healthActionFromPayload({ reason: 'something_else' })).toEqual({
      type: 'disconnected',
      resetReason: null,
      statusMessage: '',
      statusMeta: null,
    });
  });
});

describe('connectionHealthReducer', () => {
  const failing: ConnectionHealth = freeze({
    connectionStatus: 'connected',
    resetReason: 'meta_api_error',
    statusMessage: 'Bad id',
    statusMeta: meta,
    wabaSubscription: { checked: true, subscribed: false, app_id_match: true },
  });

  it('checkFailed flips to disconnected but keeps message, meta and subscription', () => {
    const next = connectionHealthReducer(failing, { type: 'checkFailed' });
    expect(next).not.toBe(failing);
    expect(next).toEqual({ ...failing, connectionStatus: 'disconnected' });
    expect(failing.connectionStatus).toBe('connected');
  });
});
