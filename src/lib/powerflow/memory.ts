// ============================================================
// Power Flow · memoria por contacto ("ficha")
//
// Una ficha por contacto con lo que se sabe de la persona, con los
// mismos campos que el CRM de leads de Daniel (estado, cita, próximo
// contacto, "Ya le dijimos / Nos dijo / Falta"). La IA la lee antes de
// cada respuesta y la actualiza después de contestar con una segunda
// llamada corta que devuelve JSON. Todo es best-effort: si algo falla,
// la conversación sigue igual.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'

import { generateReply } from '@/lib/ai/generate'
import type { AiConfig, ChatMessage } from '@/lib/ai/types'
import { ESTADOS_HUMANOS, PF_ESTADOS, type Ficha, type PfEstado } from './types'

export { PF_ESTADOS, type Ficha, type PfEstado } from './types'

export interface MemoryRow {
  contact_id: string
  account_id: string
  ficha: Ficha
  estado: string | null
  cita_fecha: string | null
  proximo: string | null
  updated_at: string
}

/** Fecha y hora de ahora en Costa Rica, para que la IA calcule fechas. */
export function ahoraCostaRica(): { iso: string; texto: string } {
  const now = new Date()
  const iso = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Costa_Rica',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
  const texto = new Intl.DateTimeFormat('es-CR', {
    timeZone: 'America/Costa_Rica',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(now)
  return { iso, texto }
}

export async function loadMemory(
  db: SupabaseClient,
  contactId: string,
): Promise<MemoryRow | null> {
  const { data } = await db
    .from('pf_contact_memory')
    .select('contact_id, account_id, ficha, estado, cita_fecha, proximo, updated_at')
    .eq('contact_id', contactId)
    .maybeSingle()
  return (data as MemoryRow | null) ?? null
}

/** Texto corto que se agrega al prompt de la IA antes de contestar. */
export function fichaParaPrompt(row: MemoryRow | null): string {
  const f = row?.ficha ?? {}
  const lineas: string[] = []
  const add = (label: string, v: unknown) => {
    if (v === undefined || v === null || v === '') return
    lineas.push(`- ${label}: ${String(v)}`)
  }
  add('Estado', f.estado)
  add('Cómo es (adaptate)', f.estilo)
  add('Meta', f.meta)
  add('Salud', f.salud)
  add('Personas', f.personas)
  add('Viene con', f.acompanante)
  add('Prefiere', f.preferencia)
  if (f.cita_fecha) add('Cita', [f.cita_fecha, f.cita_hora, f.cita_clase].filter(Boolean).join(' · '))
  add('Oferta que ya le dimos', f.oferta)
  add('Lo que la frena', f.objecion)
  add('Ya le dijimos', f.ya_dijimos)
  add('Nos dijo', f.nos_dijo)
  add('Falta', f.falta)
  if (lineas.length === 0) return ''
  return (
    'FICHA DE ESTE CLIENTE (memoria de conversaciones anteriores; usala, ' +
    'no vuelvas a preguntar lo que ya está aquí y no repitas ofertas ya dadas)\n' +
    lineas.join('\n')
  )
}

const INSTRUCCIONES_FICHA = `Sos el asistente que lleva el CRM de On Move Training Center (gimnasio funcional en Costa Rica).
Te paso la ficha actual de un cliente y la conversación de WhatsApp. Devolvé la ficha ACTUALIZADA en JSON, nada más (sin texto alrededor, sin \`\`\`).

Campos (todos opcionales, en español, cortos):
{
  "estado": uno de "Nuevo","Contestado","Agendó","No vino","Vino","Inscrito","No interesado","Enero",
  "nombre": primer nombre si lo dijo,
  "estilo": cómo es al escribir y cómo conviene tratarla, en pocas palabras (por ejemplo "bromista, usa jaja y emojis", "seria y formal, usa usted", "curiosa, pregunta mucho", "tímida o insegura, mensajes cortos", "apurada, respuestas de una palabra"),
  "meta": qué quiere lograr,
  "salud": lesiones o condiciones que contó,
  "personas": cuántas personas vienen (número),
  "acompanante": nombre o relación de quien viene con ella o él,
  "preferencia": mañana/tarde, días que le sirven,
  "cita_fecha": "AAAA-MM-DD" de la primera clase apartada o null,
  "cita_hora": por ejemplo "6 pm",
  "cita_hora24": la misma hora en formato 24 h "HH:MM" (por ejemplo "18:00" o "06:00"); solo si la hora quedó clara (am o pm), si no null,
  "cita_clase": por ejemplo "Upper Body",
  "oferta": promos u ofertas que ya se le dieron,
  "objecion": lo que la frena (precio, horario, nervios...),
  "proximo": "AAAA-MM-DD" del próximo seguimiento recomendado o null,
  "ya_dijimos": una línea con lo que ya le dijimos,
  "nos_dijo": una línea con lo que nos dijo,
  "falta": una línea con el siguiente paso
}

Reglas:
- Mantené lo que ya estaba en la ficha salvo que la conversación lo cambie.
- "Agendó" solo si quedó confirmada una clase con fecha y hora. "Contestado" si ya hubo conversación pero no agendó. "No interesado" o "Enero" solo si lo dijo claro.
- Fechas: calculalas con la fecha de hoy que te doy. Nunca inventes datos que no estén en la conversación.
- "proximo": si agendó, el día de la cita; si no agendó, mañana; si dijo enero, el 5 de enero.`

function limpiarJson(raw: string): string {
  let s = raw.trim()
  s = s.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim()
  const a = s.indexOf('{')
  const b = s.lastIndexOf('}')
  return a >= 0 && b > a ? s.slice(a, b + 1) : s
}

const FECHA = /^\d{4}-\d{2}-\d{2}$/
const HORA24 = /^([01]\d|2[0-3]):[0-5]\d$/

function sanear(nueva: Record<string, unknown>, anterior: Ficha): Ficha {
  const out: Ficha = { ...anterior }
  const str = (v: unknown, max = 300) =>
    typeof v === 'string' ? v.trim().slice(0, max) : undefined
  const keys: (keyof Ficha)[] = [
    'nombre', 'estilo', 'meta', 'salud', 'acompanante', 'preferencia', 'cita_hora',
    'cita_hora24',
    'cita_clase', 'oferta', 'objecion', 'ya_dijimos', 'nos_dijo', 'falta',
  ]
  for (const k of keys) {
    const v = str(nueva[k])
    if (v !== undefined) (out as Record<string, unknown>)[k] = v
  }
  if (typeof nueva.personas === 'number' && nueva.personas > 0 && nueva.personas < 20) {
    out.personas = Math.round(nueva.personas)
  }
  // Hora en 24 h: solo "HH:MM" válida; cualquier otra cosa se descarta.
  if (nueva.cita_hora24 === null) delete out.cita_hora24
  else if (typeof out.cita_hora24 === 'string' && !HORA24.test(out.cita_hora24)) delete out.cita_hora24
  for (const k of ['cita_fecha', 'proximo'] as const) {
    const v = nueva[k]
    if (v === null) out[k] = null
    else if (typeof v === 'string' && FECHA.test(v)) out[k] = v
  }
  const estado = str(nueva.estado, 30)
  if (estado && (PF_ESTADOS as readonly string[]).includes(estado)) {
    // La IA no baja un estado que puso una persona (Vino, Inscrito...).
    if (!(anterior.estado && ESTADOS_HUMANOS.has(anterior.estado))) {
      out.estado = estado as PfEstado
    }
  }
  return out
}

/** Si la persona tiene etiquetas puestas a mano, mandan sobre la IA. */
function estadoPorEtiquetas(tags: string[]): PfEstado | null {
  const t = new Set(tags.map((x) => x.toLocaleLowerCase('es')))
  if (t.has('inscrito')) return 'Inscrito'
  if (t.has('vino')) return 'Vino'
  if (t.has('no interesado')) return 'No interesado'
  if (t.has('enero')) return 'Enero'
  if (t.has('agendó')) return 'Agendó'
  return null
}

export async function saveMemory(
  db: SupabaseClient,
  accountId: string,
  contactId: string,
  ficha: Ficha,
): Promise<void> {
  await db.from('pf_contact_memory').upsert(
    {
      contact_id: contactId,
      account_id: accountId,
      ficha,
      estado: ficha.estado ?? null,
      cita_fecha: ficha.cita_fecha ?? null,
      proximo: ficha.proximo ?? null,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'contact_id' },
  )
}

/**
 * Actualiza la ficha del contacto leyendo la conversación. Nunca lanza.
 */
export async function updateContactMemory(args: {
  db: SupabaseClient
  config: AiConfig
  accountId: string
  contactId: string
  messages: ChatMessage[]
}): Promise<void> {
  const { db, config, accountId, contactId, messages } = args
  try {
    if (messages.length === 0) return
    const previa = await loadMemory(db, contactId)
    const anterior: Ficha = previa?.ficha ?? {}

    const { data: tagRows } = await db
      .from('contact_tags')
      .select('tags(name)')
      .eq('contact_id', contactId)
    const tags = ((tagRows ?? []) as unknown as { tags: { name: string } | null }[])
      .map((r) => r.tags?.name)
      .filter((x): x is string => Boolean(x))

    const hoy = ahoraCostaRica()
    const transcript = messages
      .map((m) => `${m.role === 'user' ? 'Cliente' : 'On Move'}: ${m.content}`)
      .join('\n')
    const pedido =
      `Hoy es ${hoy.texto} (${hoy.iso}).\n` +
      `Etiquetas del contacto: ${tags.length ? tags.join(', ') : 'ninguna'}\n\n` +
      `FICHA ACTUAL:\n${JSON.stringify(anterior)}\n\n` +
      `CONVERSACIÓN (lo más reciente al final):\n${transcript}`

    const { text } = await generateReply({
      config,
      systemPrompt: INSTRUCCIONES_FICHA,
      messages: [{ role: 'user', content: pedido }],
    })
    let parsed: Record<string, unknown>
    try {
      parsed = JSON.parse(limpiarJson(text)) as Record<string, unknown>
    } catch {
      console.warn('[powerflow memory] JSON inválido, se deja la ficha igual')
      return
    }
    const ficha = sanear(parsed, anterior)
    const porTags = estadoPorEtiquetas(tags)
    if (
      porTags &&
      (!(anterior.estado && ESTADOS_HUMANOS.has(anterior.estado)) || ESTADOS_HUMANOS.has(porTags))
    ) {
      ficha.estado = porTags
    }
    if (!ficha.estado) ficha.estado = 'Contestado'
    await saveMemory(db, accountId, contactId, ficha)
  } catch (err) {
    console.warn('[powerflow memory] no se pudo actualizar la ficha:', err)
  }
}
