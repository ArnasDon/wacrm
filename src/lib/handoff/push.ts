import { createCipheriv, createECDH, createPrivateKey, hkdfSync, randomBytes, sign } from 'node:crypto'

export function validPushEndpoint(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
      ['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com', 'notify.windows.com'].some(
        host => url.hostname === host || url.hostname.endsWith('.' + host))
  } catch { return false }
}

export interface PushSubscriptionData {
  endpoint: string
  keys: { p256dh: string; auth: string }
}

export function validSubscription(s: PushSubscriptionData): boolean {
  try {
    return validPushEndpoint(s.endpoint) &&
      Buffer.from(s.keys.p256dh, 'base64url').length === 65 &&
      Buffer.from(s.keys.auth, 'base64url').length === 16
  } catch { return false }
}

// RFC 8291 aes128gcm single-record encryption and RFC 8292 VAPID.
export function encryptPush(subscription: PushSubscriptionData, payload: string): Buffer {
  const receiver = Buffer.from(subscription.keys.p256dh, 'base64url')
  const auth = Buffer.from(subscription.keys.auth, 'base64url')
  const ephemeral = createECDH('prime256v1')
  const sender = ephemeral.generateKeys()
  const shared = ephemeral.computeSecret(receiver)
  const derive = (key: Buffer, salt: Buffer, info: Buffer, length: number) =>
    Buffer.from(hkdfSync('sha256', key, salt, info, length))
  const ikm = derive(shared, auth, Buffer.concat([Buffer.from('WebPush: info\0'), receiver, sender]), 32)
  const salt = randomBytes(16)
  const key = derive(ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16)
  const nonce = derive(ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12)
  const plain = Buffer.concat([Buffer.from(payload), Buffer.from([2])])
  if (plain.length > 3900) throw new Error('Push payload too large')
  const cipher = createCipheriv('aes-128-gcm', key, nonce)
  const encrypted = Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()])
  const header = Buffer.alloc(21)
  salt.copy(header)
  header.writeUInt32BE(4096, 16)
  header[20] = sender.length
  return Buffer.concat([header, sender, encrypted])
}

export function vapidAuthorization(endpoint: string, now = Math.floor(Date.now() / 1000)): string {
  const publicKey = process.env.VAPID_PUBLIC_KEY ?? ''
  const privateKey = process.env.VAPID_PRIVATE_KEY ?? ''
  const subject = process.env.VAPID_SUBJECT ?? ''
  const pub = Buffer.from(publicKey, 'base64url')
  if (pub.length !== 65 || pub[0] !== 4 || Buffer.from(privateKey, 'base64url').length !== 32 ||
      !/^(mailto:|https:\/\/)/.test(subject)) throw new Error('Push is not configured')
  const key = createPrivateKey({ format: 'jwk', key: {
    kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'),
    y: pub.subarray(33).toString('base64url'), d: privateKey,
  } })
  const encode = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url')
  const input = encode({ typ: 'JWT', alg: 'ES256' }) + '.' +
    encode({ aud: new URL(endpoint).origin, exp: now + 12 * 3600, sub: subject })
  const signature = sign('sha256', Buffer.from(input), { key, dsaEncoding: 'ieee-p1363' })
  return 'vapid t=' + input + '.' + signature.toString('base64url') + ', k=' + publicKey
}

export async function sendPush(s: PushSubscriptionData, payload: string): Promise<number> {
  if (!validSubscription(s)) throw new Error('Invalid push subscription')
  const body = encryptPush(s, payload)
  const response = await fetch(s.endpoint, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
    headers: { Authorization: vapidAuthorization(s.endpoint), 'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream', TTL: '3600' },
    body: new Uint8Array(body),
  })
  return response.status
}

