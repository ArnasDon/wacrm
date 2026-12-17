import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeDb, writes, type RecordedQuery } from './test-db';

vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: vi.fn() }));
vi.mock('@/lib/ai/providers/openai', () => ({ generateOpenAi: vi.fn() }));
vi.mock('@/lib/ai/usage', () => ({ logAiUsage: vi.fn() }));
vi.mock('@/lib/ai/config', () => ({ loadAiConfig: vi.fn() }));
vi.mock('@/lib/whatsapp/meta-api', () => ({ getMediaUrl: vi.fn() }));
vi.mock('@/lib/whatsapp/calls-api', () => ({
  resolveCallCredentials: vi.fn().mockResolvedValue({ accessToken: 'token' }),
}));

import { supabaseAdmin } from '@/lib/supabase/admin';
import { generateOpenAi } from '@/lib/ai/providers/openai';
import { loadAiConfig } from '@/lib/ai/config';
import { getMediaUrl } from '@/lib/whatsapp/meta-api';
import { resolveCallCredentials } from '@/lib/whatsapp/calls-api';
import {
  evaluateMetaTranscript,
  processCallTranscripts,
} from './transcription';

const text =
  '[Customer] Hola, necesito siete unidades. [Business] Perfecto, lo anoto para cotizar.';
const complete = {
  transcript: {
    text,
    duration: 60,
    confidence: 0.9,
    segments: [
      { speaker: 'Customer', text: 'Hola', end: 2 },
      { speaker: 'Business', text: 'Perfecto', end: 60 },
    ],
  },
};

describe('evaluateMetaTranscript', () => {
  it('accepts a complete conversation', () => {
    expect(evaluateMetaTranscript(complete, 62)).toEqual({
      state: 'available',
      text,
    });
  });
  it.each([
    ['the text stops early, as after a network change', { duration: 20 }],
    [
      'only one side was transcribed',
      { segments: [complete.transcript.segments[0]] },
    ],
    ['the confidence is low', { confidence: 0.2 }],
  ])('is partial when %s', (_name, change) => {
    expect(
      evaluateMetaTranscript(
        { transcript: { ...complete.transcript, ...change } },
        62
      ).state
    ).toBe('partial');
  });
  it('is unavailable without text', () => {
    expect(evaluateMetaTranscript({ transcript: { text: ' ' } }, 62)).toEqual({
      state: 'unavailable',
      text: null,
    });
    expect(evaluateMetaTranscript(null, 62).state).toBe('unavailable');
  });
});

describe('processCallTranscripts', () => {
  const now = new Date('2026-12-16T12:00:00Z');
  const job = {
    account_id: 'acc',
    call_session_id: 'call',
    state: 'processing',
    summary_state: 'idle',
    attempts: 0,
    next_attempt_at: 'x',
  };
  const granted: { granted: boolean; valid_until: string | null } = {
    granted: true,
    valid_until: null,
  };
  function run(changes: object, consent: typeof granted | null = granted) {
    const current = { ...job, ...changes };
    const db = fakeDb((query: RecordedQuery) => {
      if (query.table === 'call_sessions')
        return {
          phone_number_id: 'line',
          conversation_id: 'conv',
          contact_id: 'contact',
          duration_seconds: 60,
          ended_at: '2026-12-16T11:00:00Z',
        };
      if (query.table === 'call_transcription_consents') return consent;
      return query.calls[0][0] === 'select'
        ? [current]
        : { call_session_id: 'call' };
    });
    vi.mocked(supabaseAdmin).mockReturnValue(db.client);
    return processCallTranscripts(now).then(() =>
      writes(db.queries, 'call_transcripts')
        .slice(1)
        .map((query) => query.calls[0][1])
    );
  }
  function media(body: string, url = 'https://lookaside.fbsbx.com/x') {
    vi.mocked(getMediaUrl).mockResolvedValue({
      url,
      mimeType: 'application/json',
    } as never);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async () => new Response(body))
    );
    return createHash('sha256').update(body).digest('base64');
  }

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(resolveCallCredentials).mockResolvedValue({
      accessToken: 'token',
    } as never);
    vi.mocked(loadAiConfig).mockResolvedValue({
      provider: 'openai',
      apiKey: 'k',
      model: 'm',
    } as never);
  });

  it('archiva el documento verificado sin pedir un resumen', async () => {
    const media_digest = media(JSON.stringify(complete));
    expect(await run({ media_id: '1', media_digest })).toEqual([
      expect.objectContaining({
        state: 'available',
        transcript_text: text,
        summary_state: 'idle',
        original_json: JSON.stringify(complete),
      }),
    ]);
    expect(generateOpenAi).not.toHaveBeenCalled();
  });

  it('never summarizes a partial transcript', async () => {
    const media_digest = media(
      JSON.stringify({ transcript: { ...complete.transcript, duration: 5 } })
    );
    expect(await run({ media_id: '1', media_digest })).toEqual([
      expect.objectContaining({ state: 'partial', summary_state: 'idle' }),
    ]);
  });

  it('discards a file that does not match its digest or comes from another host', async () => {
    media(JSON.stringify(complete));
    expect(await run({ media_id: '1', media_digest: 'other' })).toEqual([
      { next_attempt_at: expect.any(String) },
    ]);
    const media_digest = media(
      JSON.stringify(complete),
      'https://attacker.example/x'
    );
    expect(await run({ media_id: '1', media_digest })).toEqual([
      { next_attempt_at: expect.any(String) },
    ]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('cancels the summary without contacting OpenAI when it is no longer allowed (PRIV-004)', async () => {
    const ready = {
      state: 'available',
      summary_state: 'pending',
      transcript_text: text,
    };
    const cancelled = [{ summary_state: 'idle' }];
    expect(await run(ready, { granted: false, valid_until: null })).toEqual(
      cancelled
    );
    expect(
      await run(ready, { granted: true, valid_until: '2020-01-01T00:00:00Z' })
    ).toEqual(cancelled);
    expect(await run(ready, null)).toEqual(cancelled);
    // `loadAiConfig` returns null when the company has the assistant switched off.
    vi.mocked(loadAiConfig).mockResolvedValue(null);
    expect(await run(ready)).toEqual(cancelled);
    expect(
      vi
        .mocked(loadAiConfig)
        .mock.calls.every(([, , options]) => options?.requireActive !== false)
    ).toBe(true);
    expect(generateOpenAi).not.toHaveBeenCalled();
  });

  it('cancela incluso un resumen pendiente con autorización vigente', async () => {
    expect(
      await run({
        state: 'available',
        summary_state: 'pending',
        transcript_text: text,
      })
    ).toEqual([{ summary_state: 'idle' }]);
    expect(generateOpenAi).not.toHaveBeenCalled();
  });
  it('espera un webhook tardío sin cerrar la llamada a los veinte minutos', async () => {
    expect(await run({})).toEqual([]);
  });
});
