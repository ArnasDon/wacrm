import { describe, expect, it, vi } from 'vitest';

import { pages } from './paginate';
import { streamText } from './stream';

const BATCH = 'x'.repeat(100_000);
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

describe('streamText (BE-006)', () => {
  it('no pide más de dos lotes si el cliente no lee', async () => {
    const produced = vi.fn();
    const stream = streamText(
      (async function* () {
        for (let i = 0; i < 200; i++) {
          produced();
          yield BATCH;
        }
      })(),
      () => {},
    );
    const reader = stream.getReader();
    await reader.read();
    await settle();
    expect(produced.mock.calls.length).toBeLessThanOrEqual(2);
    await reader.cancel();
  });

  it('deja de trabajar si el cliente se va', async () => {
    const stopped = vi.fn();
    const stream = streamText(
      (async function* () {
        try {
          for (;;) yield BATCH;
        } finally {
          stopped();
        }
      })(),
      () => {},
    );
    const reader = stream.getReader();
    await reader.read();
    await reader.cancel();
    expect(stopped).toHaveBeenCalledOnce();
  });

  it('un fallo a medias corta la descarga en vez de darla por completa', async () => {
    const onError = vi.fn();
    const failure = new Error('caída');
    const stream = streamText(
      (async function* () {
        yield BATCH;
        throw failure;
      })(),
      onError,
    );
    await expect(new Response(stream).text()).rejects.toThrow();
    expect(onError).toHaveBeenCalledWith(failure);
  });

  it('junta los trozos pequeños sin perder ninguno', async () => {
    const parts = Array.from({ length: 5000 }, (_, i) => `línea ${i}\n`);
    const text = await new Response(streamText((async function* () { yield* parts; })(), () => {})).text();
    expect(text).toBe(parts.join(''));
  });
});

it('pages no pide la página siguiente hasta consumir la anterior', async () => {
  const rows = Array.from({ length: 25 }, (_, i) => i);
  const fetchPage = vi.fn(async (from: number, to: number) => ({ data: rows.slice(from, to + 1), error: null }));
  const reader = pages(fetchPage, 10);
  expect((await reader.next()).value).toEqual(rows.slice(0, 10));
  expect(fetchPage).toHaveBeenCalledTimes(1);
  const rest: number[] = [];
  for await (const page of reader) rest.push(...page);
  expect(rest).toEqual(rows.slice(10));
  expect(fetchPage).toHaveBeenCalledTimes(3);
});
