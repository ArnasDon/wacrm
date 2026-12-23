import { v2 as cloudinary } from 'cloudinary';
import type { MediaBucket } from './media-ref';

export type CloudinaryResourceType = 'image' | 'video' | 'raw';

if (typeof window !== 'undefined') {
  throw new Error('src/lib/storage/cloudinary.ts is server-only and must never be imported by client code');
}

export const BUCKET_POLICIES: Record<
  MediaBucket,
  { maxBytes: number; allowedMimeTypes: ReadonlySet<string> }
> = {
  avatars: {
    maxBytes: 2 * 1024 * 1024, // 2 MB (migration 008)
    allowedMimeTypes: new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']),
  },
  'flow-media': {
    maxBytes: 16 * 1024 * 1024, // 16 MB (migration 016)
    allowedMimeTypes: new Set([
      'image/png',
      'image/jpeg',
      'image/webp',
      'video/mp4',
      'video/3gpp',
      'application/pdf',
      'application/vnd.ms-powerpoint',
      'application/msword',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'text/plain',
    ]),
  },
  'chat-media': {
    maxBytes: 16 * 1024 * 1024, // 16 MB (migrations 023 & 039)
    allowedMimeTypes: new Set([
      'image/png',
      'image/jpeg',
      'image/webp',
      'image/gif',
      'video/mp4',
      'video/3gpp',
      'video/3gp',
      'video/quicktime',
      'application/pdf',
      'application/vnd.ms-powerpoint',
      'application/msword',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'text/plain',
      'audio/ogg',
      'audio/mpeg',
      'audio/aac',
      'audio/mp4',
      'audio/amr',
      'audio/opus',
    ]),
  },
};

export function normalizeBaseMime(mimeType: string | null | undefined): string {
  if (!mimeType) return '';
  return mimeType.split(';')[0].trim().toLowerCase();
}

export function validateBucketUpload(
  bucket: MediaBucket,
  mimeType: string,
  byteLength: number,
): { ok: true; mimeType: string } | { ok: false; error: string; status: number } {
  const policy = BUCKET_POLICIES[bucket];
  const baseMime = normalizeBaseMime(mimeType);
  if (!baseMime || !policy.allowedMimeTypes.has(baseMime)) {
    return {
      ok: false,
      error: `MIME type "${baseMime || mimeType}" is not allowed in ${bucket}`,
      status: 415,
    };
  }
  if (byteLength <= 0) {
    return { ok: false, error: 'Empty file upload is not allowed', status: 400 };
  }
  if (byteLength > policy.maxBytes) {
    return {
      ok: false,
      error: `File exceeds the ${policy.maxBytes}-byte limit for ${bucket}`,
      status: 413,
    };
  }
  return { ok: true, mimeType: baseMime };
}

/**
 * Per section 4A:
 * - images -> "image"
 * - audio & video -> "video"
 * - documents / everything else -> "raw"
 */
export function resourceTypeForMime(mimeType: string): CloudinaryResourceType {
  const base = normalizeBaseMime(mimeType);
  if (base.startsWith('image/')) return 'image';
  if (base.startsWith('video/') || base.startsWith('audio/')) return 'video';
  return 'raw';
}

export function publicIdForLogicalKey(
  bucket: MediaBucket,
  path: string,
  resourceType: CloudinaryResourceType,
): string {
  const normalizedPath = path.replace(/^\/+/, '');
  const fullKey = `wacrm/${bucket}/${normalizedPath}`;
  // For raw assets Cloudinary stores the extension inside public_id.
  // For image/video assets Cloudinary stores the format separately.
  if (resourceType === 'raw') return fullKey;
  return fullKey.replace(/\.[^./]+$/, '');
}

export function formatForLogicalKey(
  path: string,
  resourceType: CloudinaryResourceType,
): string | null {
  if (resourceType === 'raw') return null;
  const match = /\.([^./]+)$/.exec(path);
  return match ? match[1].toLowerCase() : null;
}

let configuredSignature: string | null = null;

function ensureCloudinaryConfigured(): void {
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim();
  const apiKey = process.env.CLOUDINARY_API_KEY?.trim();
  const apiSecret = process.env.CLOUDINARY_API_SECRET?.trim();
  if (!cloudName || !apiKey || !apiSecret) {
    throw new Error(
      'Cloudinary is not configured: CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET are required',
    );
  }
  const sig = `${cloudName}:${apiKey}`;
  if (configuredSignature !== sig) {
    cloudinary.config({
      cloud_name: cloudName,
      api_key: apiKey,
      api_secret: apiSecret,
      secure: true,
    });
    configuredSignature = sig;
  }
}

export function isCloudinaryConfigured(): boolean {
  return Boolean(
    process.env.CLOUDINARY_CLOUD_NAME?.trim() &&
      process.env.CLOUDINARY_API_KEY?.trim() &&
      process.env.CLOUDINARY_API_SECRET?.trim(),
  );
}

export interface UploadedCloudinaryAsset {
  publicId: string;
  resourceType: CloudinaryResourceType;
  deliveryType: 'authenticated';
  format: string | null;
  bytes: number;
}

/**
 * Upload original bytes as type: "authenticated" with zero transformations.
 */
export async function uploadAuthenticatedAsset(params: {
  bucket: MediaBucket;
  path: string;
  buffer: Buffer | Uint8Array;
  mimeType: string;
  overwrite?: boolean;
}): Promise<UploadedCloudinaryAsset> {
  ensureCloudinaryConfigured();
  const mime = normalizeBaseMime(params.mimeType);
  const resourceType = resourceTypeForMime(mime);
  const publicId = publicIdForLogicalKey(params.bucket, params.path, resourceType);
  const data = Buffer.isBuffer(params.buffer) ? params.buffer : Buffer.from(params.buffer);

  const result = await new Promise<{
    public_id: string;
    format?: string;
    bytes: number;
  }>((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        public_id: publicId,
        resource_type: resourceType,
        type: 'authenticated',
        overwrite: params.overwrite ?? false,
        invalidate: params.overwrite ?? false,
        unique_filename: false,
        use_filename: false,
        // Never apply eager/incoming transformations — keep exact originals.
      },
      (error, res) => {
        if (error || !res) {
          reject(error ?? new Error('Cloudinary upload returned no result'));
          return;
        }
        resolve({
          public_id: res.public_id,
          format: res.format,
          bytes: res.bytes,
        });
      },
    );
    stream.end(data);
  });

  const format =
    resourceType === 'raw'
      ? null
      : (result.format?.toLowerCase() ?? formatForLogicalKey(params.path, resourceType));

  return {
    publicId: result.public_id,
    resourceType,
    deliveryType: 'authenticated',
    format,
    bytes: result.bytes,
  };
}

/**
 * Generates an expiring authenticated download URL using `private_download_url`
 * with `expires_at` (unix epoch seconds). Plain signed delivery URLs do NOT
 * expire and must not be used (section 4A).
 */
export function signAuthenticatedDownloadUrl(params: {
  publicId: string;
  resourceType: CloudinaryResourceType;
  format: string | null;
  expiresInSeconds: number;
  attachment?: boolean;
  nowMs?: number;
}): string {
  ensureCloudinaryConfigured();
  const nowSeconds = Math.floor((params.nowMs ?? Date.now()) / 1000);
  const expiresAt = nowSeconds + Math.max(1, Math.floor(params.expiresInSeconds));

  return cloudinary.utils.private_download_url(params.publicId, params.format ?? '', {
    resource_type: params.resourceType,
    type: 'authenticated',
    expires_at: expiresAt,
    ...(params.attachment ? { attachment: true } : {}),
  });
}

export async function deleteAuthenticatedAsset(params: {
  publicId: string;
  resourceType: CloudinaryResourceType;
}): Promise<void> {
  ensureCloudinaryConfigured();
  await cloudinary.uploader.destroy(params.publicId, {
    resource_type: params.resourceType,
    type: 'authenticated',
    invalidate: true,
  });
}

/** Test hook to clear cached config signature. */
export function __resetCloudinaryConfigForTests(): void {
  configuredSignature = null;
}
