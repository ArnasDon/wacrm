import { NextResponse, after } from 'next/server'
import { decrypt, encrypt, isLegacyFormat, secretsMatch } from '@/lib/whatsapp/encryption'
import { verifyMetaWebhookSignature } from '@/lib/whatsapp/webhook-signature'
import type { WhatsAppWebhookEntry } from '@/lib/whatsapp/webhook-processing'
import { receiveDelivery } from '@/lib/whatsapp/webhook-processing-intake'
import { describeError } from '@/lib/whatsapp/webhook-processing-log'
import { log } from '@/lib/observability/log'
import { supabaseAdmin } from '@/lib/supabase/admin'

/**
 * Deployment-wide WhatsApp webhook — the original, single-Meta-app
 * route. Every account whose `whatsapp_config` row has no
 * `meta_app_secret_encrypted` of its own is verified against the
 * shared `META_APP_SECRET` env var here.
 *
 * An account that configures its own Meta app (Settings → WhatsApp →
 * "Aplicación de Meta") gets its own dedicated URL instead — see
 * `/api/whatsapp/webhook/[token]/route.ts`. This route is unaffected
 * by that feature: it keeps working exactly as before for every
 * number connected through the shared app, so nothing already in
 * production has to move.
 */

// The `after()` callback in POST runs within this route's max duration.
// Inbound processing can fan out to per-media Meta verification calls, so
// give it headroom beyond the platform default (Vercel clamps this to the
// plan's ceiling). Tune as needed.
export const maxDuration = 60

// GET - Webhook verification
export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const mode = searchParams.get('hub.mode')
    const challenge = searchParams.get('hub.challenge')
    const verifyToken = searchParams.get('hub.verify_token')

    if (mode !== 'subscribe' || !challenge || !verifyToken) {
      return NextResponse.json(
        { error: 'Missing verification parameters' },
        { status: 400 }
      )
    }

    // Fetch all whatsapp configs to check verify tokens
    const { data: configs, error: configError } = await supabaseAdmin()
      .from('whatsapp_config')
      .select('id, verify_token')

    if (configError || !configs) {
      console.error('Error fetching configs for verification:', describeError(configError))
      return NextResponse.json(
        { error: 'Verification failed' },
        { status: 403 }
      )
    }

    // Check if any config's verify_token matches. Also collect the
    // matching row so we can opportunistically upgrade its token to
    // GCM if it was still in the legacy CBC format.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let matchedConfig: any = null
    for (const config of configs) {
      if (!config.verify_token) continue
      try {
        if (secretsMatch(decrypt(config.verify_token), verifyToken)) {
          matchedConfig = config
          break
        }
      } catch {
        // Malformed / wrong-key token row — skip it and keep checking.
      }
    }

    if (matchedConfig) {
      // Fire-and-forget GCM upgrade. Safe to run on every subscribe
      // since it's a no-op once the column is already GCM.
      if (isLegacyFormat(matchedConfig.verify_token)) {
        void supabaseAdmin()
          .from('whatsapp_config')
          .update({ verify_token: encrypt(verifyToken) })
          .eq('id', matchedConfig.id)
          .then(({ error }: { error: unknown }) => {
            if (error) {
              console.warn(
                '[webhook] verify_token GCM upgrade failed:',
                describeError(error),
              )
            }
          })
      }
      // Return challenge as plain text
      return new Response(challenge, {
        status: 200,
        headers: { 'Content-Type': 'text/plain' },
      })
    }

    return NextResponse.json(
      { error: 'Verification token mismatch' },
      { status: 403 }
    )
  } catch (error) {
    console.error('Error in webhook GET verification:', describeError(error))
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}

// POST - Receive messages
export async function POST(request: Request) {
  // Read raw body first so we can HMAC-verify the exact bytes Meta
  // signed. request.json() would re-encode and break the signature.
  const rawBody = await request.text()
  const signature = request.headers.get('x-hub-signature-256')

  if (!verifyMetaWebhookSignature(rawBody, signature)) {
    // 401 (not 200) — we want Meta's delivery dashboard to show failures
    // loudly if a misconfiguration causes signatures to stop matching,
    // rather than silently eating events.
    console.warn('[webhook] rejected request with invalid signature')
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
  }

  let body: { entry?: WhatsAppWebhookEntry[] }
  try {
    body = JSON.parse(rawBody)
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  // Written down first. If that fails nothing has been saved, and anything
  // but a 200 makes Meta send it again.
  const { accepted, work } = await receiveDelivery(body)
  if (!accepted) {
    return NextResponse.json({ error: 'Temporarily unavailable' }, { status: 503 })
  }

  // Process AFTER the response so we ack Meta within their ~20s timeout
  // (a slow ack triggers Meta retries), while still guaranteeing the work
  // runs to completion.
  //
  // This MUST use `after()` rather than a detached promise: on serverless
  // platforms the function can be frozen or terminated the moment the
  // response is sent, and on our own server an orderly shutdown only waits
  // for `after()` (see issue #301). It hands the callback to the runtime,
  // which keeps the function alive until it resolves (within the route's
  // maxDuration).
  after(async () => {
    try {
      await work()
    } catch (error) {
      log.error('webhook.failed', { error })
    }
  })

  return NextResponse.json({ status: 'received' }, { status: 200 })
}
