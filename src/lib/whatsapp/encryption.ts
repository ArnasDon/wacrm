import crypto from 'crypto'

const GCM_IV_LENGTH = 12
const CBC_IV_LENGTH = 16
const AUTH_TAG_LENGTH = 16
const LEGACY_KEY_ID = 1
const KEY_HEX_PATTERN = /^[0-9a-fA-F]{64}$/
const KEY_ID_PATTERN = /^v?([1-9]\d{0,5})$/
const VERSION_PREFIX_PATTERN = /^v([1-9]\d{0,5})$/
const HEX_PATTERN = /^(?:[0-9a-fA-F]{2})*$/

export class EncryptionConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'EncryptionConfigError'
  }
}

export class DecryptionError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DecryptionError'
  }
}

type Keyring = {
  currentId: number
  keys: ReadonlyMap<number, Buffer>
}

let cachedKeyring: { source: string; keyring: Keyring } | null = null

function parseKeyHex(hex: string, label: string): Buffer {
  if (!KEY_HEX_PATTERN.test(hex)) {
    throw new EncryptionConfigError(
      `${label} must be 64 hex characters (32 bytes)`,
    )
  }
  return Buffer.from(hex, 'hex')
}

function parseKeyList(raw: string): Map<number, Buffer> {
  const keys = new Map<number, Buffer>()
  for (const entry of raw.split(',')) {
    const trimmed = entry.trim()
    if (!trimmed) continue
    const separator = trimmed.indexOf(':')
    if (separator === -1) {
      throw new EncryptionConfigError(
        'Every ENCRYPTION_KEYS entry must look like <id>:<64 hex characters>',
      )
    }
    const idMatch = KEY_ID_PATTERN.exec(trimmed.slice(0, separator).trim())
    if (!idMatch) {
      throw new EncryptionConfigError(
        'ENCRYPTION_KEYS key ids must be positive integers',
      )
    }
    const id = Number(idMatch[1])
    if (keys.has(id)) {
      throw new EncryptionConfigError(
        `ENCRYPTION_KEYS lists key ${id} more than once`,
      )
    }
    keys.set(
      id,
      parseKeyHex(trimmed.slice(separator + 1).trim(), `ENCRYPTION_KEYS key ${id}`),
    )
  }
  return keys
}

function parseKeyring(keyList: string, legacyKeyHex: string): Keyring {
  const keys = keyList ? parseKeyList(keyList) : new Map<number, Buffer>()
  if (legacyKeyHex) {
    const legacyKey = parseKeyHex(legacyKeyHex, 'ENCRYPTION_KEY')
    const listed = keys.get(LEGACY_KEY_ID)
    if (listed && !crypto.timingSafeEqual(listed, legacyKey)) {
      throw new EncryptionConfigError(
        'ENCRYPTION_KEY differs from key 1 in ENCRYPTION_KEYS; remove ENCRYPTION_KEY or make them match',
      )
    }
    keys.set(LEGACY_KEY_ID, legacyKey)
  }
  if (keys.size === 0) {
    throw new EncryptionConfigError(
      'Set ENCRYPTION_KEYS or ENCRYPTION_KEY to encrypt and decrypt stored secrets',
    )
  }
  return { currentId: Math.max(...keys.keys()), keys }
}

function activeKeyring(): Keyring {
  const keyList = process.env.ENCRYPTION_KEYS?.trim() ?? ''
  const legacyKeyHex = process.env.ENCRYPTION_KEY?.trim() ?? ''
  const source = `${keyList}\n${legacyKeyHex}`
  if (cachedKeyring?.source !== source) {
    cachedKeyring = { source, keyring: parseKeyring(keyList, legacyKeyHex) }
  }
  return cachedKeyring.keyring
}

function keyFor(keyring: Keyring, id: number): Buffer {
  const key = keyring.keys.get(id)
  if (!key) {
    throw new DecryptionError(
      `Encrypted value needs key ${id}, which is not in ENCRYPTION_KEYS or ENCRYPTION_KEY`,
    )
  }
  return key
}

function hexBytes(hex: string, label: string): Buffer {
  if (!HEX_PATTERN.test(hex)) {
    throw new DecryptionError(`Encrypted value has a malformed ${label}`)
  }
  return Buffer.from(hex, 'hex')
}

function decryptGcm(key: Buffer, ivHex: string, ctHex: string, tagHex: string): string {
  const iv = hexBytes(ivHex, 'IV')
  if (iv.length !== GCM_IV_LENGTH) {
    throw new DecryptionError(
      `Encrypted token has unexpected GCM IV length ${iv.length}`,
    )
  }
  const authTag = hexBytes(tagHex, 'auth tag')
  if (authTag.length !== AUTH_TAG_LENGTH) {
    throw new DecryptionError(
      `Encrypted token has unexpected GCM auth-tag length ${authTag.length}`,
    )
  }
  const ciphertext = hexBytes(ctHex, 'ciphertext')
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv)
  decipher.setAuthTag(authTag)
  try {
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8')
  } catch {
    throw new DecryptionError(
      'Encrypted value failed authentication (wrong key or tampered data)',
    )
  }
}

function decryptCbc(key: Buffer, ivHex: string, ctHex: string): string {
  const iv = hexBytes(ivHex, 'IV')
  if (iv.length !== CBC_IV_LENGTH) {
    throw new DecryptionError(
      `Encrypted token has unexpected CBC IV length ${iv.length}`,
    )
  }
  const ciphertext = hexBytes(ctHex, 'ciphertext')
  const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv)
  try {
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8')
  } catch {
    throw new DecryptionError('Encrypted value could not be decrypted with key 1')
  }
}

export function encrypt(text: string): string {
  const keyring = activeKeyring()
  const iv = crypto.randomBytes(GCM_IV_LENGTH)
  const cipher = crypto.createCipheriv(
    'aes-256-gcm',
    keyFor(keyring, keyring.currentId),
    iv,
  )
  const ciphertext = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
  const authTag = cipher.getAuthTag()
  const body = `${iv.toString('hex')}:${ciphertext.toString('hex')}:${authTag.toString('hex')}`
  return keyring.currentId === LEGACY_KEY_ID ? body : `v${keyring.currentId}:${body}`
}

export function decrypt(encryptedText: string): string {
  const keyring = activeKeyring()
  const parts = encryptedText.split(':')

  if (parts.length === 4) {
    const versionMatch = VERSION_PREFIX_PATTERN.exec(parts[0])
    if (versionMatch) {
      const [, ivHex, ctHex, tagHex] = parts
      return decryptGcm(keyFor(keyring, Number(versionMatch[1])), ivHex, ctHex, tagHex)
    }
  }

  if (parts.length === 3) {
    const [ivHex, ctHex, tagHex] = parts
    return decryptGcm(keyFor(keyring, LEGACY_KEY_ID), ivHex, ctHex, tagHex)
  }

  if (parts.length === 2) {
    const [ivHex, ctHex] = parts
    return decryptCbc(keyFor(keyring, LEGACY_KEY_ID), ivHex, ctHex)
  }

  throw new DecryptionError(
    'Encrypted token has unrecognised format (expected v<id>:iv:ct:tag, iv:ct:tag or iv:ct)',
  )
}

function gcmKeyId(parts: readonly string[]): number | null {
  if (parts.length === 3) return LEGACY_KEY_ID
  if (parts.length !== 4) return null
  const versionMatch = VERSION_PREFIX_PATTERN.exec(parts[0])
  return versionMatch ? Number(versionMatch[1]) : null
}

export function isLegacyFormat(encryptedText: string): boolean {
  const keyId = gcmKeyId(encryptedText.split(':'))
  return keyId === null || keyId !== activeKeyring().currentId
}
