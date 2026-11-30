// AG LABS: inbound webhook for Evolution API instances.
//
// Evolution posts here with the per-instance secret in a header. After
// checking it, we convert each event into Meta's webhook shape, sign it
// with META_APP_SECRET and hand it to the upstream Meta webhook handler,
// so every inbound path (contacts, inbox, media, automations, flows, AI)
// is the exact same code for both providers.
// See docs/aglabs/adr/0001-evolution-api-como-provedor.md.
import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { POST as metaWebhookPost } from '@/app/api/whatsapp/webhook/route';
import { decrypt } from '@/lib/whatsapp/encryption';
import { readCappedBody } from '@/lib/whatsapp/webhook-body';
import { parseAppSecrets } from '@/lib/whatsapp/webhook-signature';
import { EVOLUTION_WEBHOOK_SECRET_HEADER } from '@/lib/whatsapp/evolution/client';
import { applyEvolutionConnectionState } from '@/lib/whatsapp/evolution/connection';
import {
  evolutionPhoneNumberId,
  isValidEvolutionInstanceName,
} from '@/lib/whatsapp/evolution/provider';
import {
  evolutionConnectionUpdate,
  evolutionEventName,
  evolutionUpdateToMeta,
  evolutionUpsertToMeta,
  type EvolutionWebhookPayload,
  type MetaWebhookBody,
} from '@/lib/whatsapp/evolution/webhook';

export const maxDuration = 60;

let _admin: SupabaseClient | null = null;
function supabaseAdmin(): SupabaseClient {
  if (!_admin) {
    _admin = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    );
  }
  return _admin;
}

const unauthorized = () =>
  NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

function secretsMatch(given: string | null, expected: string): boolean {
  if (!given) return false;
  const a = crypto.createHash('sha256').update(given).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

/** Re-sign a converted body and run it through the Meta webhook handler. */
async function forwardToMetaHandler(
  body: MetaWebhookBody,
  appSecret: string
): Promise<number> {
  const raw = JSON.stringify(body);
  const signature =
    'sha256=' +
    crypto.createHmac('sha256', appSecret).update(raw).digest('hex');
  const res = await metaWebhookPost(
    new Request('http://internal/api/whatsapp/webhook', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-hub-signature-256': signature,
      },
      body: raw,
    })
  );
  return res.status;
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ instance: string }> }
) {
  const { instance } = await params;
  if (!isValidEvolutionInstanceName(instance)) return unauthorized();

  const rawBody = await readCappedBody(request);
  if (rawBody === null) {
    return NextResponse.json({ error: 'Payload too large' }, { status: 413 });
  }

  const { data: config, error } = await supabaseAdmin()
    .from('whatsapp_config')
    .select('account_id, evolution_webhook_secret')
    .eq('provider', 'evolution')
    .eq('evolution_instance', instance)
    .maybeSingle();
  if (error) {
    console.error('[evolution-webhook] config lookup failed:', error.message);
    return NextResponse.json({ error: 'Unavailable' }, { status: 503 });
  }
  // Same answer for an unknown instance and a wrong secret.
  if (!config?.evolution_webhook_secret) return unauthorized();

  let expected: string;
  try {
    expected = decrypt(config.evolution_webhook_secret);
  } catch {
    console.error('[evolution-webhook] could not decrypt secret for', instance);
    return unauthorized();
  }
  if (
    !secretsMatch(
      request.headers.get(EVOLUTION_WEBHOOK_SECRET_HEADER),
      expected
    )
  ) {
    console.warn('[evolution-webhook] rejected request for', instance);
    return unauthorized();
  }

  let payload: EvolutionWebhookPayload;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  if (typeof payload.instance === 'string' && payload.instance !== instance) {
    return unauthorized();
  }

  const event = evolutionEventName(payload.event);
  const phoneNumberId = evolutionPhoneNumberId(instance);
  let bodies: MetaWebhookBody[] = [];

  switch (event) {
    case 'messages.upsert':
      bodies = evolutionUpsertToMeta(payload.data, instance, phoneNumberId);
      break;
    case 'messages.update': {
      const body = evolutionUpdateToMeta(payload.data, phoneNumberId);
      if (body) bodies = [body];
      break;
    }
    case 'connection.update': {
      const update = evolutionConnectionUpdate(payload.data);
      if (update) {
        console.info(`[evolution-webhook] ${instance} is ${update.state}`);
        await applyEvolutionConnectionState(
          supabaseAdmin(),
          instance,
          update.state
        );
        return NextResponse.json({ status: 'received' }, { status: 200 });
      }
      break;
    }
    default:
      break;
  }

  if (!bodies.length) {
    return NextResponse.json({ status: 'ignored' }, { status: 200 });
  }

  const appSecret = parseAppSecrets(process.env.META_APP_SECRET)[0];
  if (!appSecret) {
    console.error(
      '[evolution-webhook] META_APP_SECRET is not set. Evolution-only ' +
        'deployments still need it (any random value): inbound events are ' +
        'signed with it and processed by the Meta webhook handler.'
    );
    return NextResponse.json({ error: 'Not configured' }, { status: 503 });
  }

  for (const body of bodies) {
    const status = await forwardToMetaHandler(body, appSecret);
    if (status >= 400) {
      console.error('[evolution-webhook] handler rejected event:', status);
      return NextResponse.json({ error: 'Processing failed' }, { status: 500 });
    }
  }
  return NextResponse.json({ status: 'received' }, { status: 200 });
}
