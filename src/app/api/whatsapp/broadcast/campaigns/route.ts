import { after, NextResponse } from 'next/server';

import {
  fetchCustomValueIndex,
  fetchVariableContacts,
  resolveAudience,
  type AudienceConfig,
} from '@/components/broadcasts/audience';
import { resolveVariables, type VariableMapping } from '@/components/broadcasts/variables';
import { withRoute } from '@/lib/auth/guard';
import { log } from '@/lib/observability/log';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { BroadcastError, driveCampaign, launchCampaign } from '@/lib/whatsapp/broadcast-core';
import { launchOnce } from '@/lib/whatsapp/campaign-request';
import { SendMessageError } from '@/lib/whatsapp/send-message-error';
import { readIdempotencyKey } from '@/lib/whatsapp/send-message-request';

interface CampaignBody {
  name: string;
  template_name: string;
  template_language: string;
  audience: AudienceConfig;
  variables: Record<string, VariableMapping>;
  header_media_url: string | null;
  /** How many people the user confirmed. */
  confirmed_recipients: number | null;
  /** Draft this campaign comes from. It disappears once launched. */
  draft_id: string | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
const isIdList = (value: unknown) =>
  value == null || (Array.isArray(value) && value.every((id) => typeof id === 'string'));

function readBody(body: unknown): CampaignBody | null {
  if (!isRecord(body) || !isRecord(body.audience)) return null;
  const { audience } = body;
  const variables = isRecord(body.variables) ? body.variables : {};
  const valid =
    text(body.name) !== '' &&
    text(body.template_name) !== '' &&
    ['all', 'tags', 'custom_field'].includes(String(audience.type)) &&
    isIdList(audience.tagIds) &&
    isIdList(audience.excludeTagIds) &&
    Object.values(variables).every(
      (v) =>
        isRecord(v) &&
        ['static', 'field', 'custom_field'].includes(String(v.type)) &&
        typeof v.value === 'string',
    );
  if (!valid) return null;
  return {
    name: text(body.name),
    template_name: text(body.template_name),
    template_language: text(body.template_language) || 'en_US',
    audience: audience as unknown as AudienceConfig,
    variables: variables as Record<string, VariableMapping>,
    header_media_url: text(body.header_media_url) || null,
    confirmed_recipients:
      typeof body.confirmed_recipients === 'number' ? body.confirmed_recipients : null,
    draft_id: text(body.draft_id) || null,
  };
}

const refuse = (status: number, code: string, error: string) =>
  NextResponse.json({ error, code }, { status });

// Launching a campaign reaches every contact in the audience at once, so
// `admin`. The server sends it: the browser can be closed after this answer.
//
// `Idempotency-Key` identifies one press of "send" and its repeats. A repeat
// answers with the campaign it already launched, even if the form changed since
// (`repeated` says so): what must never happen is a second one.
export const POST = withRoute({ minRole: 'admin' }, async (ctx, request) => {
  const { supabase, userId, accountId } = ctx;
  const body = readBody(await request.json().catch(() => null));
  if (!body) return refuse(400, 'bad_request', 'Invalid campaign');

  try {
    const key = readIdempotencyKey(request);
    const { answer, repeated } = await launchOnce(accountId, { scope: 'panel.broadcast', key }, async (claim) => {
      // With the session of whoever launches it, as the estimate on screen.
      const contactIds = await resolveAudience(supabase, body.audience);
      if (contactIds.length === 0) throw new BroadcastError('empty_audience', 'No contacts in this audience', 400);
      if (body.confirmed_recipients !== null && body.confirmed_recipients !== contactIds.length) {
        throw new BroadcastError('audience_changed', 'The audience changed after it was confirmed', 409);
      }

      // Read before anything is created: if the values cannot be read, the
      // campaign must not go out with blanks.
      const mappings = Object.values(body.variables);
      const customValues = await fetchCustomValueIndex(
        supabase,
        mappings.filter((v) => v.type === 'custom_field' && v.value).map((v) => v.value),
      );
      const contacts = mappings.some((v) => v.type === 'field')
        ? await fetchVariableContacts(supabase)
        : null;

      const broadcastId = await launchCampaign(accountId, {
        ...claim,
        userId,
        name: body.name,
        templateName: body.template_name,
        templateLanguage: body.template_language,
        templateVariables: body.variables,
        audienceFilter: body.audience,
        headerMediaUrl: body.header_media_url,
        recipients: contactIds.map((contactId) => ({
          contactId,
          body: resolveVariables(
            body.variables,
            contacts?.get(contactId) ?? { phone: '' },
            customValues.get(contactId),
          ),
        })),
      });
      return { broadcastId, accepted: contactIds.length, rejected: 0 };
    });
    if (body.draft_id) {
      const { error } = await supabaseAdmin()
        .from('broadcasts')
        .delete()
        .eq('id', body.draft_id)
        .eq('account_id', accountId)
        .eq('status', 'draft');
      if (error) log.warn('campaign.draft_not_removed', { accountId, code: error.code });
    }
    if (!repeated) after(() => driveCampaign(accountId, answer.broadcast_id));
    return NextResponse.json(
      { broadcast_id: answer.broadcast_id, total_recipients: answer.total_recipients, repeated },
      { status: 202 },
    );
  } catch (error) {
    if (error instanceof BroadcastError || error instanceof SendMessageError) return refuse(error.status, error.code, error.message);
    log.error('campaign.not_created', { accountId, error });
    return refuse(500, 'internal', 'Failed to create the campaign');
  }
});
