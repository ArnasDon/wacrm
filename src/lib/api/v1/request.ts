// ============================================================
// Public API (v1) input readers.
//
// What the caller sends is checked here, before it reaches a query, so
// input Postgres cannot read is a 400 and not a server error.
// ============================================================

import { ApiError, badRequest } from '@/lib/api/v1/respond';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}

/**
 * Check the `{id}` of a path. A malformed id names nothing, so it is the
 * same 404 as an unknown one. `resource` starts the message ("Contact").
 */
export function assertResourceId(id: string, resource: string): void {
  if (!isUuid(id)) {
    throw new ApiError('not_found', `${resource} not found`, 404);
  }
}

/** Read an optional uuid filter; blank counts as absent. */
export function uuidParam(url: URL, name: string): string | null {
  const value = url.searchParams.get(name);
  if (!value) return null;
  if (!isUuid(value)) throw badRequest(`'${name}' must be a valid id`);
  return value;
}

/** Read a JSON object body. */
export async function readJsonObject(
  request: Request
): Promise<Record<string, unknown>> {
  let hasNul = false;
  const body: unknown = await request
    .text()
    .then((text) =>
      JSON.parse(text, (key, value) => {
        // Postgres text cannot hold a NUL character.
        hasNul ||= key.includes('\0');
        hasNul ||= typeof value === 'string' && value.includes('\0');
        return value;
      })
    )
    .catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw badRequest('Request body must be a JSON object');
  }
  if (hasNul) {
    throw badRequest('Request body must not contain NUL characters');
  }
  return body as Record<string, unknown>;
}
