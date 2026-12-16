import { describe, expect, it } from 'vitest'
import { entailsCommitment, protectedHandoff } from './commercial-policy'

describe('entailsCommitment', () => {
  it.each([
    'El total sería S/ 45.00', 'Cuesta S/.120', 'Son 90 soles', 'Queda en $ 12', 'USD 30 por unidad',
    'Tenemos un descuento del 10 %', 'Hoy hay 15% de descuento', 'Su pedido ya está confirmado',
    'Tu compra quedó registrada', 'Le enviaremos el producto mañana', 'Te lo entregaremos el lunes', 'We will deliver it tomorrow',
  ])('stops "%s"', (text) => expect(entailsCommitment(text)).toBe(true))

  it.each([
    'Anoto minoxidil al 5% en solución de 60 ml', 'Entonces cambio la solicitud de cinco a siete unidades. ¿Es correcto?',
    'Una persona del equipo validará el precio y la entrega.', '¿En qué ciudad lo necesita?', 'La presentación de 500 mg o la de 1 g/5 ml?',
  ])('allows "%s"', (text) => expect(entailsCommitment(text)).toBe(false))
})

describe('protectedHandoff', () => {
  it.each([
    ['¿Puedo tomar esto si estoy embarazada?', 'medical'], ['Tuve una reacción alérgica', 'medical'],
    ['Quiero poner un reclamo', 'complaint'],
    ['Quiero hablar con alguien', 'human_requested'], ['necesito hablar con una vendedora', 'human_requested'],
  ])('%s → %s', (text, reason) => expect(protectedHandoff(text)).toBe(reason))

  it('keeps ordinary quoting with the assistant', () => {
    for (const text of ['Quiero siete unidades en lugar de cinco', 'Me comparte las presentaciones?', 'Gracias, quedo atenta']) {
      expect(protectedHandoff(text)).toBeNull()
    }
  })
})
