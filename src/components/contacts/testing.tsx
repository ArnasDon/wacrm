// Apoyo de las pruebas de contactos, embudos y panel: textos reales en
// español y un cliente de Supabase que anota cada petición.
import { render } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactElement } from 'react';
import es from '../../../messages/es.json';

export interface DbCall {
  table: string;
  op: 'select' | 'insert' | 'update' | 'delete' | 'upsert' | 'rpc';
  payload?: unknown;
  columns?: string;
  filters: [method: string, ...args: unknown[]][];
  signal?: AbortSignal;
}
type Answer = { data?: unknown; error?: unknown; count?: number | null };

/** `answer` decides what each request gets; by default, an empty list. */
export function fakeDb(answer: (call: DbCall) => Answer | Promise<Answer> | undefined = () => undefined) {
  const calls: DbCall[] = [];
  const request = (call: DbCall) => {
    calls.push(call);
    const builder: unknown = new Proxy({}, {
      get(_target, method: string) {
        if (method === 'then') {
          return (yes: (value: Answer) => unknown, no: (error: unknown) => unknown) =>
            Promise.resolve(answer(call)).then((value) => ({ data: [], error: null, count: 0, ...value })).then(yes, no);
        }
        return (...args: unknown[]) => {
          if (method === 'select') call.columns = args[0] as string;
          else if (method === 'abortSignal') call.signal = args[0] as AbortSignal;
          else if (['insert', 'update', 'delete', 'upsert'].includes(method)) {
            call.op = method as DbCall['op'];
            call.payload = args[0];
          } else call.filters.push([method, ...args]);
          return builder;
        };
      },
    });
    return builder;
  };
  return {
    calls,
    client: {
      from: (table: string) => request({ table, op: 'select', filters: [] }),
      rpc: (table: string, payload: unknown) => request({ table, op: 'rpc', payload, filters: [] }),
      auth: { getSession: async () => ({ data: { session: { user: { id: 'user' } } } }) },
    },
  };
}

export const withTexts = (ui: ReactElement) => (
  <NextIntlClientProvider locale="es" messages={es} timeZone="America/Lima">{ui}</NextIntlClientProvider>
);

export const renderEs = (ui: ReactElement) => render(withTexts(ui));
