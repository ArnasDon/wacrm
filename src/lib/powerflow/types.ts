// Power Flow · tipos compartidos (cliente y servidor).

export const PF_ESTADOS = [
  'Nuevo',
  'Contestado',
  'Agendó',
  'No vino',
  'Vino',
  'Inscrito',
  'No interesado',
  'Enero',
] as const
export type PfEstado = (typeof PF_ESTADOS)[number]

/** Estados que solo pone una persona (Rafa o Daniel): la IA no los baja. */
export const ESTADOS_HUMANOS: ReadonlySet<string> = new Set(['No vino', 'Vino', 'Inscrito'])

export interface Ficha {
  estado?: PfEstado
  nombre?: string
  estilo?: string
  meta?: string
  salud?: string
  personas?: number
  acompanante?: string
  preferencia?: string
  cita_fecha?: string | null
  cita_hora?: string
  /** La misma hora en 24 h ("18:00"); la usa el trigger de cita_at. */
  cita_hora24?: string
  cita_clase?: string
  oferta?: string
  objecion?: string
  proximo?: string | null
  ya_dijimos?: string
  nos_dijo?: string
  falta?: string
}

