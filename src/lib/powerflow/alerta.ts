// Power Flow · avisos a Daniel en el celular.
//
// Manda un aviso corto a la URL de PF_ALERTA_URL (por ejemplo un tema de
// ntfy.sh: https://ntfy.sh/<tema-secreto>; la app ntfy lo muestra como
// notificación). Si no está configurada, solo deja el aviso en el log.
// Nunca lanza: un aviso que falla no puede tumbar una respuesta.

export async function avisarDaniel(args: {
  titulo: string
  texto: string
  /** Link al chat en el CRM, si se tiene. */
  link?: string
}): Promise<void> {
  const url = process.env.PF_ALERTA_URL
  const linea = `[powerflow alerta] ${args.titulo}: ${args.texto}`
  if (!url) {
    console.info(linea)
    return
  }
  try {
    const headers: Record<string, string> = {
      'Content-Type': 'text/plain; charset=utf-8',
      // ntfy toma el título y el link de estos encabezados (ASCII).
      Title: soloAscii(args.titulo),
    }
    if (args.link) headers.Click = args.link
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 5000)
    try {
      await fetch(url, { method: 'POST', headers, body: args.texto, signal: ctrl.signal })
    } finally {
      clearTimeout(timer)
    }
  } catch (err) {
    console.warn('[powerflow alerta] no se pudo avisar:', err, linea)
  }
}

/** Los encabezados HTTP solo aceptan ASCII: quita tildes y emojis. */
export function soloAscii(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\x20-\x7E]/g, '')
    .trim()
}

/** Link al chat en el CRM (si NEXT_PUBLIC_SITE_URL o APP_URL existe). */
export function linkChat(conversationId: string): string | undefined {
  const base = process.env.NEXT_PUBLIC_SITE_URL || process.env.APP_URL
  if (!base) return undefined
  return `${base.replace(/\/$/, '')}/inbox?c=${conversationId}`
}
