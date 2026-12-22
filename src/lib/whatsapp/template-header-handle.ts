import { uploadResumableMedia } from '@/lib/whatsapp/meta-api'
import { MEDIA_HEADER_SPECS, isMediaHeaderKind } from '@/lib/whatsapp/media-header-types'
import type { TemplatePayload } from '@/lib/whatsapp/template-validators'
import { isDeliverableUrl } from '@/lib/webhooks/ssrf'
import { pinnedFetch, ResponseTooLargeError } from '@/lib/webhooks/pinned-fetch'
import { getT } from '@/lib/i18n/translate'
import { resolveMetaMediaLink } from '@/lib/storage/media-access'

/**
 * Meta requires an `example.header_handle` (from the Resumable Upload
 * API) to create/edit a template with a media header — IMAGE, VIDEO or
 * DOCUMENT alike. A plain public URL is not accepted at creation time
 * and fails with "Invalid parameter" (#230 for images, #562 for the
 * other two). This helper turns the template's `header_media_url`
 * (whether the user uploaded a file or pasted a link) into a handle and
 * writes it onto the payload, so both the upload path and the legacy URL
 * path actually succeed.
 *
 * No-op unless the header is a media header that has a URL but no handle
 * yet. Accepted formats and size ceilings per kind live in
 * `media-header-types.ts` and mirror Meta's Cloud API media reference.
 */

const t = getT('Validation.templates')

// One message for the SSRF-guard refusal and a genuinely unreachable
// host, across all three media kinds — see the guard comment below.
const unreachableMessage = () => t('headerUrlUnreachable')

async function readSample(
  res: Response,
  overLimitMessage: (maxBytes: number) => string,
): Promise<Uint8Array<ArrayBuffer>> {
  try {
    return new Uint8Array(await res.arrayBuffer())
  } catch (err) {
    if (err instanceof ResponseTooLargeError) throw new Error(overLimitMessage(err.maxBytes))
    throw new Error(unreachableMessage())
  }
}

export async function ensureMediaHeaderHandle(
  payload: TemplatePayload,
  accessToken: string,
  accountId: string,
): Promise<void> {
  const kind = payload.header_type
  if (!isMediaHeaderKind(kind)) return
  if (payload.header_handle) return // already have one
  if (!payload.header_media_url) return // validator already requires url-or-handle

  const spec = MEDIA_HEADER_SPECS[kind]

  const appId = process.env.META_APP_ID
  if (!appId) {
    throw new Error(t('metaAppIdRequired'))
  }

  // SSRF guard: `header_media_url` is caller-supplied (any authenticated
  // member can submit a template) and the fetch below happens server-side,
  // so refuse any destination that resolves to a private / loopback /
  // link-local / reserved address. Same guard as the two other
  // outbound-fetch call sites (see lib/webhooks/ssrf.ts) — matching the
  // unreachable-host message keeps the failure from being an oracle.
  const sampleUrl = await resolveMetaMediaLink(payload.header_media_url, accountId)
  if (!(await isDeliverableUrl(sampleUrl))) {
    throw new Error(unreachableMessage())
  }

  // Fetch the sample bytes (works for our uploaded chat-media URL and for
  // a manually-pasted public link).
  let res: Response
  try {
    res = await pinnedFetch(sampleUrl, {
      // Do NOT follow redirects — a public URL could 3xx-bounce to an
      // internal address, defeating the guard above. Bound the request so
      // a hung host can't tie up the template-submit handler.
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
    }, { maxResponseBytes: spec.maxBytes })
  } catch {
    throw new Error(unreachableMessage())
  }
  if (!res.ok) {
    throw new Error(t('headerUrlStatus', { kind, status: res.status }))
  }

  const contentType = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
  if (contentType && !spec.mimeTypes.includes(contentType)) {
    throw new Error(t('headerWrongType', { kind, formats: spec.formats, contentType }))
  }

  const bytes = await readSample(res, (maxBytes) =>
    t('headerTooLarge', { kind, max: maxBytes / 1024 / 1024 }),
  )
  if (bytes.byteLength === 0) {
    throw new Error(t('headerEmpty', { kind }))
  }

  // A sample served without a Content-Type is assumed to be the kind's
  // most common format (JPEG / MP4 / PDF).
  const mimeType = spec.mimeTypes.includes(contentType) ? contentType : spec.mimeTypes[0]
  const fileName = `header.${spec.extensions[mimeType]}`

  const { handle } = await uploadResumableMedia({
    appId,
    accessToken,
    fileName,
    mimeType,
    bytes,
  })
  payload.header_handle = handle
}
