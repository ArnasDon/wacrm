import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'

import { supabaseAdmin } from '@/lib/automations/admin-client'
import { engineSendTemplate } from '@/lib/automations/meta-send'
import { engineSendInteractiveButtons } from '@/lib/flows/meta-send'
import { procesarRecordatorios } from '@/lib/powerflow/recordatorios'

/**
 * Power Flow · recordatorios de la clase de prueba (el día antes y 1 hora
 * antes, con botones de confirmación). Se llama cada 10 minutos desde un
 * cron externo (pg_cron de Supabase o un pinger) con el mismo secreto de
 * las automatizaciones (o PF_CRON_SECRET) en el encabezado `x-cron-secret`.
 */
export async function GET(request: Request) {
  // Acepta su propio secreto (PF_CRON_SECRET, el que usa pg_cron) o el de
  // las automatizaciones.
  const secretos = [process.env.PF_CRON_SECRET, process.env.AUTOMATION_CRON_SECRET].filter(
    (x): x is string => Boolean(x),
  )
  if (secretos.length === 0) {
    return NextResponse.json({ error: 'cron not configured' }, { status: 503 })
  }
  const supplied = Buffer.from(request.headers.get('x-cron-secret') ?? '')
  const ok = secretos.some((s) => {
    const b = Buffer.from(s)
    return b.length === supplied.length && timingSafeEqual(b, supplied)
  })
  if (!ok) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const res = await procesarRecordatorios(supabaseAdmin(), {
      sendButtons: engineSendInteractiveButtons,
      sendTemplate: engineSendTemplate,
    })
    return NextResponse.json(res)
  } catch (err) {
    console.error('[powerflow recordatorios] cron falló:', err)
    return NextResponse.json({ error: 'failed' }, { status: 500 })
  }
}
