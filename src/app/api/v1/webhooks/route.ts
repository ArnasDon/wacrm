import { requireApiKey } from '@/lib/auth/api-context';
import { ok, okList, fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import {
  createWebhookEndpoint,
  listWebhookEndpoints,
} from '@/lib/db/repositories/platform.repo';
import { encrypt } from '@/lib/whatsapp/encryption';
import { normalizeEvents } from '@/lib/webhooks/events';
import {
  serializeWebhookEndpoint,
  generateWebhookSecret,
  checkWebhookUrl,
} from '@/lib/webhooks/endpoints';

export async function GET(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'webhooks:manage');
    const rows = await listWebhookEndpoints(ctx.accountId);
    return okList(
      rows.map((r) => serializeWebhookEndpoint(r as unknown as Record<string, unknown>)),
      null,
    );
  } catch (err) {
    return toApiErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'webhooks:manage');

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') {
      return fail('bad_request', 'Request body must be a JSON object', 400);
    }

    const urlCheck = checkWebhookUrl(body.url);
    if (!urlCheck.ok) {
      return fail('bad_request', urlCheck.message, 400);
    }

    const events = normalizeEvents(body.events);
    if (!events) {
      return fail(
        'bad_request',
        "'events' must be a non-empty array of known event names",
        400,
      );
    }

    const secret = generateWebhookSecret();
    const created = await createWebhookEndpoint(
      ctx.accountId,
      ctx.createdBy ?? ctx.keyId,
      { url: urlCheck.url, secret: encrypt(secret), events },
    );

    return ok(
      { ...serializeWebhookEndpoint(created as unknown as Record<string, unknown>), secret },
      201,
    );
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
