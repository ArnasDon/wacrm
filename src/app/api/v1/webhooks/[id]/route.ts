import { requireApiKey } from '@/lib/auth/api-context';
import { ok, fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import { isUuid } from '@/lib/api/v1/pagination';
import {
  deleteWebhookEndpoint,
  getWebhookEndpointById,
  updateWebhookEndpoint,
} from '@/lib/db/repositories/platform.repo';
import { normalizeEvents } from '@/lib/webhooks/events';
import {
  serializeWebhookEndpoint,
  checkWebhookUrl,
} from '@/lib/webhooks/endpoints';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireApiKey(request, 'webhooks:manage');
    const { id } = await params;
    if (!isUuid(id)) return fail('not_found', 'Webhook not found', 404);

    const row = await getWebhookEndpointById(ctx.accountId, id);
    if (!row) return fail('not_found', 'Webhook not found', 404);
    return ok(serializeWebhookEndpoint(row as unknown as Record<string, unknown>));
  } catch (err) {
    return toApiErrorResponse(err);
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireApiKey(request, 'webhooks:manage');
    const { id } = await params;
    if (!isUuid(id)) return fail('not_found', 'Webhook not found', 404);

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') {
      return fail('bad_request', 'Request body must be a JSON object', 400);
    }

    const patch: { url?: string; events?: string[]; isActive?: boolean } = {};

    if ('url' in body) {
      const urlCheck = checkWebhookUrl(body.url);
      if (!urlCheck.ok) return fail('bad_request', urlCheck.message, 400);
      patch.url = urlCheck.url;
    }

    if ('events' in body) {
      const events = normalizeEvents(body.events);
      if (!events) {
        return fail(
          'bad_request',
          "'events' must be a non-empty array of known event names",
          400,
        );
      }
      patch.events = events;
    }

    if ('is_active' in body) {
      if (typeof body.is_active !== 'boolean') {
        return fail('bad_request', "'is_active' must be a boolean", 400);
      }
      patch.isActive = body.is_active;
    }

    if (Object.keys(patch).length === 0) {
      return fail('bad_request', 'No updatable fields provided', 400);
    }

    const updated = await updateWebhookEndpoint(ctx.accountId, id, patch);
    if (!updated) return fail('not_found', 'Webhook not found', 404);
    return ok(serializeWebhookEndpoint(updated as unknown as Record<string, unknown>));
  } catch (err) {
    return toApiErrorResponse(err);
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireApiKey(request, 'webhooks:manage');
    const { id } = await params;
    if (!isUuid(id)) return fail('not_found', 'Webhook not found', 404);

    const deleted = await deleteWebhookEndpoint(ctx.accountId, id);
    if (!deleted) return fail('not_found', 'Webhook not found', 404);
    return ok({ id, deleted: true });
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
