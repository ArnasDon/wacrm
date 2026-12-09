import type { SupabaseClient } from '@supabase/supabase-js'

export async function markRegisteredFromInbound(
  db: SupabaseClient,
  configId: string,
  receivedAt: Date = new Date()
): Promise<void> {
  try {
    const { error } = await db
      .from('whatsapp_config')
      .update({
        registered_at: receivedAt.toISOString(),
        status: 'connected',
        last_registration_error: null,
      })
      .eq('id', configId)
      .is('registered_at', null)
    if (error) {
      console.error('[whatsapp] could not mark the number registered from an inbound message:', error.message)
    }
  } catch (err) {
    console.error('[whatsapp] could not mark the number registered from an inbound message:', err)
  }
}
