import { listMessageTemplatesByName } from '@/lib/db/repositories/whatsapp.repo';
import { isMessageTemplate } from '@/lib/whatsapp/template-row-guard';
import { extractTemplateVariables } from '@/lib/whatsapp/template-validators';
import type { MessageTemplate } from '@/types';

export function renderTemplateBody(body: string, params: string[]): string {
  const keys = extractTemplateVariables(body);
  return body.replace(/\{\{([A-Za-z0-9_]+)\}\}/g, (match, key: string) => {
    const idx = keys.indexOf(key);
    return (idx >= 0 ? params[idx] : undefined) ?? match;
  });
}

export function templateBodyParams(
  templateParams?: string[] | null,
  templateMessageParams?: unknown,
): string[] {
  const structured =
    templateMessageParams &&
    typeof templateMessageParams === 'object' &&
    Array.isArray((templateMessageParams as { body?: unknown }).body)
      ? ((templateMessageParams as { body: unknown[] }).body.filter(
          (v): v is string => typeof v === 'string',
        ) as string[])
      : null;

  if (structured && structured.length > 0) return structured;
  return Array.isArray(templateParams) ? templateParams : [];
}

function baseLanguage(language: string): string {
  return language.toLowerCase().split(/[_-]/)[0];
}

export interface ResolvedTemplate {
  row: MessageTemplate | null;
  malformed: boolean;
  language: string;
}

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
        (r) => r.language && baseLanguage(r.language) === wantedBase,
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

export function templateContentText(
  row: MessageTemplate | null,
  params: string[],
  callerText?: string | null,
): string | null {
  if (callerText) return callerText;
  if (!row?.body_text) return null;
  return renderTemplateBody(row.body_text, params);
}

export function templateHeaderMediaUrl(
  row: MessageTemplate | null,
  templateMessageParams?: unknown,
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
