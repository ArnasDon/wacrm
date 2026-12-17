// «Generar notas» en pantalla: confirmar con cifras, ver cómo va y detener.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import en from '../../../messages/en.json';
import es from '../../../messages/es.json';
import ko from '../../../messages/ko.json';
import type { SummaryRunStatus } from '@/lib/ai/summary-run';

import { AiSummaryRun } from './ai-summary-run';

const t = es.Settings.aiConfig.summaryRun;
const idle: SummaryRunStatus = { ai: 'ready', missing: 12, outdated: 30, minutes: 11, run: null };
const going = (done: number, pending: number, state: 'running' | 'stopping' | 'stopped' | 'finished' = 'running'): SummaryRunStatus => ({
  ai: 'ready', missing: 0, outdated: 0, minutes: 5,
  run: { state, startedAt: '2026-12-17T12:00:00Z', done, pending, failed: 0, cancelled: 0, error: null },
});

let answers: Record<string, SummaryRunStatus | number>;
const requests: Array<{ method: string; url: string; body?: string }> = [];
beforeEach(() => {
  requests.length = 0;
  answers = { GET: idle };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    requests.push({ method, url, body: init?.body as string | undefined });
    const answer = answers[`${method} ${url.split('days=')[1] ?? ''}`.trim()] ?? answers[method];
    return typeof answer === 'number' ? Response.json({ code: 'ai_not_ready' }, { status: answer }) : Response.json(answer);
  }));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const show = (locale = 'es', messages: typeof es = es) =>
  render(<NextIntlClientProvider locale={locale} timeZone="UTC" messages={messages}><AiSummaryRun /></NextIntlClientProvider>);
const openDialog = async () => {
  const button = await screen.findByRole('button', { name: t.generate });
  await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(button);
};

test('confirma con las cifras antes de empezar y pide el periodo elegido', async () => {
  answers.POST = going(0, 42);
  show();
  await openDialog();
  expect(await screen.findByText('Se generarán 12 y se actualizarán 30.')).toBeTruthy();
  expect(screen.getByText('Duración aproximada: 11 minutos.')).toBeTruthy();
  expect(requests.every(({ method }) => method === 'GET')).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: t.confirm }));
  const bar = await screen.findByRole('progressbar', { name: t.title });
  expect(bar.getAttribute('aria-valuemax')).toBe('42');
  expect(JSON.parse(requests.find(({ method }) => method === 'POST')!.body!)).toEqual({ days: 30 });
});

test('con cero pendientes dice que está al día y no deja empezar', async () => {
  answers.GET = { ...idle, missing: 0, outdated: 0, minutes: 0 };
  show();
  await openDialog();
  expect(await screen.findByText(t.upToDate)).toBeTruthy();
  expect((screen.getByRole('button', { name: t.confirm }) as HTMLButtonElement).disabled).toBe(true);
});

test.each(['inactive', 'missing_key', 'key_unreadable'] as const)('sin IA que usar dice por qué: %s', async (ai) => {
  answers.GET = { ...idle, ai };
  show();
  expect(await screen.findByText(t.off[ai])).toBeTruthy();
  expect((screen.getByRole('button', { name: t.generate }) as HTMLButtonElement).disabled).toBe(true);
});

test('al recargar sigue el progreso, sin anunciar cada cifra, y avisa al terminar', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  answers.GET = going(3, 7);
  show();
  expect(await screen.findByText('Pendientes: 7 · Hechas: 3 · Fallidas: 0')).toBeTruthy();
  const live = screen.getByRole('status');
  expect(live.textContent).toBe(t.started);
  answers.GET = going(6, 4);
  await act(() => vi.advanceTimersByTimeAsync(5_000));
  expect(screen.getByText('Pendientes: 4 · Hechas: 6 · Fallidas: 0')).toBeTruthy();
  expect(screen.getByRole('status')).toBe(live);
  expect(live.textContent).toBe(t.started);
  answers.GET = { ...going(9, 0, 'finished'), run: { ...going(9, 0, 'finished').run!, failed: 1, error: 'timeout' } };
  await act(() => vi.advanceTimersByTimeAsync(5_000));
  expect(live.textContent).toContain('Terminado: 9 notas listas.');
  expect(live.textContent).toContain(`1 no se pudo generar. ${t.reasons.timeout}`);
  const before = requests.length;
  await act(() => vi.advanceTimersByTimeAsync(30_000));
  expect(requests).toHaveLength(before);
});

test('detener lo pide una vez y no pierde el sitio del teclado', async () => {
  answers.GET = going(1, 5);
  answers.DELETE = { ...going(1, 1, 'stopping') };
  show();
  fireEvent.click(await screen.findByRole('button', { name: t.stop }));
  expect((await screen.findByRole('button', { name: t.stopping }) as HTMLButtonElement).disabled).toBe(true);
  expect(requests.filter(({ method }) => method === 'DELETE')).toHaveLength(1);
  expect(document.activeElement).toBe(screen.getByRole('group', { name: t.title }));
});

test.each([['en', en], ['ko', ko]] as const)('se lee entero en %s', async (locale, messages) => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  answers.GET = { ...going(2, 0, 'stopped'), run: { ...going(2, 0, 'stopped').run!, failed: 1, cancelled: 4, error: 'invalid_key' } };
  show(locale, messages as unknown as typeof es);
  const { summaryRun } = messages.Settings.aiConfig;
  expect(await screen.findByText(new RegExp(summaryRun.reasons.invalid_key))).toBeTruthy();
  expect(errors).not.toHaveBeenCalled();
});
