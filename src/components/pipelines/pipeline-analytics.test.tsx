import { formatCurrency } from '@/lib/currency';
import { formatDealAmounts } from './deal-amounts';
import { APP_FORMAT_LOCALE } from '@/lib/i18n/format-locale';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { Deal, PipelineStage } from '@/types';
import { PipelineAnalytics } from './pipeline-analytics';

vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => ({ defaultCurrency: 'USD' }),
}));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/lib/i18n/translate', () => ({ getT: () => (key: string) => key }));

it('shows the stored deal currency when all pipeline deals are in EUR', () => {
  const stages = [{ id: 'lead', position: 0 }] as PipelineStage[];
  const deals = [
    {
      id: 'one',
      stage_id: 'lead',
      status: 'open',
      value: 100,
      currency: 'EUR',
    },
  ] as Deal[];
  const html = renderToStaticMarkup(
    createElement(PipelineAnalytics, { stages, deals })
  );
  const value = html.match(
    />pipelineValue<\/span>[\s\S]*?<p[^>]*>([^<]*)<\/p>/
  )?.[1];
  expect(value).toEqual(
    new Intl.NumberFormat(APP_FORMAT_LOCALE, {
      style: 'currency',
      currency: 'EUR',
      maximumFractionDigits: 0,
    }).format(100)
  );
});

it('groups totals, averages and weighted amounts by deal currency', () => {
  const deals = [
    { value: 100, currency: 'EUR' },
    { value: 200, currency: 'eur' },
    { value: 20 },
  ] as Deal[];
  const eur = (value: number) => formatCurrency(value, 'EUR');
  const usd = (value: number) => formatCurrency(value, 'USD');
  expect(formatDealAmounts(deals, 'USD')).toBe([eur(300), usd(20)].join(' / '));
  expect(formatDealAmounts(deals, 'USD', 'average')).toBe(
    [eur(150), usd(20)].join(' / ')
  );
  expect(formatDealAmounts(deals, 'USD', 'total', () => 0.1)).toBe(
    [eur(30), usd(2)].join(' / ')
  );
  expect(formatDealAmounts([], 'USD')).toBe(usd(0));
});
