// Un trabajo sin registrar se queda en la cola para siempre y nadie lo ve. Cada
// módulo se registra al importarse: aquí se importa solo lo que importa el cron.
import { expect, test } from 'vitest'

import './handlers'
import { registeredHandlers } from './registry'

const EXPECTED = [
  'attribution.image',
  'campaign.send',
  'message.save',
  'storage.delete',
  'webhook.deliver',
  'whatsapp.call',
  'whatsapp.delivery',
  'whatsapp.message',
  'whatsapp.status',
  'whatsapp.template',
  'whatsapp.turn',
]

test('el cron atiende todas las clases de trabajo que se encolan', () => {
  expect([...registeredHandlers().keys()].sort()).toEqual(EXPECTED)
})
