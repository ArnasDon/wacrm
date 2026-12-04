import { describe, expect, it } from 'vitest';
import {
  buildSignupRequest,
  isFacebookOrigin,
  parseSignupMessage,
} from './embedded-signup-client';

const FB = 'https://www.facebook.com';

describe('isFacebookOrigin', () => {
  it.each([
    ['https://www.facebook.com', true],
    ['https://web.facebook.com', true],
    ['https://facebook.com', true],
    ['http://www.facebook.com', false],
    ['https://evilfacebook.com', false],
    ['https://facebook.com.evil.io', false],
    ['not a url', false],
  ])('%s → %s', (origin, expected) => {
    expect(isFacebookOrigin(origin)).toBe(expected);
  });
});

describe('parseSignupMessage', () => {
  const finish = {
    type: 'WA_EMBEDDED_SIGNUP',
    event: 'FINISH',
    data: {
      phone_number_id: '106540352242922',
      waba_id: '524126980791429',
      business_id: '2729063490586005',
    },
  };

  it('reads a FINISH message sent as a JSON string', () => {
    expect(parseSignupMessage(FB, JSON.stringify(finish))).toEqual({
      kind: 'finish',
      info: {
        phoneNumberId: '106540352242922',
        wabaId: '524126980791429',
        businessId: '2729063490586005',
        event: 'FINISH',
      },
    });
  });

  it('reads a coexistence finish sent as an object', () => {
    const msg = parseSignupMessage(FB, {
      ...finish,
      event: 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING',
    });
    expect(msg?.kind === 'finish' && msg.info.event).toBe(
      'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING'
    );
  });

  it('ignores messages from other origins and other types', () => {
    expect(
      parseSignupMessage('https://example.com', JSON.stringify(finish))
    ).toBeNull();
    expect(
      parseSignupMessage(FB, JSON.stringify({ type: 'OTHER' }))
    ).toBeNull();
    expect(parseSignupMessage(FB, 'cb=f1234&type=resize')).toBeNull();
  });

  it('reports a finish without ids as an error', () => {
    expect(parseSignupMessage(FB, { ...finish, data: {} })?.kind).toBe('error');
  });

  it('reads the abandoned step', () => {
    expect(
      parseSignupMessage(FB, {
        type: 'WA_EMBEDDED_SIGNUP',
        event: 'CANCEL',
        data: { current_step: 'PHONE_NUMBER_SETUP' },
      })
    ).toEqual({ kind: 'cancel', step: 'PHONE_NUMBER_SETUP' });
  });

  it('reads a user-reported error', () => {
    expect(
      parseSignupMessage(FB, {
        type: 'WA_EMBEDDED_SIGNUP',
        event: 'ERROR',
        data: {
          error_message: 'Name violates guidelines',
          error_code: 524126,
          session_id: 'f34b51',
          timestamp: '1',
        },
      })
    ).toEqual({
      kind: 'error',
      message: 'Name violates guidelines',
      code: '524126',
      sessionId: 'f34b51',
    });
  });
});

describe('buildSignupRequest', () => {
  it('maps to the route body', () => {
    expect(
      buildSignupRequest('code-1', {
        wabaId: '1',
        phoneNumberId: '2',
        businessId: null,
        event: 'FINISH',
      })
    ).toEqual({
      code: 'code-1',
      waba_id: '1',
      phone_number_id: '2',
      business_id: null,
      event: 'FINISH',
    });
  });
});
