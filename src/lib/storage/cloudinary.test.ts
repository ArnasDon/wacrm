import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PassThrough } from 'node:stream';

const h = vi.hoisted(() => ({
  uploadCalls: [] as Array<{ options: Record<string, unknown>; bytes: number }>,
  privateDownloadCalls: [] as Array<{
    publicId: string;
    format: string;
    options: Record<string, unknown>;
  }>,
  destroyCalls: [] as Array<{ publicId: string; options: Record<string, unknown> }>,
  configCalls: [] as Array<Record<string, unknown>>,
}));

vi.mock('cloudinary', () => ({
  v2: {
    config: vi.fn((opts: Record<string, unknown>) => {
      h.configCalls.push(opts);
    }),
    uploader: {
      upload_stream: vi.fn(
        (
          options: Record<string, unknown>,
          callback: (err: unknown, res: Record<string, unknown>) => void,
        ) => {
          const stream = new PassThrough();
          const chunks: Buffer[] = [];
          stream.on('data', (c) => chunks.push(Buffer.from(c)));
          stream.on('end', () => {
            const buf = Buffer.concat(chunks);
            h.uploadCalls.push({ options, bytes: buf.byteLength });
            callback(null, {
              public_id: options.public_id,
              format: options.resource_type === 'raw' ? undefined : 'ogg',
              bytes: buf.byteLength,
            });
          });
          return stream;
        },
      ),
      destroy: vi.fn(async (publicId: string, options: Record<string, unknown>) => {
        h.destroyCalls.push({ publicId, options });
        return { result: 'ok' };
      }),
    },
    utils: {
      private_download_url: vi.fn(
        (publicId: string, format: string, options: Record<string, unknown>) => {
          h.privateDownloadCalls.push({ publicId, format, options });
          return `https://api.cloudinary.com/v1_1/test-cloud/${options.resource_type}/download?expires_at=${options.expires_at}`;
        },
      ),
    },
  },
}));

import {
  __resetCloudinaryConfigForTests,
  deleteAuthenticatedAsset,
  formatForLogicalKey,
  publicIdForLogicalKey,
  resourceTypeForMime,
  signAuthenticatedDownloadUrl,
  uploadAuthenticatedAsset,
  validateBucketUpload,
} from './cloudinary';

beforeEach(() => {
  h.uploadCalls = [];
  h.privateDownloadCalls = [];
  h.destroyCalls = [];
  h.configCalls = [];
  process.env.CLOUDINARY_CLOUD_NAME = 'test-cloud';
  process.env.CLOUDINARY_API_KEY = 'test-key';
  process.env.CLOUDINARY_API_SECRET = 'test-secret';
  __resetCloudinaryConfigForTests();
});

afterEach(() => {
  delete process.env.CLOUDINARY_CLOUD_NAME;
  delete process.env.CLOUDINARY_API_KEY;
  delete process.env.CLOUDINARY_API_SECRET;
});

describe('cloudinary storage module', () => {
  it('maps MIME types to Cloudinary resource_type per section 4A', () => {
    expect(resourceTypeForMime('image/jpeg')).toBe('image');
    expect(resourceTypeForMime('audio/ogg; codecs=opus')).toBe('video');
    expect(resourceTypeForMime('video/mp4')).toBe('video');
    expect(resourceTypeForMime('application/pdf')).toBe('raw');
    expect(resourceTypeForMime('text/plain')).toBe('raw');
  });

  it('preserves extension in public_id only for raw assets', () => {
    expect(publicIdForLogicalKey('chat-media', 'account-1/invoice.pdf', 'raw')).toBe(
      'wacrm/chat-media/account-1/invoice.pdf',
    );
    expect(formatForLogicalKey('account-1/invoice.pdf', 'raw')).toBeNull();

    expect(publicIdForLogicalKey('chat-media', 'account-1/photo.png', 'image')).toBe(
      'wacrm/chat-media/account-1/photo',
    );
    expect(formatForLogicalKey('account-1/photo.png', 'image')).toBe('png');
  });

  it('enforces per-bucket MIME and size limits server-side', () => {
    expect(validateBucketUpload('avatars', 'image/png', 100)).toEqual({
      ok: true,
      mimeType: 'image/png',
    });
    expect(validateBucketUpload('avatars', 'application/pdf', 100)).toMatchObject({
      ok: false,
      status: 415,
    });
    expect(validateBucketUpload('avatars', 'image/png', 2 * 1024 * 1024 + 1)).toMatchObject({
      ok: false,
      status: 413,
    });
    expect(validateBucketUpload('chat-media', 'audio/ogg; codecs=opus', 1024)).toEqual({
      ok: true,
      mimeType: 'audio/ogg',
    });
    expect(validateBucketUpload('chat-media', 'image/png', 16 * 1024 * 1024 + 1)).toMatchObject({
      ok: false,
      status: 413,
    });
    expect(validateBucketUpload('flow-media', 'video/mp4', 0)).toMatchObject({
      ok: false,
      status: 400,
    });
  });

  it('uploads audio as authenticated video with no transformations', async () => {
    const res = await uploadAuthenticatedAsset({
      bucket: 'chat-media',
      path: 'account-1/inbound/voice.ogg',
      buffer: Buffer.from('audio-bytes'),
      mimeType: 'audio/ogg; codecs=opus',
      overwrite: true,
    });

    expect(res).toEqual({
      publicId: 'wacrm/chat-media/account-1/inbound/voice',
      resourceType: 'video',
      deliveryType: 'authenticated',
      format: 'ogg',
      bytes: 11,
    });
    expect(h.uploadCalls[0].options).toMatchObject({
      resource_type: 'video',
      type: 'authenticated',
      overwrite: true,
    });
    expect(h.uploadCalls[0].options.transformation).toBeUndefined();
    expect(h.uploadCalls[0].options.eager).toBeUndefined();
  });

  it('signs expiring private_download_url with expires_at', () => {
    const url = signAuthenticatedDownloadUrl({
      publicId: 'wacrm/chat-media/account-1/doc.pdf',
      resourceType: 'raw',
      format: null,
      expiresInSeconds: 15 * 60,
      nowMs: 1_700_000_000_000,
    });

    expect(url).toContain('expires_at=1700000900');
    expect(h.privateDownloadCalls[0]).toEqual({
      publicId: 'wacrm/chat-media/account-1/doc.pdf',
      format: '',
      options: {
        resource_type: 'raw',
        type: 'authenticated',
        expires_at: 1_700_000_900,
      },
    });
  });

  it('destroys authenticated assets with invalidate', async () => {
    await deleteAuthenticatedAsset({
      publicId: 'wacrm/avatars/user-1/avatar-1',
      resourceType: 'image',
    });
    expect(h.destroyCalls[0]).toEqual({
      publicId: 'wacrm/avatars/user-1/avatar-1',
      options: { resource_type: 'image', type: 'authenticated', invalidate: true },
    });
  });
});
