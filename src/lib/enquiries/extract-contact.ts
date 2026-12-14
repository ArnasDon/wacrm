/**
 * Best-effort extraction of contact fields from free-text visitor messages.
 * Conservative: only clear email/phone patterns; names when explicitly labeled.
 */

const EMAIL_RE =
  /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/
const PHONE_RE =
  /(?:\+|00)?[\d][\d\s().-]{7,}\d/
const NAME_RE =
  /(?:(?:my name is|i am|i'm|this is|name\s*[:=]\s*)\s*)([A-Za-z][A-Za-z .'-]{1,60})/i

export interface ExtractedContact {
  email?: string
  phone?: string
  name?: string
}

export function extractContactFromText(text: string): ExtractedContact {
  const out: ExtractedContact = {}
  const email = text.match(EMAIL_RE)?.[0]
  if (email) out.email = email.toLowerCase()

  const phoneRaw = text.match(PHONE_RE)?.[0]
  if (phoneRaw) {
    const digits = phoneRaw.replace(/\D/g, '')
    if (digits.length >= 8 && digits.length <= 15) {
      out.phone = phoneRaw.trim()
    }
  }

  const name = text.match(NAME_RE)?.[1]?.trim()
  if (name && name.length >= 2) {
    // Avoid treating "I am interested" etc. as a name.
    const lowered = name.toLowerCase()
    if (
      !/^(interested|looking|need|want|here|from|the|a|an)\b/.test(lowered)
    ) {
      out.name = name.replace(/[.,;:!?]+$/, '').trim()
    }
  }

  return out
}

/** Enough identity to open an enquiry record (reachable contact). */
export function hasUsableContact(fields: {
  name?: string | null
  email?: string | null
  phone?: string | null
}): boolean {
  const email = !!fields.email?.trim()
  const phone = !!fields.phone?.trim()
  return email || phone
}
