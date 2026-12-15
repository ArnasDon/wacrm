import { describe, expect, it } from 'vitest'

import { soloAscii } from './alerta'
import {
  fechaLarga,
  horaCorta,
  recordatorioPendiente,
  respuestaBoton,
  textoRecordatorio,
  type CitaParaRecordar,
} from './recordatorios'

// Hora de Costa Rica (UTC-6) → Date.
const cr = (iso: string) => new Date(`${iso}-06:00`)

function cita(over: Partial<CitaParaRecordar> = {}): CitaParaRecordar {
  return {
    cita_at: cr('2026-12-15T18:00:00').toISOString(),
    estado: 'Agendó',
    rec_dia_antes_at: null,
    rec_hora_antes_at: null,
    confirmacion: null,
    ...over,
  }
}

describe('recordatorioPendiente', () => {
  it('manda el del día antes entre 6 y 9 pm', () => {
    expect(recordatorioPendiente(cita(), cr('2026-12-14T18:10:00'), null)).toBe('dia_antes')
    expect(recordatorioPendiente(cita(), cr('2026-12-14T20:50:00'), null)).toBe('dia_antes')
  })

  it('no manda el del día antes fuera de 6 a 9 pm', () => {
    expect(recordatorioPendiente(cita(), cr('2026-12-14T17:50:00'), null)).toBeNull()
    expect(recordatorioPendiente(cita(), cr('2026-12-14T21:05:00'), null)).toBeNull()
  })

  it('no lo manda si acaba de hablar (agendó hace menos de 2 horas)', () => {
    const ahora = cr('2026-12-14T19:00:00')
    expect(recordatorioPendiente(cita(), ahora, cr('2026-12-14T18:30:00'))).toBeNull()
    expect(recordatorioPendiente(cita(), ahora, cr('2026-12-14T15:00:00'))).toBe('dia_antes')
  })

  it('no repite el del día antes', () => {
    const c = cita({ rec_dia_antes_at: cr('2026-12-14T18:00:00').toISOString() })
    expect(recordatorioPendiente(c, cr('2026-12-14T19:00:00'), null)).toBeNull()
  })

  it('manda el de 1 hora antes entre 75 y 30 minutos antes', () => {
    expect(recordatorioPendiente(cita(), cr('2026-12-15T16:50:00'), null)).toBe('hora_antes')
    expect(recordatorioPendiente(cita(), cr('2026-12-15T17:20:00'), null)).toBe('hora_antes')
    expect(recordatorioPendiente(cita(), cr('2026-12-15T16:30:00'), null)).toBeNull()
    expect(recordatorioPendiente(cita(), cr('2026-12-15T17:40:00'), null)).toBeNull()
  })

  it('no escribe de madrugada: clases antes de las 8 am no llevan el de 1 hora antes', () => {
    const temprano = cita({ cita_at: cr('2026-12-15T05:00:00').toISOString() })
    expect(recordatorioPendiente(temprano, cr('2026-12-15T04:00:00'), null)).toBeNull()
    // pero sí el del día antes
    expect(recordatorioPendiente(temprano, cr('2026-12-14T19:00:00'), null)).toBe('dia_antes')
  })

  it('las 8 am sí llevan el de 1 hora antes', () => {
    const ocho = cita({ cita_at: cr('2026-12-15T08:00:00').toISOString() })
    expect(recordatorioPendiente(ocho, cr('2026-12-15T07:00:00'), null)).toBe('hora_antes')
  })

  it('espera si la persona está escribiendo en este momento', () => {
    const ahora = cr('2026-12-15T17:00:00')
    expect(recordatorioPendiente(cita(), ahora, cr('2026-12-15T16:55:00'))).toBeNull()
  })

  it('no manda nada si no está agendado, si pidió cambiarla o si ya pasó', () => {
    const ahora = cr('2026-12-14T19:00:00')
    expect(recordatorioPendiente(cita({ estado: 'Contestado' }), ahora, null)).toBeNull()
    expect(recordatorioPendiente(cita({ confirmacion: 'reagendar' }), ahora, null)).toBeNull()
    expect(recordatorioPendiente(cita(), cr('2026-12-15T18:30:00'), null)).toBeNull()
  })

  it('una clase el mismo día de la reserva no lleva el del día antes', () => {
    // Agendó hoy a las 10 am para hoy a las 6 pm: solo el de 1 hora antes.
    expect(recordatorioPendiente(cita(), cr('2026-12-15T12:00:00'), null)).toBeNull()
  })
})

describe('textos', () => {
  it('escribe la fecha y la hora completas, en hora de Costa Rica', () => {
    expect(fechaLarga(cr('2026-12-15T18:00:00'))).toBe('martes 15 de diciembre')
    expect(horaCorta(cr('2026-12-15T18:00:00'))).toBe('6 pm')
    expect(horaCorta(cr('2026-12-15T06:30:00'))).toBe('6:30 am')
    expect(horaCorta(cr('2026-12-15T12:00:00'))).toBe('12 pm')
  })

  it('cumple el tono: sin ¿ ni ¡ y una sola pregunta al final', () => {
    for (const tipo of ['dia_antes', 'hora_antes'] as const) {
      const t = textoRecordatorio(tipo, 'Fanny', cr('2026-12-15T18:00:00'), 'https://maps.app.goo.gl/x')
      expect(t).not.toMatch(/[¿¡]/)
      expect((t.match(/\?/g) ?? []).length).toBe(1)
      expect(t.trim().endsWith('?')).toBe(true)
      expect(t).toContain('Fanny')
    }
  })

  it('sin nombre saluda igual', () => {
    expect(textoRecordatorio('hora_antes', '', cr('2026-12-15T18:00:00'), 'x')).toMatch(/^Hola! /)
  })
})

describe('respuestaBoton', () => {
  it('reconoce el id y el texto del botón (plantillas mandan el texto)', () => {
    expect(respuestaBoton('pf_confirma')).toBe('confirmada')
    expect(respuestaBoton('Sí, ahí estaré')).toBe('confirmada')
    expect(respuestaBoton('pf_reagendar')).toBe('reagendar')
    expect(respuestaBoton('necesito cambiarla')).toBe('reagendar')
    expect(respuestaBoton('otra cosa')).toBeNull()
  })
})

describe('soloAscii', () => {
  it('limpia tildes y emojis para los encabezados', () => {
    expect(soloAscii('Nota de voz 🎤 para escuchar ñ')).toBe('Nota de voz  para escuchar n')
  })
})
