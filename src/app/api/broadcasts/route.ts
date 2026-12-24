import { NextResponse } from 'next/server';
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account';
import {
  createBroadcastWithRecipients,
  listBroadcasts,
  listBroadcastRecipientsWithContacts,
} from '@/lib/db/repositories/broadcast.repo';
import {
  listContactsByAudienceFilter,
  resolveOrCreateCsvContacts,
  type ContactDto,
} from '@/lib/db/repositories/contact.repo';
import { contactVariableValue } from '@/lib/broadcast-variables';
import { findPhoneCountry, phoneMatchesCountry } from '@/lib/contacts/phone-country';
import type { AudienceConfig } from '@/lib/broadcast-audience';

type VariableMapping =
  | { type: 'static'; value: string }
  | { type: 'field'; value: string }
  | { type: 'custom_field'; value: string };

function resolveTemplateParams(
  variables: Record<string, VariableMapping>,
  contact: ContactDto,
): string[] {
  const keys = Object.keys(variables).sort((a, b) => {
    const an = Number(a);
    const bn = Number(b);
    if (Number.isFinite(an) && Number.isFinite(bn)) return an - bn;
    return a.localeCompare(b);
  });

  return keys.map((key) => {
    const v = variables[key];
    if (!v) return '';
    if (v.type === 'static') return v.value;
    if (v.type === 'field') return contactVariableValue(contact as never, v.value) ?? '';
    return contact.custom_values?.[v.value] ?? '';
  });
}

async function resolveAudience(
  accountId: string,
  userId: string,
  audience: AudienceConfig,
): Promise<ContactDto[]> {
  if (audience.countryCode && !findPhoneCountry(audience.countryCode)) {
    return [];
  }

  const excludedSet = new Set(audience.excludeTagIds ?? []);
  const keep = (c: ContactDto) => !c.tag_ids.some((id) => excludedSet.has(id));

  if (audience.type === 'csv') {
    const rawRows = audience.csvContacts ?? [];
    const filteredRows = audience.countryCode
      ? rawRows.filter((row) => phoneMatchesCountry(row.phone, audience.countryCode!))
      : rawRows;
    if (filteredRows.length === 0) return [];
    const resolved = await resolveOrCreateCsvContacts(accountId, userId, filteredRows);
    return resolved.filter(keep);
  }

  if (audience.type === 'tags' && (!audience.tagIds || audience.tagIds.length === 0)) {
    return [];
  }
  if (audience.type === 'custom_field' && !audience.customField?.fieldId) {
    return [];
  }

  const prefix = audience.countryCode ?? undefined;
  return listContactsByAudienceFilter(accountId, {
    tagIdsAny: audience.type === 'tags' ? audience.tagIds : undefined,
    excludeTagIds: audience.excludeTagIds,
    customField: audience.type === 'custom_field' ? audience.customField : undefined,
    phoneCountryPrefix: prefix,
  });
}

export async function GET() {
  try {
    const ctx = await getCurrentAccount();
    const broadcasts = await listBroadcasts(ctx.accountId);
    return NextResponse.json({ broadcasts });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireRole('agent');
    const body = (await request.json().catch(() => null)) as {
      name?: unknown;
      template_name?: unknown;
      template_language?: unknown;
      template_variables?: unknown;
      audience?: unknown;
      status?: unknown;
    } | null;

    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    const templateName = typeof body?.template_name === 'string' ? body.template_name.trim() : '';
    const templateLanguage =
      typeof body?.template_language === 'string' && body.template_language.trim()
        ? body.template_language.trim()
        : 'en_US';
    const variables =
      body?.template_variables && typeof body.template_variables === 'object'
        ? (body.template_variables as Record<string, VariableMapping>)
        : {};
    const audience =
      body?.audience && typeof body.audience === 'object'
        ? (body.audience as AudienceConfig)
        : ({ type: 'all' } as AudienceConfig);
    const status = body?.status === 'sending' ? 'sending' : 'draft';

    if (!name || !templateName) {
      return NextResponse.json(
        { error: 'name and template_name are required' },
        { status: 400 },
      );
    }

    const audienceFilter = {
      type: audience.type,
      tagIds: audience.tagIds,
      customField: status === 'sending' ? audience.customField : undefined,
      excludeTagIds: status === 'sending' ? audience.excludeTagIds : undefined,
      countryCode: audience.countryCode,
    };

    if (status === 'draft') {
      const { broadcast } = await createBroadcastWithRecipients(ctx.accountId, ctx.userId, {
        name,
        templateName,
        templateLanguage,
        templateVariables: variables,
        audienceFilter,
        status: 'draft',
        recipients: [],
      });
      return NextResponse.json({ broadcast, recipients: [] }, { status: 201 });
    }

    const contacts = await resolveAudience(ctx.accountId, ctx.userId, audience);
    if (contacts.length === 0) {
      return NextResponse.json(
        { error: 'No contacts match the selected audience' },
        { status: 400 },
      );
    }

    const { broadcast } = await createBroadcastWithRecipients(ctx.accountId, ctx.userId, {
      name,
      templateName,
      templateLanguage,
      templateVariables: variables,
      audienceFilter,
      status: 'sending',
      recipients: contacts.map((contact) => ({
        contactId: contact.id,
        templateParams: resolveTemplateParams(variables, contact),
      })),
    });

    const recipients = await listBroadcastRecipientsWithContacts(ctx.accountId, broadcast.id);
    return NextResponse.json({ broadcast, recipients }, { status: 201 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
