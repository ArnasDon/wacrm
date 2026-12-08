/**
 * Sanitize phone number for Meta WhatsApp API.
 * Meta requires digits only — no + prefix, no spaces, no dashes.
 * e.g. "+370 63949836" → "37063949836"
 */
export function sanitizePhoneForMeta(phone: string): string {
  if (!phone) return ''
  return phone.replace(/\D/g, '')
}

/**
 * Normalize phone number by removing all non-digit characters.
 * Used for comparing phone numbers in different formats.
 */
export function normalizePhone(phone: string): string {
  if (!phone) return ''
  return phone.replace(/\D/g, '')
}

/**
 * Compare two phone numbers accounting for trunk prefix differences.
 * e.g. "370063949836" (with trunk 0) matches "37063949836" (without trunk 0)
 * by comparing the last 8 digits.
 */
export function phonesMatch(phone1: string, phone2: string): boolean {
  const n1 = normalizePhone(phone1)
  const n2 = normalizePhone(phone2)
  if (n1 === n2) return true
  if (!n1 || !n2) return false

  // Avoid matching very short inputs
  if (n1.length < 7 || n2.length < 7) return false

  const [shorter, longer] = n1.length <= n2.length ? [n1, n2] : [n2, n1]

  // 1. Suffix match (e.g. 4155551212 matches +14155551212)
  // Check if longer number ends with shorter number, but only if:
  // - The prefix is 1 to 3 digits (valid country-code lengths)
  // - The shorter number has a safe length (>= 8 digits) to avoid false matching short series
  if (longer.endsWith(shorter) && shorter.length >= 8) {
    const prefixLen = longer.length - shorter.length
    if (prefixLen >= 1 && prefixLen <= 3) {
      return true
    }
  }

  // 2. Trunk prefix tolerance (e.g. Lithuanian "370063949836" vs "37063949836")
  // Check if both start with the same country code (1 to 3 digits) and the national parts differ only by a single leading '0'.
  for (const ccLen of [1, 2, 3]) {
    if (n1.length > ccLen && n2.length > ccLen) {
      const cc1 = n1.slice(0, ccLen)
      const cc2 = n2.slice(0, ccLen)
      if (cc1 === cc2) {
        let national1 = n1.slice(ccLen)
        let national2 = n2.slice(ccLen)
        if (national1.startsWith('0') && !national2.startsWith('0')) {
          national1 = national1.slice(1)
        } else if (national2.startsWith('0') && !national1.startsWith('0')) {
          national2 = national2.slice(1)
        }
        if (national1 === national2) {
          return true
        }
      }
    }
  }

  return false
}

/**
 * Validate phone number is E.164-like format (7-15 digits starting with non-zero).
 * Accepts with or without + prefix.
 */
export function isValidE164(phone: string): boolean {
  return /^\+?[1-9]\d{6,14}$/.test(phone)
}

/**
 * Generate plausible phone number variants for retry when Meta's
 * sandbox rejects a number with error #131030 ("not in allowed list").
 *
 * Many countries use a "trunk prefix" 0 for domestic dialing that is
 * meant to be dropped in international format (e.g. Lithuanian
 * "+370 063 949 836" domestically → "+370 63 949 836" international).
 * But some sandboxes register the number with the trunk 0 included,
 * causing sends to the correct international format to fail.
 *
 * This helper yields up to 3 variants:
 *   1. The original sanitized number (first attempt)
 *   2. With a trunk 0 inserted after the country code
 *   3. With a trunk 0 removed after the country code
 *
 * Country-code lengths of 1, 2, and 3 digits are tried because we
 * don't know the user's country ahead of time.
 *
 * @param sanitized - digits-only phone number (from sanitizePhoneForMeta)
 * @returns deduplicated list of variants, original first
 */
export function phoneVariants(sanitized: string): string[] {
  if (!sanitized) return []
  const seen = new Set<string>()
  const push = (v: string) => {
    if (v && !seen.has(v)) seen.add(v)
  }

  // 1. Original
  push(sanitized)

  // 2. Insert a 0 after each plausible country-code length
  for (const ccLen of [1, 2, 3]) {
    if (sanitized.length <= ccLen) continue
    const cc = sanitized.slice(0, ccLen)
    const rest = sanitized.slice(ccLen)
    if (!rest.startsWith('0')) {
      push(cc + '0' + rest)
    }
  }

  // 3. Remove a leading 0 after each plausible country-code length
  for (const ccLen of [1, 2, 3]) {
    if (sanitized.length <= ccLen + 1) continue
    const cc = sanitized.slice(0, ccLen)
    const rest = sanitized.slice(ccLen)
    if (rest.startsWith('0')) {
      push(cc + rest.slice(1))
    }
  }

  return [...seen]
}

/**
 * Returns true when the Meta API error indicates the recipient
 * phone number isn't in the allowed list (sandbox restriction).
 * Detected via error code 131030 or the standard error text.
 */
export function isRecipientNotAllowedError(message: string): boolean {
  return /131030|not in allowed list|not in the allowed list/i.test(message)
}
