import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { requireApiKey } from '@/lib/auth/api-context'
import { toApiErrorResponse } from '@/lib/api/v1/respond'
import {
  deleteMediaAssetByLogicalKey,
  getMediaAssetByLogicalKey,
} from '@/lib/db/repositories/platform.repo'
import { getT } from '@/lib/i18n/translate'
import { deleteAuthenticatedAsset } from '@/lib/storage/cloudinary'
import { parseMediaObject } from '@/lib/storage/media-ref'
import {
  accountOwnsMedia,
  adminMediaAccessDeps,
  UI_MEDIA_URL_TTL_SECONDS,
} from '@/lib/storage/media-access'

const t = getT('Api')

const REDIRECT_CACHE_SECONDS = Math.floor(UI_MEDIA_URL_TTL_SECONDS / 3)

function notFound(): NextResponse {
  return NextResponse.json({ error: t('media.notFound') }, { status: 404 })
}

async function callerAccountId(
  request: Request,
): Promise<{ accountId: string } | { response: NextResponse }> {
  if (request.headers.get('authorization')) {
    try {
      const ctx = await requireApiKey(request, 'messages:read')
      return { accountId: ctx.accountId }
    } catch (err) {
      return { response: toApiErrorResponse(err) }
    }
  }
  try {
    const ctx = await getCurrentAccount()
    return { accountId: ctx.accountId }
  } catch (err) {
    return { response: toErrorResponse(err) }
  }
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ bucket: string; path: string[] }> },
) {
  const { bucket, path } = await params

  const caller = await callerAccountId(request)
  if ('response' in caller) return caller.response

  const ref = parseMediaObject(bucket, path ?? [])
  if (!ref) return notFound()

  if (!(await accountOwnsMedia(ref.owner, caller.accountId, adminMediaAccessDeps))) {
    return notFound()
  }

  const signed = await adminMediaAccessDeps.signObject(
    ref.bucket,
    ref.path,
    UI_MEDIA_URL_TTL_SECONDS,
  )
  if (!signed) return notFound()

  const response = NextResponse.redirect(signed, 302)
  response.headers.set('Cache-Control', `private, max-age=${REDIRECT_CACHE_SECONDS}`)
  response.headers.set('Referrer-Policy', 'no-referrer')
  return response
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ bucket: string; path: string[] }> },
) {
  const { bucket, path } = await params
  let ctx: { accountId: string; userId: string }
  try {
    ctx = await getCurrentAccount()
  } catch (err) {
    return toErrorResponse(err)
  }

  const ref = parseMediaObject(bucket, path ?? [])
  if (!ref) return notFound()

  // Avatars can only be deleted by the owning user; account buckets by any account member.
  if (ref.owner.kind === 'user' && ref.owner.id !== ctx.userId.toLowerCase()) {
    return notFound()
  }
  if (!(await accountOwnsMedia(ref.owner, ctx.accountId, adminMediaAccessDeps))) {
    return notFound()
  }

  const asset = await getMediaAssetByLogicalKey(ctx.accountId, ref.bucket, ref.path)
  if (!asset) return notFound()

  await deleteAuthenticatedAsset({
    publicId: asset.publicId,
    resourceType: asset.resourceType,
  })
  await deleteMediaAssetByLogicalKey(ctx.accountId, ref.bucket, ref.path)
  return new NextResponse(null, { status: 204 })
}
