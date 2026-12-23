import { upsertMediaAsset } from '@/lib/db/repositories/platform.repo';
import {
  uploadAuthenticatedAsset,
  validateBucketUpload,
} from '@/lib/storage/cloudinary';
import type { MediaBucket } from '@/lib/storage/media-ref';
import type { MirrorStorage } from '@/lib/whatsapp/mirror-inbound-media';

if (typeof window !== 'undefined') {
  throw new Error('src/lib/storage/cloudinary-mirror.ts is server-only');
}

/**
 * Cloudinary-backed implementation of `MirrorStorage` for inbound WhatsApp
 * media mirroring. Enforces bucket MIME/size rules, uploads originals as
 * `type: "authenticated"`, and records metadata in `media_assets`.
 */
export function createCloudinaryMirrorStorage(
  accountId: string,
  createdByUserId: string | null = null,
): MirrorStorage {
  return {
    from(bucket: string) {
      return {
        async upload(path, body, options) {
          if (bucket !== 'chat-media' && bucket !== 'flow-media' && bucket !== 'avatars') {
            return { error: { message: `Invalid bucket: ${bucket}` } };
          }
          const typedBucket = bucket as MediaBucket;
          const buffer = Buffer.isBuffer(body) ? body : Buffer.from(body);
          const validation = validateBucketUpload(
            typedBucket,
            options.contentType,
            buffer.byteLength,
          );
          if (!validation.ok) {
            return { error: { message: validation.error } };
          }
          try {
            const uploaded = await uploadAuthenticatedAsset({
              bucket: typedBucket,
              path,
              buffer,
              mimeType: validation.mimeType,
              overwrite: options.upsert,
            });
            await upsertMediaAsset(accountId, {
              bucket: typedBucket,
              path,
              publicId: uploaded.publicId,
              resourceType: uploaded.resourceType,
              format: uploaded.format,
              mimeType: validation.mimeType,
              bytes: uploaded.bytes,
              createdByUserId,
            });
            return { error: null };
          } catch (err) {
            return {
              error: { message: err instanceof Error ? err.message : 'Upload failed' },
            };
          }
        },
      };
    },
  };
}
