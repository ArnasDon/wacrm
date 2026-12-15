// Power Flow · notas de voz.
//
// El bot no escucha audios. Cuando un cliente manda uno y el bot está a
// cargo de la conversación, se pasa a un humano: se pausa el bot en ese
// chat, se le contesta corto para que no quede en visto y se avisa a
// Daniel para que lo escuche. Nunca lanza.

import type { SupabaseClient } from '@supabase/supabase-js'

import { loadAiConfig } from '@/lib/ai/config'
import { avisarDaniel, linkChat } from './alerta'

export const TEXTO_AUDIO = 'Recibí tu audio 🙌 En un momento te respondo por aquí.'

export async function pasarAudioAHumano(args: {
  db: SupabaseClient
  accountId: string
  conversationId: string
  contactId: string
  userId: string
  sendText: (a: {
    accountId: string
    userId: string
    conversationId: string
    contactId: string
    text: string
  }) => Promise<unknown>
}): Promise<void> {
  const { db, accountId, conversationId, contactId } = args
  try {
    const config = await loadAiConfig(db, accountId)
    if (!config || !config.autoReplyEnabled) return

    const { data: conv } = await db
      .from('conversations')
      .select('assigned_agent_id, ai_autoreply_disabled')
      .eq('id', conversationId)
      .maybeSingle()
    if (!conv) return

    const { data: contacto } = await db
      .from('contacts')
      .select('name')
      .eq('id', contactId)
      .maybeSingle()
    const nombre = ((contacto?.name as string | undefined) ?? '').trim() || 'Un lead'

    // Si ya lo tiene un humano, solo se avisa.
    const yaHumano = Boolean(conv.assigned_agent_id || conv.ai_autoreply_disabled)
    if (!yaHumano) {
      await db
        .from('conversations')
        .update({
          ai_autoreply_disabled: true,
          ai_handoff_summary: 'Mandó una nota de voz: el bot no escucha audios. Escucharlo y contestar.',
        })
        .eq('id', conversationId)
      if (config.handoffAgentId) {
        await db
          .from('conversations')
          .update({ assigned_agent_id: config.handoffAgentId })
          .eq('id', conversationId)
          .is('assigned_agent_id', null)
      }
      await args.sendText({
        accountId,
        userId: args.userId,
        conversationId,
        contactId,
        text: TEXTO_AUDIO,
      })
    }

    await avisarDaniel({
      titulo: 'Nota de voz para escuchar',
      texto: `${nombre} mandó un audio. El bot quedó en pausa en ese chat hasta que lo atiendas.`,
      link: linkChat(conversationId),
    })
  } catch (err) {
    console.error('[powerflow audio] no se pudo pasar a humano:', err)
  }
}
