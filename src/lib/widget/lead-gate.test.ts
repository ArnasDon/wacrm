import { describe, expect, it } from 'vitest'
import {
  evaluateLeadGate,
  extractPurposeFromText,
  leadGateAsk,
  leadGateContinueAfterForm,
  leadGatePromptBlock,
} from './lead-gate'

describe('lead gate', () => {
  it('requires name + phone + email for identityReady', () => {
    expect(evaluateLeadGate({ email: 'a@b.com' }).identityReady).toBe(false)
    expect(
      evaluateLeadGate({ name: 'Kavya', email: 'a@b.com' }).identityReady,
    ).toBe(false)
    expect(
      evaluateLeadGate({ name: 'Kavya', phone: '+919811122233' }).identityReady,
    ).toBe(false)
    expect(
      evaluateLeadGate({
        name: 'Kavya',
        phone: '+919811122233',
        email: 'a@b.com',
      }).identityReady,
    ).toBe(true)
  })

  it('ignores placeholder website visitor name', () => {
    expect(
      evaluateLeadGate({
        name: 'Website Visitor',
        phone: '+919811122233',
        email: 'a@b.com',
      }).identityReady,
    ).toBe(false)
  })

  it('gives a natural ack pointing at the form', () => {
    const ask = leadGateAsk(evaluateLeadGate({}), 'i need a website designing services')
    expect(ask).toMatch(/Sure/i)
    expect(ask).toMatch(/form below/i)
    expect(ask).toMatch(/full name/i)
    expect(ask).not.toMatch(/please share your name, phone/i)
  })

  it('extracts purpose from service intent phrases', () => {
    expect(extractPurposeFromText('Website & App Development')).toMatch(
      /Website/i,
    )
    expect(extractPurposeFromText('I need a WhatsApp chatbot')).toMatch(
      /WhatsApp chatbot/i,
    )
  })

  it('builds prompt block that points to the form until identity ready', () => {
    const block = leadGatePromptBlock(evaluateLeadGate({}))
    expect(block).toMatch(/contact form pending/i)
    expect(block).toMatch(/Do NOT ask them to type name/i)
    const ready = leadGatePromptBlock(
      evaluateLeadGate({
        name: 'Rohan',
        email: 'r@x.com',
        phone: '+919811122233',
        purpose: 'chatbot',
      }),
    )
    expect(ready).toMatch(/Rohan/)
    expect(ready).toMatch(/do NOT restart/i)
    expect(ready).toMatch(/Do NOT open with Thanks/i)
    expect(ready).not.toMatch(/Thank them briefly/i)
  })

  it('continues from the initial website ask after the form', () => {
    const msg = leadGateContinueAfterForm(
      'Manohar Dani',
      null,
      'i need a website designing services',
    )
    expect(msg).toMatch(/Manohar Dani/)
    expect(msg).toMatch(/website/i)
    expect(msg).not.toMatch(/How can we help you today/i)
    expect(msg).toMatch(/new website|redesign/i)
  })

  it('welcome-back copy when the lead returned', () => {
    const msg = leadGateContinueAfterForm(
      'Manohar Dani',
      null,
      'AI Chatbots & WhatsApp Automation',
      { returned: true },
    )
    expect(msg).toMatch(/Welcome back/i)
    expect(msg).toMatch(/chatbot|automation/i)
  })
})
