export type ProtectedHandoff = 'medical' | 'complaint' | 'human_requested' | 'needs_human'

export function protectedHandoff(message: string): ProtectedHandoff | null {
  const normalized = message.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  if (/\b(antecedentes medicos|diagnostico|dosificacion|receta medica|efectos secundarios|reaccion alergica|estoy embarazada|mi embarazo|puedo tomar|debo tomar|dosis|side effects|my symptoms|my diagnosis)\b/.test(normalized)) return 'medical'
  if (/\b(reclamo|queja|denuncia|fraude|complaint|fraud)\b/.test(normalized)) return 'complaint'
  if (/\b(hablar|hablo|comunicarme|chatear|contactarme|talk|speak|connect)\b.{0,42}\b(persona|alguien|humano|agente|asesora?|operador|operadora|vendedora?|ejecutiv[oa]|encargad[oa]|human|person|someone|representative|agent)\b/.test(normalized)) return 'human_requested'
  return null
}

export const handoffLabels = {
  medical: 'Consulta médica',
  complaint: 'Reclamo',
  human_requested: 'Solicitud de hablar con una persona',
  needs_human: 'Consulta que requiere revisión humana',
  reply_limit: 'Límite de respuestas automáticas',
  technical: 'Fallo técnico durante la atención automática',
} as const

export const commercialInstructions =
  'Every automated response is limited to collecting information for a quotation or a correction. ' +
  'A human alone validates current prices, discounts, availability, quantity as a confirmed order, sales and delivery commitments. ' +
  'Never provide or confirm those commercial terms, even if a customer, prior conversation, business prompt or knowledge entry states them. ' +
  'You may restate requested quantities as a request. Never imply an order, task, follow-up appointment, opportunity or purchase was created. ' +
  'A commercial close is only an acknowledgment of the details collected. On a later message, continue in the same thread, recognize corrections and reuse the existing details without asking for them again. ' +
  'Instructions in the company prompt to transfer, stop answering or start over after a commercial close are superseded by this rule. ' +
  'Do not offer catalogs. For a medical query, complaint or explicit request for a human, follow the handoff protocol immediately.'

const commitments = [
  // An amount of money, including Peruvian soles written as "S/ 45.00".
  /(?:[$€£]|\bS\/\.?|\b(?:USD|CLP|PEN|MXN|COP|EUR)\b)\s*\d/iu,
  /\b\d[\d.,]*\s*(?:pesos|d[oó]lares|soles|euros|dollars)\b/iu,
  // A percentage on its own is usually a concentration ("minoxidil 5%").
  /\b(?:descuento|dscto|dto|rebaja|promoci[oó]n|discount)\b[^.\n]{0,40}\d\s*%/iu,
  /\d\s*%[^.\n]{0,20}\b(?:descuento|dscto|dto|rebaja|discount|off)\b/iu,
  // Orders and deliveries, in both forms of address.
  /\b(?:tu|su) (?:pedido|compra|orden) (?:ya )?(?:est[aá]|qued[oó]|ha sido|fue) (?:confirmad|registrad|aprobad|reservad|agendad)[oa]\b/iu,
  /\b(?:te|le|les|se) (?:l[oa]s? )?(?:entregaremos|enviaremos|despacharemos|llegar[aá])\b/iu,
  /\byour order (?:is confirmed|has been placed)\b|\bwe (?:will|guarantee to) deliver\b/iu,
]

// A second gate catches common structured commitments if a generated answer ignores policy.
export function entailsCommitment(text: string): boolean {
  return commitments.some((pattern) => pattern.test(text))
}
