// ============================================================
// Shared helpers for tool handlers.
//
// Every tool returns MCP `content`. On success we hand back the JSON
// payload as pretty text (models read it fine and it keeps the tool
// layer dumb). On a WacrmApiError we return an `isError` result with
// the stable error code, so the model can reason about *why* it
// failed (missing scope, rate limit, not found) instead of seeing a
// stack trace.
// ============================================================

import { z } from 'zod';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { WacrmApiError } from '../client.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A wacrm record id (a UUID, any case — the same check the API makes).
 *
 * Validated here, not left to the API: an id becomes a path segment.
 * An empty id builds `/contacts/`, which Next.js redirects (308) to the
 * `/contacts` list route, so get_contact returned a page of the
 * account's contacts as if it were the one asked for (same for
 * conversations). `.` and `..` collapse the same way when the URL is
 * parsed; other tools landed on the wrong route and got a 404 or 405.
 * As a list filter, an empty id is dropped from the query and the list
 * comes back unfiltered.
 */
export function idSchema(what: string) {
  return z.string().regex(UUID_RE, `${what} must be a UUID`);
}

export function jsonResult(payload: unknown): CallToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
  };
}

export function errorResult(message: string): CallToolResult {
  return {
    content: [{ type: 'text', text: message }],
    isError: true,
  };
}

/**
 * Wrap a tool handler so any WacrmApiError becomes a clean, model-
 * readable error result and unexpected throws don't crash the server.
 */
export function handle<A>(
  fn: (args: A) => Promise<CallToolResult>,
): (args: A) => Promise<CallToolResult> {
  return async (args: A) => {
    try {
      return await fn(args);
    } catch (err) {
      if (err instanceof WacrmApiError) {
        return errorResult(`wacrm API error [${err.code}]: ${err.message}`);
      }
      return errorResult(`Unexpected error: ${(err as Error).message}`);
    }
  };
}
