/**
 * Who a message goes to: a phone number, or the id WhatsApp gives us for
 * someone who hides theirs.
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/business-scoped-user-ids/
 */

import { isValidE164, sanitizePhoneForMeta } from './phone-utils'

/** `PE.1349…` or `PE.ENT.1181…`. Never only digits, so it cannot pass for a number. */
const USER_ID = /^[a-z]{2}\.(ent\.)?[a-z0-9]{1,128}$/i

export function isWhatsAppUserId(value: string | null | undefined): value is string {
  return USER_ID.test(value ?? '')
}

/**
 * What to send a contact's messages to, or null when WhatsApp gives us no way
 * to reach them. The number goes first, because while the business writes to it
 * Meta keeps including it in what the customer sends, but only the number Meta
 * sent with their id: one the team noted down for someone who hides theirs may
 * be a relative's, or a stranger's.
 */
export function sendTarget(
  contact:
    | { phone?: string | null; wa_user_id?: string | null; wa_phone?: string | null }
    | null
    | undefined,
): string | null {
  const phone = sanitizePhoneForMeta(contact?.phone ?? '')
  const userId = contact?.wa_user_id
  if (isWhatsAppUserId(userId) && contact?.wa_phone !== phone) return userId
  return isValidE164(phone) ? phone : isWhatsAppUserId(userId) ? userId : null
}

/** The fields that address a message. With both, Meta would ignore the id. */
export function recipientFields(to: string) {
  return isWhatsAppUserId(to)
    ? { recipient_type: 'individual', recipient: to }
    : { recipient_type: 'individual', to }
}
