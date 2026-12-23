import { NextResponse } from 'next/server';
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
import { upsertMediaAsset } from '@/lib/db/repositories/platform.repo';
import {
  uploadAuthenticatedAsset,
  validateBucketUpload,
} from '@/lib/storage/cloudinary';
import { isMediaBucket, mediaProxyUrl } from '@/lib/storage/media-ref';
import { buildMediaPath } from '@/lib/storage/upload-media';

const EXT_FROM_MIME: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

function avatarPath(userId: string, fileName: string, mimeType: string): string {
  const fromName = /\.([a-zA-Z0-9]+)$/.exec(fileName)?.[1]?.toLowerCase();
  const ext = fromName || EXT_FROM_MIME[mimeType] || 'png';
  return `${userId}/avatar-${Date.now()}.${ext}`;
}

export async function POST(request: Request) {
  let ctx: { accountId: string; userId: string };
  try {
    ctx = await getCurrentAccount();
  } catch (err) {
    return toErrorResponse(err);
  }

  const formData = await request.formData().catch(() => null);
  if (!formData) {
    return NextResponse.json({ error: 'Expected multipart/form-data' }, { status: 400 });
  }

  const bucketRaw = formData.get('bucket');
  const file = formData.get('file');
  if (typeof bucketRaw !== 'string' || !isMediaBucket(bucketRaw)) {
    return NextResponse.json({ error: 'Invalid media bucket' }, { status: 400 });
  }
  if (!(file instanceof File)) {
    return NextResponse.json({ error: 'file is required' }, { status: 400 });
  }

  const arrayBuffer = await file.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);
  const validation = validateBucketUpload(bucketRaw, file.type, buffer.byteLength);
  if (!validation.ok) {
    return NextResponse.json({ error: validation.error }, { status: validation.status });
  }

  const path =
    bucketRaw === 'avatars'
      ? avatarPath(ctx.userId, file.name, validation.mimeType)
      : buildMediaPath(ctx.accountId, file.name);

  try {
    const uploaded = await uploadAuthenticatedAsset({
      bucket: bucketRaw,
      path,
      buffer,
      mimeType: validation.mimeType,
      overwrite: bucketRaw === 'avatars',
    });

    await upsertMediaAsset(ctx.accountId, {
      bucket: bucketRaw,
      path,
      publicId: uploaded.publicId,
      resourceType: uploaded.resourceType,
      format: uploaded.format,
      mimeType: validation.mimeType,
      bytes: uploaded.bytes,
      createdByUserId: ctx.userId,
    });

    return NextResponse.json(
      {
        mediaUrl: mediaProxyUrl(bucketRaw, path),
        path,
        bucket: bucketRaw,
        mimeType: validation.mimeType,
        bytes: uploaded.bytes,
      },
      { status: 201 },
    );
  } catch (err) {
    console.error('[media/upload] failed:', err instanceof Error ? err.message : err);
    return NextResponse.json({ error: 'Media upload failed' }, { status: 500 });
  }
}
