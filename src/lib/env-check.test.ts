import { describe, expect, it } from 'vitest';

import { checkEnv } from './env-check';

const GOOD = {
  NEXT_PUBLIC_SUPABASE_URL: 'https://x.supabase.co',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon',
  SUPABASE_SERVICE_ROLE_KEY: 'service',
  ENCRYPTION_KEY: 'a'.repeat(64),
  META_APP_SECRET: 'meta',
  NEXT_PUBLIC_SITE_URL: 'https://www.dealsbazar.in',
  CRON_SECRET: 'cron',
  RAZORPAY_KEY_ID: 'rzp_live_x',
  RAZORPAY_KEY_SECRET: 'secret',
  BILLING_NOTIFY_TEMPLATE: 'billing_reminder',
};

describe('checkEnv', () => {
  it('is quiet for a complete production setup', () => {
    expect(checkEnv(GOOD)).toEqual({ errors: [], warnings: [] });
  });

  it('names each missing required variable', () => {
    const { errors } = checkEnv({ ...GOOD, NEXT_PUBLIC_SUPABASE_URL: '', SUPABASE_SERVICE_ROLE_KEY: undefined });
    expect(errors).toHaveLength(2);
    expect(errors[0]).toContain('NEXT_PUBLIC_SUPABASE_URL');
    expect(errors[1]).toContain('SUPABASE_SERVICE_ROLE_KEY');
  });

  it('rejects a malformed encryption key and missing cron secrets', () => {
    const { errors } = checkEnv({ ...GOOD, ENCRYPTION_KEY: 'short', CRON_SECRET: undefined });
    expect(errors.some((e) => e.includes('64 hex'))).toBe(true);
    expect(errors.some((e) => e.includes('CRON_SECRET'))).toBe(true);
  });

  it('warns about dummy payments, dry-run templates and per-instance limits', () => {
    const { errors, warnings } = checkEnv({
      ...GOOD,
      RAZORPAY_KEY_ID: undefined,
      PAYMENTS_DUMMY: 'true',
      WHATSAPP_TEMPLATES_DRY_RUN: '1',
      RATE_LIMIT_STORE: 'memory',
    });
    expect(errors).toEqual([]);
    expect(warnings.join(' ')).toMatch(/PAYMENTS_DUMMY.*DRY_RUN.*RATE_LIMIT_STORE/);
  });
});
