// ============================================================
// Template body resolution — the local `message_templates` row for a
// send, and the substituted body text we persist alongside it.
//
// Every path that sends a template needs the same two things:
//
//   1. the row (for the send-builder's header/button components), and
//   2. the rendered body, so `messages.content_text` carries the text
//      the customer actually received rather than NULL (issue #483).
//
// Both used to be done ad hoc per caller — the dashboard composer
// rendered the body client-side and posted it as `content_text`, while
// the public API and the automation engine stored nothing, so their
// sends landed in the Inbox as empty bubbles.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';

import { listMessageTemplatesByName } from '@/lib/db/repositories/whatsapp.repo';
import { isMessageTemplate } from '@/lib/whatsapp/template-row-guard';
import { extractTemplateVariables } from '@/lib/whatsapp/template-validators';
import type { MessageTemplate } from '@/types';

/**
 * Substitute `{{1}}`, `{{2}}`… or named `{{customer_name}}` placeholders
 * in a template body; `params` follow `extractTemplateVariables` order.
 * A placeholder with no corresponding param is left as-is rather than
 * blanked, so a caller that under-supplies params gets a visible `{{2}}`
 * instead of a silently truncated sentence.
 */
export function renderTemplateBody(body: string, params: string[]): string {
  const keys = extractTemplateVariables(body);
  return body.replace(/\{\{([A-Za-z0-9_]+)\}\}/g, (match, key: string) => {
    const idx = keys.indexOf(key);
    return (idx >= 0 ? params[idx] : undefined) ?? match;
  });
}

/**
 * Positional body values out of either param shape a caller may send:
 * the structured `{ body: [...] }` object the composer posts, or the
 * legacy flat array. Structured wins — `sendTemplateMessage` merges
 * them the same way, so what we render matches what Meta is sent.
 */
export function templateBodyParams(
  templateParams?: string[] | null,
  templateMessageParams?: unknown
): string[] {
  const structured =
    templateMessageParams &&
    typeof templateMessageParams === 'object' &&
    Array.isArray((templateMessageParams as { body?: unknown }).body)
      ? ((templateMessageParams as { body: unknown[] }).body.filter(
          (v): v is string => typeof v === 'string'
        ) as string[])
      : null;

  if (structured && structured.length > 0) return structured;
  return Array.isArray(templateParams) ? templateParams : [];
}

/** `en_US` → `en`; used to match a request against a synced row. */
function baseLanguage(language: string): string {
  return language.toLowerCase().split(/[_-]/)[0];
}

export interface ResolvedTemplate {
  /** Best-matching local row, or null when the account has none. */
  row: MessageTemplate | null;
  /**
   * True when a row matched by name but failed the shape guard. Callers
   * surface their own error type — a malformed row would otherwise
   * crash deep inside the send-builder with an opaque TypeError.
   */
  malformed: boolean;
  /**
   * The language code to send to Meta: the caller's when they named
   * one, otherwise the matched row's, otherwise `en_US`. Callers that
   * pinned `en_US` unconditionally could not send an `en` template at
   * all — Meta rejects the pair as a missing translation.
   */
  language: string;
}

/**
 * Look up the `message_templates` row for a send, tolerant of the
 * `en` / `en_US` split.
 *
 * The old lookup was `.eq('language', requested || 'en_US')`. Templates
 * synced from Meta commonly carry the bare `en`, so a caller that
 * omitted the language matched no row: no header components, and no
 * body to persist. Matching falls back through
 * exact → same base language → a sensible default.
 */
function pickTemplateCandidate(
  rows: { language?: string }[],
  requestedLanguage?: string | null,
): ResolvedTemplate {
  const sorted = rows
    .slice()
    .sort((a, b) => (a.language ?? '').localeCompare(b.language ?? ''));
  const fallbackLanguage = requestedLanguage || 'en_US';

  if (sorted.length === 0) {
    return { row: null, malformed: false, language: fallbackLanguage };
  }

  const pick = (): { language?: string } | undefined => {
    if (requestedLanguage) {
      const wanted = requestedLanguage.toLowerCase();
      const exact = sorted.find((r) => r.language?.toLowerCase() === wanted);
      if (exact) return exact;
      const wantedBase = baseLanguage(requestedLanguage);
      return sorted.find(
        (r) => r.language && baseLanguage(r.language) === wantedBase
      );
    }
    return (
      sorted.find((r) => r.language === 'en_US') ??
      sorted.find((r) => r.language === 'en') ??
      sorted[0]
    );
  };

  const chosen = pick();
  if (!chosen) {
    return { row: null, malformed: false, language: fallbackLanguage };
  }
  if (!isMessageTemplate(chosen)) {
    return { row: null, malformed: true, language: fallbackLanguage };
  }
  return {
    row: chosen,
    malformed: false,
    language: requestedLanguage || chosen.language || 'en_US',
  };
}

export async function resolveAccountTemplateRow(
  accountId: string,
  templateName: string,
  requestedLanguage?: string | null,
): Promise<ResolvedTemplate> {
  const rows = await listMessageTemplatesByName(accountId, templateName);
  return pickTemplateCandidate(rows, requestedLanguage);
}

export async function resolveTemplateRow(
  db: SupabaseClient,
  accountId: string,
  templateName: string,
  requestedLanguage?: string | null
): Promise<ResolvedTemplate> {
  const { data } = await db
    .from('message_templates')
    .select('*')
    .eq('account_id', accountId)
    .eq('name', templateName);

  const rows = (Array.isArray(data) ? data : []) as { language?: string }[];
  return pickTemplateCandidate(rows, requestedLanguage);
}

/**
 * The text to persist as `messages.content_text` for a template send.
 *
 * `callerText` wins when supplied — the dashboard composer renders the
 * body client-side and posts it, and it knows about header/button
 * values this function doesn't. Otherwise the body is rendered from the
 * local row. Null only when the account has no local copy of the
 * template, which is the one case where we genuinely don't know what
 * the customer saw.
 */
export function templateContentText(
  row: MessageTemplate | null,
  params: string[],
  callerText?: string | null
): string | null {
  if (callerText) return callerText;
  if (!row?.body_text) return null;
  return renderTemplateBody(row.body_text, params);
}

export function templateHeaderMediaUrl(
  row: MessageTemplate | null,
  templateMessageParams?: unknown
): string | null {
  if (!row?.header_type || row.header_type === 'text') return null;
  const params =
    templateMessageParams && typeof templateMessageParams === 'object'
      ? (templateMessageParams as {
          headerMediaUrl?: unknown;
          headerMediaId?: unknown;
        })
      : {};
  if (typeof params.headerMediaUrl === 'string' && params.headerMediaUrl) {
    return params.headerMediaUrl;
  }
  if (typeof params.headerMediaId === 'string' && params.headerMediaId) {
    return null;
  }
  return row.header_media_url || null;
}
