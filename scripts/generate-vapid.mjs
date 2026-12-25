import { createECDH } from 'node:crypto'
import { writeFileSync } from 'node:fs'
const key = createECDH('prime256v1')
const publicKey = key.generateKeys().toString('base64url')
const privateKey = key.getPrivateKey()
const padded = Buffer.concat([Buffer.alloc(32 - privateKey.length), privateKey]).toString('base64url')
writeFileSync('.env.vapid.local', 'VAPID_PUBLIC_KEY=' + publicKey + '\nVAPID_PRIVATE_KEY=' + padded + '\n', { flag: 'wx', mode: 0o600 })
console.log('Created .env.vapid.local. Add its values to your server environment securely.')
