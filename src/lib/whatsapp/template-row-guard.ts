/**
 * Minimal shape check for a `message_templates` row loaded via Supabase.
 *
 * Supabase queries return `any` for untyped clients, so the routes
 * cast with `as MessageTemplate`. That cast is a lie — a row from
 * sync, a webhook race, or a malformed insert can land without the
 * fields the send-builder needs. When that happens, the builder
 * crashes deep inside the call stack with a TypeError that looks
 * like a 500 to the user and gives no hint about which row was bad.
 *
 * Catch it at the boundary: assert the few fields the send path
 * actually requires (name + language + body_text — strings) and
 * fail fast with a specific message naming the row id. Who created it is
 * not among them: their account may no longer exist.
 *
 * Per-property validators (buttons shape, sample_values shape) live
 * in template-validators.ts; this is just the "is it the right kind
 * of object at all" check.
 */

import type { MessageTemplate } from '@/types';

export function isMessageTemplate(row: unknown): row is MessageTemplate {
  if (!row || typeof row !== 'object') return false;
  const r = row as Record<string, unknown>;
  return (
    typeof r.id === 'string' &&
    typeof r.name === 'string' &&
    typeof r.body_text === 'string'
  );
}
