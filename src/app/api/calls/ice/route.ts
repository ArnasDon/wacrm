import { createHmac } from 'node:crypto'
import { toErrorResponse } from '@/lib/auth/account'
import { requirePermission } from '@/lib/auth/permissions-server'

export async function GET() {
  try {
    const ctx = await requirePermission('calls.control')
    const urls = process.env.CALL_TURN_URL
    const secret = process.env.CALL_TURN_SHARED_SECRET
    const servers: RTCIceServer[] = [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
    ]
    if (urls && /^turns?:[^\s]+$/.test(urls) && secret) {
      const username = `${Math.floor(Date.now() / 1000) + 600}:${ctx.userId}`
      servers.push({ urls, username, credential: createHmac('sha1', secret).update(username).digest('base64') })
    }
    return Response.json({ servers }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    return toErrorResponse(error)
  }
}
