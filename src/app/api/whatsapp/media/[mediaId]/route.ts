import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { getMediaUrl, downloadMedia } from '@/lib/whatsapp/meta-api';
import { decrypt } from '@/lib/whatsapp/encryption';
import { withRoute } from '@/lib/auth/guard';

/**
 * Meta identifies media by an opaque id with no filename or extension, so
 * we synthesise one from the MIME type. Covers what WhatsApp actually
 * sends; anything else falls back to the subtype, which is close enough
 * for a save dialog (`audio/ogg` -> `.ogg`).
 */
function mediaFilename(mediaId: string, contentType: string): string {
  const mime = contentType.split(';')[0].trim().toLowerCase();
  const known: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'video/mp4': 'mp4',
    'audio/mpeg': 'mp3',
    'audio/ogg': 'ogg',
    'application/pdf': 'pdf',
  };
  const subtype = mime.split('/')[1] ?? '';
  // Strip vendor/suffix noise (`application/vnd.ms-excel`, `image/svg+xml`).
  const fallback = subtype.split('+')[0].replace(/[^a-z0-9.]/g, '') || 'bin';
  const ext = known[mime] ?? fallback;
  // The id is Meta-generated and numeric in practice, but it lands in a
  // header — keep it to characters that can't break out of the quotes.
  const safeId = mediaId.replace(/[^A-Za-z0-9_-]/g, '') || 'media';
  return `${safeId}.${ext}`;
}

// A viewer can read inbox media. Check the stored attachment first because
// multiple CRM accounts can use Meta credentials with access to the same WABA.
export const GET = withRoute(
  { minRole: 'viewer', permissions: ['conversations.read'] },
  async (
    ctx,
    request,
    { params }: { params: Promise<{ mediaId: string }> }
  ) => {
    const { supabase, accountId } = ctx;
    try {
      const { mediaId } = await params;

      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(mediaId)) {
        return NextResponse.json(
          { error: 'Invalid media ID' },
          { status: 400 }
        );
      }

      const { data: attachment, error: attachmentError } = await supabase
        .from('messages')
        .select('id, conversations!inner(account_id)')
        .eq('media_url', `/api/whatsapp/media/${mediaId}`)
        .like('media_url', '/api/whatsapp/media/%')
        .eq('conversations.account_id', accountId)
        .limit(1)
        .maybeSingle();

      if (attachmentError) throw attachmentError;
      if (!attachment) {
        return NextResponse.json(
          { error: 'Attachment not found' },
          { status: 404 }
        );
      }

      // Fetch and decrypt WhatsApp config
      const { data: config, error: configError } = await supabaseAdmin()
        .from('whatsapp_config')
        .select('*')
        .eq('account_id', accountId)
        .single();

      if (configError || !config) {
        return NextResponse.json(
          { error: 'WhatsApp not configured' },
          { status: 400 }
        );
      }

      const accessToken = decrypt(config.access_token);

      const mediaInfo = await getMediaUrl({ mediaId, accessToken });

      // Historical document rows have opaque URLs and may have a caption
      // instead of a filename. The inbox can check MIME without fetching
      // the binary until the attachment is opened.
      if (request.method === 'HEAD') {
        return new Response(null, {
          headers: {
            'Content-Type': mediaInfo.mimeType,
            'Cache-Control': 'private, no-store',
          },
        });
      }

      // Download the binary data
      const { buffer, contentType } = await downloadMedia({
        downloadUrl: mediaInfo.url,
        accessToken,
      });

      const resolvedType = contentType === 'application/octet-stream'
        ? mediaInfo.mimeType || contentType
        : contentType;

      return new Response(new Uint8Array(buffer), {
        status: 200,
        headers: {
          'Content-Type': resolvedType,
          'Cache-Control': 'private, no-store',
          // `inline` so the browser still renders it in the <img>, but the
          // filename is what "Save image as" pre-fills. Without it the save
          // dialog offers the bare media id with no extension.
          'Content-Disposition': `inline; filename="${mediaFilename(mediaId, resolvedType)}"`,
        },
      });
    } catch (error) {
      console.error('Error in WhatsApp media GET:', error);
      return NextResponse.json(
        { error: 'Failed to fetch media' },
        { status: 500 }
      );
    }
  }
);

export const HEAD = GET;
