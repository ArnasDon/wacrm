// Every module that calls `registerHandler`. Importing this file is what makes
// its jobs runnable: one line per module.
import '@/lib/attribution/ad-image'
import '@/lib/storage/delete-media'
import '@/lib/webhooks/deliver'
import '@/lib/whatsapp/broadcast-core'
import '@/lib/whatsapp/send-message-common'
import '@/lib/whatsapp/webhook-processing-intake'
