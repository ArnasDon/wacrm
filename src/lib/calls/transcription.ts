import { log } from '@/lib/observability/log';
import { createHash } from 'node:crypto';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { getMediaUrl } from '@/lib/whatsapp/meta-api';
import {
  resolveCallCredentials,
  type MetaTranscription,
} from '@/lib/whatsapp/calls-api';

const MAX_DOCUMENT_BYTES = 4 * 1024 * 1024;
const WINDOW_MS = 7 * 24 * 60 * 60_000;

export async function prepareCallTranscription(
  accountId: string,
  callId: string,
  contactId: string | null,
  skipped: boolean
): Promise<MetaTranscription | undefined> {
  if (!contactId || skipped) return;
  const { data, error } = await supabaseAdmin().rpc(
    'opt_in_call_transcription',
    {
      p_account: accountId,
      p_call: callId,
      p_contact: contactId,
    }
  );
  if (error || !data) return;
  return { status: 'ENABLED', purpose: data, announcement_language: 'es' };
}

export async function queueCallTranscript(
  accountId: string,
  phoneNumberId: string,
  metaCallId: string,
  document: { id?: string; sha256?: string; mime_type?: string } | undefined
): Promise<void> {
  if (
    !document ||
    !/^\d{1,32}$/.test(document.id ?? '') ||
    !/^[A-Za-z0-9+/]{43}=$/.test(document.sha256 ?? '') ||
    document.mime_type !== 'application/json'
  )
    return;
  const db = supabaseAdmin();
  const { data: session, error } = await db
    .from('call_sessions')
    .select('id')
    .eq('account_id', accountId)
    .eq('phone_number_id', phoneNumberId)
    .eq('direction', 'USER_INITIATED')
    .eq('wa_call_id', metaCallId)
    .maybeSingle();
  if (error) throw error;
  if (!session) return;
  const now = new Date().toISOString();
  const { error: writeError } = await db
    .from('call_transcripts')
    .update({
      media_id: document.id,
      media_digest: document.sha256,
      received_at: now,
      next_attempt_at: now,
      attempts: 0,
    })
    .eq('account_id', accountId)
    .eq('call_session_id', session.id)
    .eq('state', 'processing')
    .is('received_at', null);
  if (writeError) throw writeError;
}

export function evaluateMetaTranscript(
  value: unknown,
  callDuration: number | null
) {
  const body = value as {
    transcript?: {
      text?: unknown;
      duration?: unknown;
      confidence?: unknown;
      segments?: unknown;
    };
  } | null;
  const raw = body?.transcript;
  const text = typeof raw?.text === 'string' ? raw.text.trim() : '';
  if (!text) return { state: 'unavailable', text: null } as const;
  const seconds = typeof raw?.duration === 'number' ? raw.duration : 0;
  const confidence = typeof raw?.confidence === 'number' ? raw.confidence : 0;
  const segments = Array.isArray(raw?.segments) ? raw.segments : [];
  const speakers = new Set(
    segments
      .filter(
        (segment) =>
          typeof segment?.text === 'string' &&
          segment.text.trim() &&
          Number.isFinite(segment.end)
      )
      .map((segment) => segment.speaker)
  );
  const partial =
    seconds <= 0 ||
    (callDuration !== null &&
      seconds < callDuration - Math.max(5, callDuration * 0.15)) ||
    text.length < 32 ||
    speakers.size < 2 ||
    confidence < 0.5;
  return { state: partial ? 'partial' : 'available', text } as const;
}

async function downloadText(
  accountId: string,
  line: string,
  id: string,
  digest: string
): Promise<string> {
  const { accessToken } = await resolveCallCredentials({
    accountId,
    phoneNumberId: line,
  });
  const signal = AbortSignal.timeout(12_000);
  const media = await getMediaUrl({ mediaId: id, accessToken, signal });
  const url = new URL(media.url);
  if (
    media.mimeType !== 'application/json' ||
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    !['lookaside.fbsbx.com', 'lookaside.facebook.com'].includes(url.hostname)
  ) {
    throw new Error('Unexpected transcript media origin or type');
  }
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal,
    redirect: 'error',
  });
  if (
    !response.ok ||
    !response.body ||
    Number(response.headers.get('content-length')) > MAX_DOCUMENT_BYTES
  ) {
    throw new Error('Transcript download unavailable');
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_DOCUMENT_BYTES) {
      await reader.cancel();
      throw new Error('Transcript exceeded the accepted size');
    }
    chunks.push(value);
  }
  const bytes = Buffer.concat(chunks);
  if (createHash('sha256').update(bytes).digest('base64') !== digest)
    throw new Error('Transcript integrity check failed');
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

export async function processCallTranscripts(now = new Date()) {
  const db = supabaseAdmin();
  const iso = now.toISOString();
  const { data: jobs, error } = await db
    .from('call_transcripts')
    .select(
      'account_id, call_session_id, state, summary_state, media_id, media_digest, received_at, attempts, next_attempt_at, call_sessions!inner(ended_at)'
    )
    // Calls still in progress must not take the place of the ones that ended.
    .not('call_sessions.ended_at', 'is', null)
    .or('state.eq.processing,summary_state.eq.pending')
    .lte('next_attempt_at', iso)
    .order('next_attempt_at')
    .limit(25);
  if (error) throw error;

  await Promise.all(
    jobs.map(async (job) => {
      const key = {
        account_id: job.account_id,
        call_session_id: job.call_session_id,
      };
      const { data: session } = await db
        .from('call_sessions')
        .select(
          'phone_number_id, conversation_id, contact_id, duration_seconds, ended_at'
        )
        .eq('account_id', job.account_id)
        .eq('id', job.call_session_id)
        .maybeSingle();
      if (!session?.ended_at) return;
      const summaryOnly = job.state !== 'processing';
      const lease = new Date(+now + 120_000).toISOString();
      const { data: claimed, error: claimError } = await db
        .from('call_transcripts')
        .update({
          next_attempt_at: lease,
          attempts: job.attempts + 1,
        })
        .match(key)
        .eq('next_attempt_at', job.next_attempt_at)
        .eq('state', job.state)
        .eq('summary_state', job.summary_state)
        .select('call_session_id')
        .maybeSingle();
      if (claimError) throw claimError;
      if (!claimed) return;

      async function save(values: Record<string, unknown>) {
        const { error: updateError } = await db
          .from('call_transcripts')
          .update(values)
          .match(key)
          .eq('next_attempt_at', lease)
          .eq('state', job.state)
          .eq('summary_state', job.summary_state);
        if (updateError) throw updateError;
      }

      if (summaryOnly) return save({ summary_state: 'idle' });
      const deadline =
        Date.parse(job.received_at ?? session.ended_at) + WINDOW_MS;
      const alert = (code: string) =>
        log.warn('calls.transcript', { accountId: job.account_id, code });
      if (+now >= deadline) {
        alert('expired');
        return save({
          state: 'unavailable',
          media_id: null,
          media_digest: null,
        });
      }
      if (!job.media_id) {
        // El webhook adelanta el siguiente intento al momento de llegada.
        if (job.attempts === 4) alert('waiting');
        return;
      }
      let original: string;
      let transcript: ReturnType<typeof evaluateMetaTranscript>;
      try {
        original = await downloadText(
          job.account_id,
          session.phone_number_id,
          job.media_id,
          job.media_digest
        );
        const document = JSON.parse(original);
        if (!document?.transcript || typeof document.transcript !== 'object')
          throw new Error('Invalid transcript');
        transcript = evaluateMetaTranscript(document, session.duration_seconds);
      } catch {
        if (job.attempts === 0 || job.attempts === 4) alert('retry');
        return save({
          next_attempt_at: new Date(
            Math.min(deadline, +now + Math.min(60, 2 ** job.attempts) * 60_000)
          ).toISOString(),
        });
      }
      if (transcript.state !== 'available') alert(transcript.state);
      await save({
        state: transcript.state,
        transcript_text: transcript.text,
        original_json: original,
        summary_state: 'idle',
        media_id: null,
        media_digest: null,
        attempts: 0,
      });
    })
  );
}
