import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/whatsapp/meta-api', () => ({ sendTemplateMessage: vi.fn() }));
vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: (v: string) => v }));

import { noticeParams, paymentLink, sendBillingNotices } from './notify';

const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
});

const notice = {
  kind: 'grace' as const,
  account_id: 'a1',
  phone: '919876543210',
  business: 'Acme',
  plan: 'Growth',
  date: '2026-12-12T00:00:00Z',
};

describe('billing notices', () => {
  it('fills the template: business, plan, date, link to Billing', () => {
    process.env.NEXT_PUBLIC_SITE_URL = 'https://www.dealsbazar.in/';
    expect(paymentLink()).toBe('https://www.dealsbazar.in/settings?tab=billing');
    expect(noticeParams(notice)).toEqual(['Acme', 'Growth', '12 Dec 2026', 'https://www.dealsbazar.in/settings?tab=billing']);
  });

  it('sends nothing without a template configured', async () => {
    delete process.env.BILLING_NOTIFY_TEMPLATE;
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const db = { from: vi.fn() };
    const r = await sendBillingNotices(db as never, [notice]);
    expect(r).toEqual({ sent: 0, skipped: 1, failed: 0 });
    expect(db.from).not.toHaveBeenCalled();
  });
});
