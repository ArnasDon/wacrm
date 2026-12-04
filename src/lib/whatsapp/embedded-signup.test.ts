import { describe, expect, it } from 'vitest';
import {
  embeddedSignupServerConfig,
  generateRegistrationPin,
  parseEmbeddedSignupRequest,
  tokenExpiryIso,
  tokenGrantsWaba,
} from './embedded-signup';
import type { BusinessTokenInfo } from './meta-api';

const valid = {
  code: 'AQBhlXsct-Mx_J.Ybw~b',
  waba_id: '524126980791429',
  phone_number_id: '106540352242922',
  business_id: '2729063490586005',
  event: 'FINISH',
};

describe('parseEmbeddedSignupRequest', () => {
  it('accepts the session info and code', () => {
    expect(parseEmbeddedSignupRequest(valid)).toEqual({
      ok: true,
      value: {
        code: valid.code,
        wabaId: valid.waba_id,
        phoneNumberId: valid.phone_number_id,
        businessId: valid.business_id,
        event: 'FINISH',
      },
    });
  });

  it('treats a missing business id as null', () => {
    const r = parseEmbeddedSignupRequest({ ...valid, business_id: undefined });
    expect(r.ok && r.value.businessId).toBeNull();
  });

  it.each([
    [{ code: 'has spaces in it' }, 'code'],
    [{ code: 'x'.repeat(5000) }, 'code'],
    [{ waba_id: 524126980791429 }, 'waba_id'],
    [{ phone_number_id: '+1 650 555' }, 'phone_number_id'],
    [{ business_id: 'abc' }, 'business_id'],
    [{ event: 'FINISH_ONLY_WABA' }, 'event'],
  ])('rejects %j', (override, field) => {
    expect(parseEmbeddedSignupRequest({ ...valid, ...override })).toEqual({
      ok: false,
      field,
    });
  });

  it('rejects a non-object body', () => {
    expect(parseEmbeddedSignupRequest(null)).toEqual({
      ok: false,
      field: 'code',
    });
  });
});

function info(scopes: BusinessTokenInfo['granularScopes']): BusinessTokenInfo {
  return { appId: 'app', isValid: true, expiresAt: 0, granularScopes: scopes };
}

describe('tokenGrantsWaba', () => {
  it('needs whatsapp_business_management on that WABA', () => {
    expect(
      tokenGrantsWaba(
        info([
          { scope: 'whatsapp_business_management', target_ids: ['1', '2'] },
        ]),
        '2'
      )
    ).toBe(true);
    expect(
      tokenGrantsWaba(
        info([{ scope: 'whatsapp_business_management', target_ids: ['1'] }]),
        '2'
      )
    ).toBe(false);
  });

  it('treats a scope without target ids as covering every WABA', () => {
    expect(
      tokenGrantsWaba(info([{ scope: 'whatsapp_business_management' }]), '2')
    ).toBe(true);
  });

  it('refuses a token without the management scope', () => {
    expect(
      tokenGrantsWaba(
        info([{ scope: 'whatsapp_business_messaging', target_ids: ['2'] }]),
        '2'
      )
    ).toBe(false);
  });
});

describe('tokenExpiryIso', () => {
  it('maps 0 and null to never', () => {
    expect(tokenExpiryIso(0)).toBeNull();
    expect(tokenExpiryIso(null)).toBeNull();
  });
  it('converts unix seconds', () => {
    expect(tokenExpiryIso(1_700_000_000)).toBe('2023-11-14T22:13:20.000Z');
  });
});

describe('generateRegistrationPin', () => {
  it('returns 6 digits without a leading zero', () => {
    for (let i = 0; i < 50; i++)
      expect(generateRegistrationPin()).toMatch(/^[1-9]\d{5}$/);
  });
});

describe('embeddedSignupServerConfig', () => {
  it('uses the first of several app secrets', () => {
    expect(
      embeddedSignupServerConfig({
        META_APP_ID: ' 123 ',
        META_APP_SECRET: 'a, b',
      })
    ).toEqual({
      appId: '123',
      appSecret: 'a',
    });
  });
  it('is null without both values', () => {
    expect(embeddedSignupServerConfig({ META_APP_ID: '123' })).toBeNull();
    expect(embeddedSignupServerConfig({ META_APP_SECRET: 'a' })).toBeNull();
  });
});
