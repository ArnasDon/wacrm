import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import { currentLogContext } from '@/lib/observability/log'

// ------------------------------------------------------------
// Service-role Supabase client — one lazy instance for the whole
// server process.
//
// Used by every path that runs without an `auth.uid()`: the inbound
// WhatsApp webhook, the Flows and Automations engines, the AI
// auto-reply bot, the ads sync, the call control routes and the cron
// endpoints. Also used for the few account-level writes migration 047
// deliberately revoked from the `authenticated` role (brand_name,
// logo_url on `accounts`).
//
// IMPORTANT: this client bypasses row-level security. Every query made
// through it has to scope itself by `account_id` explicitly — there is
// no policy behind it to catch a missing filter. The contact lookups
// in src/lib/flows/meta-send.ts spell out what goes wrong without it.
//
// This replaced six byte-identical copies of the same factory, one per
// subsystem. They had already stopped respecting the boundary that
// justified the split — lib/whatsapp, lib/api-keys and lib/auth were
// all importing the Flows copy — so the duplication was costing six
// files and buying nothing.
// ------------------------------------------------------------
let adminClient: SupabaseClient | null = null

const LIMIT_SECONDS = 30

/**
 * Author of the change, for `audit_log` (migration 081). The service role has
 * no `auth.uid()`, so the server declares who it already authorised.
 */
const ACTOR_HEADER = 'x-wacrm-actor'

/** A request without an answer ends in an error instead of holding its caller. */
function fetchWithLimit(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const limit = new AbortController()
  setTimeout(() => {
    // `AbortError` by name: supabase-js repeats any other failed read.
    limit.abort(
      new DOMException(`Supabase did not answer within ${LIMIT_SECONDS} seconds`, 'AbortError')
    )
  }, LIMIT_SECONDS * 1000).unref()
  const signal = init.signal ? AbortSignal.any([init.signal, limit.signal]) : limit.signal
  // Inside `withRoute` the author comes from the request being served.
  const userId = currentLogContext()?.userId
  const headers = new Headers(init.headers)
  if (userId && !headers.has(ACTOR_HEADER)) headers.set(ACTOR_HEADER, userId)
  return fetch(input, { ...init, headers, signal })
}

const newClient = (headers?: Record<string, string>) =>
  createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    global: { fetch: fetchWithLimit, headers },
  })

/**
 * `actorUserId`: the person on whose behalf an audited change is written, for
 * routes that do not use `withRoute`.
 */
export function supabaseAdmin(actorUserId?: string): SupabaseClient {
  if (actorUserId) return newClient({ [ACTOR_HEADER]: actorUserId })
  adminClient ??= newClient()
  return adminClient
}

/**
 * The same client with the generated schema types (`src/types/database.ts`).
 * It is not what `supabaseAdmin()` returns yet: typing that one makes some 20
 * callers fail to compile until their nullable columns are handled. A caller
 * moves over when it is touched; the instance, the limits and the audited
 * author are the same.
 */
export function supabaseAdminTyped(actorUserId?: string): SupabaseClient<Database> {
  return supabaseAdmin(actorUserId) as unknown as SupabaseClient<Database>
}
