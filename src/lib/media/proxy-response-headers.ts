/**
 * Headers for a file that a customer sent and the app serves from its
 * own origin. The sender chose its type, so only plain pictures, audio
 * and video are shown in place; everything else is downloaded, and the
 * response carries its own policy so nothing in it can run.
 */

/** Types shown in place, with the extension the save dialog offers. */
const INLINE_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'audio/aac': 'aac',
  'audio/amr': 'amr',
  'audio/mp4': 'm4a',
  'audio/mpeg': 'mp3',
  'audio/ogg': 'ogg',
  'audio/opus': 'opus',
  'video/mp4': 'mp4',
  'video/3gpp': '3gp',
};

const FALLBACK_TYPE = 'application/octet-stream';

/**
 * Meta identifies media by an opaque id with no filename or extension, so
 * we synthesise one from the MIME type. Anything without a known extension
 * falls back to the subtype, which is close enough for a save dialog.
 */
function mediaFilename(mediaId: string, mime: string): string {
  // Strip vendor/suffix noise (`application/vnd.ms-excel`, `image/svg+xml`).
  const fallback = mime.split('/')[1].split('+')[0].replace(/[^a-z0-9.]/g, '') || 'bin';
  // The id is Meta-generated and numeric in practice, but it lands in a
  // header — keep it to characters that can't break out of the quotes.
  const safeId = mediaId.replace(/[^A-Za-z0-9_-]/g, '') || 'media';
  return `${safeId}.${INLINE_TYPES[mime] ?? fallback}`;
}

export function mediaProxyHeaders(mediaId: string, contentType: string): Record<string, string> {
  const declared = contentType.split(';')[0].trim().toLowerCase();
  const mime = /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(declared) ? declared : FALLBACK_TYPE;
  const disposition = Object.hasOwn(INLINE_TYPES, mime) ? 'inline' : 'attachment';

  return {
    'Content-Type': mime,
    // Safari only plays video and audio that it can ask for in parts.
    'Accept-Ranges': 'bytes',
    'Content-Disposition': `${disposition}; filename="${mediaFilename(mediaId, mime)}"`,
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
  };
}
