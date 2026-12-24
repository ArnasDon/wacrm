import { listMessageTemplatesByName } from '@/lib/db/repositories/whatsapp.repo';
import {
  pickTemplateCandidate,
  type ResolvedTemplate,
} from '@/lib/whatsapp/template-body-pure';

export {
  renderTemplateBody,
  templateBodyParams,
  templateContentText,
  templateHeaderMediaUrl,
  type ResolvedTemplate,
} from '@/lib/whatsapp/template-body-pure';

export async function resolveAccountTemplateRow(
  accountId: string,
  templateName: string,
  requestedLanguage?: string | null,
): Promise<ResolvedTemplate> {
  const rows = await listMessageTemplatesByName(accountId, templateName);
  return pickTemplateCandidate(rows, requestedLanguage);
}
