// ============================================================
// Power Flow · recordatorios de la clase de prueba
//
// Un cron (cada 10 minutos) revisa las citas que vienen y manda:
//   1. El día antes, entre 6 y 9 pm (hora de Costa Rica).
//   2. 1 hora antes, solo si la clase es a las 8 am o después
//      (no se le escribe a nadie a las 4 am por una clase de 5 am).
// Cada recordatorio lleva botones "Sí, ahí estaré" / "Necesito cambiarla".
//
// Dentro de la ventana de 24 h de WhatsApp se mandan botones normales.
// Fuera de la ventana solo se puede con una plantilla aprobada
// (PF_PLANTILLA_RECORDATORIO, por defecto "recordatorio_clase"); si no
// hay plantilla aprobada, no se manda y se avisa a Daniel.
//
// Las decisiones (qué mandar y cuándo) son funciones puras con pruebas;
// el envío vive en `procesarRecordatorios`.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'

import { avisarDaniel, linkChat } from './alerta'

/** Costa Rica no tiene horario de verano: siempre UTC-6. */
const CR_OFFSET_MS = -6 * 60 * 60 * 1000
const HORA = 60 * 60 * 1000
const MIN = 60 * 1000

export const BOTON_CONFIRMA = { id: 'pf_confirma', title: 'Sí, ahí estaré' }
export const BOTON_REAGENDAR = { id: 'pf_reagendar', title: 'Necesito cambiarla' }

export const UBICACION_DEFAULT = 'https://maps.app.goo.gl/HrhULSLtEZCwsxQr7'

export type TipoRecordatorio = 'dia_antes' | 'hora_antes'

export interface CitaParaRecordar {
  cita_at: string
  estado: string | null
  rec_dia_antes_at: string | null
  rec_hora_antes_at: string | null
  confirmacion: string | null
}

/** Partes de una fecha en hora de Costa Rica. */
export function partesCR(d: Date): {
  y: number
  m: number
  d: number
  h: number
  min: number
  dow: number
} {
  const x = new Date(d.getTime() + CR_OFFSET_MS)
  return {
    y: x.getUTCFullYear(),
    m: x.getUTCMonth() + 1,
    d: x.getUTCDate(),
    h: x.getUTCHours(),
    min: x.getUTCMinutes(),
    dow: x.getUTCDay(),
  }
}

/** Instante (UTC) de una hora local de Costa Rica en el día de `base`, corrido `dias`. */
function horaCR(base: Date, dias: number, hora: number): Date {
  const p = partesCR(base)
  return new Date(Date.UTC(p.y, p.m - 1, p.d + dias, hora, 0, 0) - CR_OFFSET_MS)
}

/**
 * Qué recordatorio toca mandar ahora para una cita, o null.
 * `ultimaActividad`: último mensaje del cliente (para no interrumpir
 * una conversación que está pasando en este momento).
 */
export function recordatorioPendiente(
  cita: CitaParaRecordar,
  ahora: Date,
  ultimaActividad: Date | null,
): TipoRecordatorio | null {
  if (cita.estado !== 'Agendó') return null
  if (cita.confirmacion === 'reagendar') return null
  const at = new Date(cita.cita_at)
  if (Number.isNaN(at.getTime())) return null
  const falta = at.getTime() - ahora.getTime()
  if (falta <= 0) return null

  // Si la persona está escribiendo ahora mismo, se espera al siguiente turno.
  const conversando =
    ultimaActividad !== null && ahora.getTime() - ultimaActividad.getTime() < 20 * MIN

  // 1 hora antes: clases de 8 am en adelante, entre 75 y 30 minutos antes.
  const horaClase = partesCR(at).h
  if (
    !cita.rec_hora_antes_at &&
    horaClase >= 8 &&
    falta <= 75 * MIN &&
    falta > 30 * MIN
  ) {
    return conversando ? null : 'hora_antes'
  }

  // El día antes, de 6 a 9 pm, y solo si faltan más de 3 horas.
  if (!cita.rec_dia_antes_at && falta > 3 * HORA) {
    const inicio = horaCR(at, -1, 18)
    const fin = horaCR(at, -1, 21)
    if (ahora >= inicio && ahora < fin) {
      // Si acaba de agendar (habló hace menos de 2 horas), no hace falta.
      const recien =
        ultimaActividad !== null && ahora.getTime() - ultimaActividad.getTime() < 2 * HORA
      if (recien) return null
      return 'dia_antes'
    }
  }
  return null
}

const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
const MESES = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
]

/** "martes 15 de diciembre" */
export function fechaLarga(d: Date): string {
  const p = partesCR(d)
  return `${DIAS[p.dow]} ${p.d} de ${MESES[p.m - 1]}`
}

/** "6 pm", "6:30 am" */
export function horaCorta(d: Date): string {
  const p = partesCR(d)
  const h12 = p.h % 12 === 0 ? 12 : p.h % 12
  const suf = p.h < 12 ? 'am' : 'pm'
  return p.min === 0 ? `${h12} ${suf}` : `${h12}:${String(p.min).padStart(2, '0')} ${suf}`
}

/** Texto del recordatorio (el tono del guion: vos, una pregunta al final). */
export function textoRecordatorio(
  tipo: TipoRecordatorio,
  nombre: string,
  citaAt: Date,
  ubicacion: string,
): string {
  const saludo = nombre ? `Hola ${nombre}!` : 'Hola!'
  if (tipo === 'dia_antes') {
    return (
      `${saludo} Te esperamos mañana ${fechaLarga(citaAt)} a las ${horaCorta(citaAt)} ` +
      `para tu clase de prueba en On Move 💪 Traé agua y ropa cómoda.\n` +
      `Ubicación: ${ubicacion}\n` +
      `Me confirmás si venís?`
    )
  }
  return (
    `${saludo} Tu clase en On Move es hoy a las ${horaCorta(citaAt)} 🔥 ` +
    `Te esperamos. Me confirmás si venís?`
  )
}

/** Respuestas a los botones (también acepta el texto del botón de la plantilla). */
export function respuestaBoton(replyId: string): 'confirmada' | 'reagendar' | null {
  const x = replyId.trim().toLocaleLowerCase('es')
  if (x === BOTON_CONFIRMA.id || x === BOTON_CONFIRMA.title.toLocaleLowerCase('es')) {
    return 'confirmada'
  }
  if (x === BOTON_REAGENDAR.id || x === BOTON_REAGENDAR.title.toLocaleLowerCase('es')) {
    return 'reagendar'
  }
  return null
}

// ------------------------------------------------------------
// Envío (servidor)
// ------------------------------------------------------------

interface FilaCita {
  contact_id: string
  account_id: string
  ficha: { nombre?: string } | null
  estado: string | null
  cita_at: string
  rec_dia_antes_at: string | null
  rec_hora_antes_at: string | null
  confirmacion: string | null
}

export interface Resultado {
  revisadas: number
  enviadas: number
  omitidas: { contact_id: string; motivo: string }[]
}

type Senders = {
  sendButtons: (a: {
    accountId: string
    userId: string
    conversationId: string
    contactId: string
    bodyText: string
    buttons: { id: string; title: string }[]
  }) => Promise<unknown>
  sendTemplate: (a: {
    accountId: string
    userId: string
    conversationId: string
    contactId: string
    templateName: string
    language?: string
    params?: string[]
  }) => Promise<unknown>
}

export async function procesarRecordatorios(
  db: SupabaseClient,
  senders: Senders,
  ahora: Date = new Date(),
): Promise<Resultado> {
  const res: Resultado = { revisadas: 0, enviadas: 0, omitidas: [] }
  const desde = new Date(ahora.getTime()).toISOString()
  const hasta = new Date(ahora.getTime() + 30 * HORA).toISOString()

  const { data, error } = await db
    .from('pf_contact_memory')
    .select(
      'contact_id, account_id, ficha, estado, cita_at, rec_dia_antes_at, rec_hora_antes_at, confirmacion',
    )
    .gte('cita_at', desde)
    .lte('cita_at', hasta)
    .eq('estado', 'Agendó')
    .limit(200)
  if (error) throw error

  const plantilla = process.env.PF_PLANTILLA_RECORDATORIO || 'recordatorio_clase'
  const ubicacion = process.env.PF_UBICACION_URL || UBICACION_DEFAULT

  for (const fila of (data ?? []) as FilaCita[]) {
    res.revisadas++
    const { data: conv } = await db
      .from('conversations')
      .select('id, last_inbound_at, assigned_agent_id')
      .eq('account_id', fila.account_id)
      .eq('contact_id', fila.contact_id)
      .order('last_inbound_at', { ascending: false, nullsFirst: false })
      .limit(1)
      .maybeSingle()
    if (!conv) {
      res.omitidas.push({ contact_id: fila.contact_id, motivo: 'sin conversación' })
      continue
    }
    const ultima = conv.last_inbound_at ? new Date(conv.last_inbound_at) : null
    const tipo = recordatorioPendiente(fila, ahora, ultima)
    if (!tipo) continue

    // Marca primero (evita mandar dos veces si dos crons se cruzan).
    const col = tipo === 'dia_antes' ? 'rec_dia_antes_at' : 'rec_hora_antes_at'
    const { data: claimed } = await db
      .from('pf_contact_memory')
      .update({ [col]: ahora.toISOString() })
      .eq('contact_id', fila.contact_id)
      .is(col, null)
      .select('contact_id')
    if (!claimed || claimed.length === 0) continue

    const { data: wa } = await db
      .from('whatsapp_config')
      .select('user_id')
      .eq('account_id', fila.account_id)
      .maybeSingle()
    const userId = (wa?.user_id as string | undefined) ?? ''
    const citaAt = new Date(fila.cita_at)
    const nombre = (fila.ficha?.nombre ?? '').trim()
    const ventanaAbierta = ultima !== null && ahora.getTime() - ultima.getTime() < 23.5 * HORA
    const base = {
      accountId: fila.account_id,
      userId,
      conversationId: conv.id as string,
      contactId: fila.contact_id,
    }

    try {
      if (ventanaAbierta) {
        await senders.sendButtons({
          ...base,
          bodyText: textoRecordatorio(tipo, nombre, citaAt, ubicacion),
          buttons: [BOTON_CONFIRMA, BOTON_REAGENDAR],
        })
      } else {
        const { data: tpl } = await db
          .from('message_templates')
          .select('name, language, status')
          .eq('account_id', fila.account_id)
          .eq('name', plantilla)
          .eq('status', 'APPROVED')
          .limit(1)
          .maybeSingle()
        if (!tpl) {
          await nota(db, fila.contact_id, `${tipo}: ventana cerrada y sin plantilla aprobada`)
          res.omitidas.push({ contact_id: fila.contact_id, motivo: 'sin plantilla' })
          await avisarDaniel({
            titulo: 'Recordatorio sin mandar',
            texto: `${nombre || 'Un lead'} tiene clase ${fechaLarga(citaAt)} a las ${horaCorta(citaAt)} y no se le pudo mandar el recordatorio (pasaron más de 24 h desde su último mensaje y no hay plantilla aprobada).`,
            link: linkChat(conv.id as string),
          })
          continue
        }
        await senders.sendTemplate({
          ...base,
          templateName: tpl.name as string,
          language: (tpl.language as string) || 'es_MX',
          params: [nombre || 'qué tal', `${fechaLarga(citaAt)} a las ${horaCorta(citaAt)}`],
        })
      }
      res.enviadas++
    } catch (err) {
      // No se mandó: se libera la marca para reintentar en el próximo turno.
      await db.from('pf_contact_memory').update({ [col]: null }).eq('contact_id', fila.contact_id)
      await nota(db, fila.contact_id, `${tipo}: error al mandar`)
      res.omitidas.push({ contact_id: fila.contact_id, motivo: 'error al mandar' })
      console.error('[powerflow recordatorios] envío falló:', err)
    }
  }
  return res
}

async function nota(db: SupabaseClient, contactId: string, texto: string): Promise<void> {
  await db.from('pf_contact_memory').update({ rec_nota: texto }).eq('contact_id', contactId)
}

/**
 * El cliente tocó un botón del recordatorio: se guarda la confirmación y
 * se contesta corto. Devuelve true si el botón era de Power Flow.
 */
export async function manejarBotonRecordatorio(args: {
  db: SupabaseClient
  replyId: string
  accountId: string
  contactId: string
  conversationId: string
  userId: string
  sendText: (a: {
    accountId: string
    userId: string
    conversationId: string
    contactId: string
    text: string
  }) => Promise<unknown>
}): Promise<boolean> {
  const tipo = respuestaBoton(args.replyId)
  if (!tipo) return false
  const { db } = args
  try {
    await db
      .from('pf_contact_memory')
      .update({ confirmacion: tipo, confirmacion_at: new Date().toISOString() })
      .eq('contact_id', args.contactId)
    const texto =
      tipo === 'confirmada'
        ? 'Listo, te esperamos! 🙌'
        : 'Con gusto la cambiamos 🙌 Qué día y hora te queda mejor?'
    await args.sendText({
      accountId: args.accountId,
      userId: args.userId,
      conversationId: args.conversationId,
      contactId: args.contactId,
      text: texto,
    })
    if (tipo === 'reagendar') {
      const { data } = await db
        .from('pf_contact_memory')
        .select('ficha')
        .eq('contact_id', args.contactId)
        .maybeSingle()
      const nombre = ((data?.ficha as { nombre?: string } | null)?.nombre ?? '').trim()
      await avisarDaniel({
        titulo: 'Quiere cambiar su clase',
        texto: `${nombre || 'Un lead'} tocó "Necesito cambiarla". El bot le preguntó qué día y hora le sirve.`,
        link: linkChat(args.conversationId),
      })
    }
  } catch (err) {
    console.error('[powerflow recordatorios] botón falló:', err)
  }
  return true
}
