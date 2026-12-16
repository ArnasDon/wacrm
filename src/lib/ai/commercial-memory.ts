import type { SupabaseClient } from '@supabase/supabase-js'
import { protectedHandoff } from './commercial-policy'

export const memoryKinds = ['name', 'product', 'interest', 'preference'] as const
export type MemoryKind = typeof memoryKinds[number]

export function memoryKind(value: unknown): value is MemoryKind {
  return typeof value === 'string' && memoryKinds.some((kind) => kind === value)
}

const sensitive = /(?:[\w.+-]+@[\w.-]+\.[a-z]{2,}|\b(?:rut|dni|iban|cvv|swift|credencial|pasaporte|contrase(?:ñ|n)a|password|pin|secreto|secret|bancari[oa]|bank|tarjeta|card|cuenta corriente|clave|access token|hiv|vih|diabetes|embaraz[oa]|hipertensi[oó]n|cancer|cáncer|alergia|enfermedad|historial m[eé]dico|tratamiento|diagn[oó]stico|receta|medicaci[oó]n)\b|(?:\+?\d[\s.()-]*){6,}|https?:\/\/)/iu

export function isSafeMemoryValue(kind: MemoryKind, value: string): boolean {
  if (!value.trim() || value.length > 120 || sensitive.test(value) || protectedHandoff(value)) return false
  if (kind === 'name') return /^[\p{L}\p{M}]+(?:[ '-][\p{L}\p{M}]+){0,4}$/u.test(value)
  return /^[\p{L}\p{M}][\p{L}\p{M} /,'-]{1,119}$/u.test(value) &&
    !/\b(?:precio|descuento|cantidad|entrega|entregar|confirmad[oa]|price|discount|quantity|delivery|units|unidades)\b/iu.test(value)
}

export function isScrubbedLearning(text: string, contactName?: string | null): boolean {
  const comparable = (value: string) => value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').trim()
  const name = comparable(contactName ?? '')
  const mentionsContact = name.length >= 3 && comparable(text).includes(name)
  return !sensitive.test(text) && !mentionsContact && protectedHandoff(text) !== 'medical'
}

export async function loadContactMemory(db: SupabaseClient, accountId: string, contactId: string): Promise<string[]> {
  const { data, error } = await db.from('ai_contact_memory')
    .select('kind, value').eq('account_id', accountId).eq('contact_id', contactId)
    .not('value', 'is', null).gt('expires_at', new Date().toISOString())
  if (error) return []
  return (data ?? []).map(({ kind, value }) => `${kind}: ${JSON.stringify(value)}`)
}

export function validatedCandidates(
  candidates: { kind: string; value: string }[],
  latestCustomerText: string,
): Partial<Record<MemoryKind, string>> {
  if (sensitive.test(latestCustomerText) || protectedHandoff(latestCustomerText) === 'medical') return {}
  const facts: Partial<Record<MemoryKind, string>> = {}
  for (const { kind, value } of candidates) {
    if (memoryKind(kind) && isSafeMemoryValue(kind, value) &&
      latestCustomerText.toLocaleLowerCase().includes(value.toLocaleLowerCase())) facts[kind] = value
  }
  return facts
}
