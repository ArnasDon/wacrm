import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import messages from '@app-messages';

import type { Deal } from '@/types';
import { DealCard } from './deal-card';

function renderCard(expectedCloseDate: string) {
  const deal: Deal = {
    id: 'deal-1',
    user_id: 'user-1',
    pipeline_id: 'pipeline-1',
    stage_id: 'stage-1',
    contact_id: null,
    title: 'Renewal',
    value: 1000,
    currency: 'USD',
    expected_close_date: expectedCloseDate,
    created_at: '2026-12-01T12:00:00Z',
  };
  return renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <DealCard deal={deal} stage={null} onEdit={() => {}} />
    </NextIntlClientProvider>
  );
}

describe('DealCard expected close date', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  // Offsets are Date#getTimezoneOffset() on 1 January 2027 (minutes behind
  // UTC). Asserting them proves the zone really changed: in UTC the date is
  // right either way, so the test would otherwise pass without checking it.
  it.each([
    ['America/Los_Angeles', 480],
    ['America/Sao_Paulo', 180],
    ['UTC', 0],
    ['Pacific/Auckland', -780],
  ])('shows the saved calendar day in %s', (timeZone, offset) => {
    vi.stubEnv('TZ', timeZone);
    expect(new Date(2027, 0, 1).getTimezoneOffset()).toBe(offset);

    const html = renderCard('2027-01-01');

    expect(html).toContain('Jan 1, 2027');
    expect(html).not.toContain('Dec 31, 2026');
  });
});
