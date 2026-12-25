import { createECDH, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { encryptPush, validPushEndpoint, validSubscription } from './push'
describe('web push', () => {
  it('rejects non-HTTPS and private endpoints', () => {
    expect(validPushEndpoint('http://fcm.googleapis.com/x')).toBe(false)
    expect(validPushEndpoint('https://127.0.0.1/x')).toBe(false)
    expect(validPushEndpoint('https://fcm.googleapis.com.evil.example/x')).toBe(false)
    expect(validPushEndpoint('https://fcm.googleapis.com/x')).toBe(true)
  })
  it('encrypts a decryptable aes128gcm record for the subscriber', () => {
    const receiver = createECDH('prime256v1'), pub = receiver.generateKeys(), auth = randomBytes(16)
    const sub = { endpoint: 'https://fcm.googleapis.com/x', keys: {
      p256dh: pub.toString('base64url'), auth: auth.toString('base64url') } }
    expect(validSubscription(sub)).toBe(true)
    const payload = 'Customer needs help'
    const record = encryptPush(sub, payload)
    const salt = record.subarray(0, 16), sender = record.subarray(21, 21 + record[20])
    const shared = receiver.computeSecret(sender)
    const derive = (key: Buffer, salt: Buffer, info: Buffer, len: number) => Buffer.from(hkdfSync('sha256', key, salt, info, len))
    const ikm = derive(shared, auth, Buffer.concat([Buffer.from('WebPush: info\0'), pub, sender]), 32)
    const key = derive(ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16)
    const nonce = derive(ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12)
    const encrypted = record.subarray(21 + sender.length)
    const decipher = createDecipheriv('aes-128-gcm', key, nonce)
    decipher.setAuthTag(encrypted.subarray(-16))
    const plain = Buffer.concat([decipher.update(encrypted.subarray(0,-16)), decipher.final()])
    expect(plain).toEqual(Buffer.concat([Buffer.from(payload), Buffer.from([2])]))
  })
})
