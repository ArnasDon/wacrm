import { NextResponse } from 'next/server';
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
import { countContactsByAudienceFilter } from '@/lib/db/repositories/contact.repo';
import { findPhoneCountry, phoneMatchesCountry } from '@/lib/contacts/phone-country';
import type { AudienceConfig } from '@/lib/broadcast-audience';

export async function POST(request: Request) {
  try {
    const ctx = await getCurrentAccount();
    const audience = (await request.json().catch(() => null)) as AudienceConfig | null;
    if (!audience || typeof audience !== 'object') {
      return NextResponse.json({ count: null });
    }

    if (audience.countryCode && !findPhoneCountry(audience.countryCode)) {
      return NextResponse.json({ count: 0 });
    }

    if (audience.type === 'csv') {
      const rows = audience.csvContacts ?? [];
      if (rows.length === 0) return NextResponse.json({ count: null });
      const count = audience.countryCode
        ? rows.filter((row) => phoneMatchesCountry(row.phone, audience.countryCode!)).length
        : rows.length;
      return NextResponse.json({ count });
    }

    if (audience.type === 'tags' && (!audience.tagIds || audience.tagIds.length === 0)) {
      return NextResponse.json({ count: null });
    }

    if (
      audience.type === 'custom_field' &&
      (!audience.customField?.fieldId || !audience.customField?.value)
    ) {
      return NextResponse.json({ count: null });
    }

    const count = await countContactsByAudienceFilter(ctx.accountId, {
      tagIdsAny: audience.type === 'tags' ? audience.tagIds : undefined,
      excludeTagIds: audience.excludeTagIds,
      customField: audience.type === 'custom_field' ? audience.customField : undefined,
      phoneCountryPrefix: audience.countryCode ?? undefined,
    });

    return NextResponse.json({ count });
  } catch (err) {
    return toErrorResponse(err);
  }
}
