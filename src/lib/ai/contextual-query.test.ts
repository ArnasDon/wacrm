import { describe, expect, it } from 'vitest'
import {
  buildContextualSearchQuery,
  detectTopicChange,
  faqLooksRelevant,
  inferConversationSubject,
  isContextDependentFollowUp,
  isStandaloneFaqQuery,
} from './contextual-query'
import type { ChatMessage } from './types'

function thread(
  pairs: Array<[role: 'user' | 'assistant', content: string]>,
): ChatMessage[] {
  return pairs.map(([role, content]) => ({ role, content }))
}

describe('isContextDependentFollowUp', () => {
  it('flags pricing / duration / warranty follow-ups without a subject noun', () => {
    expect(isContextDependentFollowUp('How much does it cost?')).toBe(true)
    expect(isContextDependentFollowUp('what about timeline')).toBe(true)
    expect(isContextDependentFollowUp('is there a warranty?')).toBe(true)
    expect(isContextDependentFollowUp('are you available tomorrow?')).toBe(true)
  })

  it('does not flag a full standalone product question', () => {
    expect(
      isContextDependentFollowUp('Do you provide website development services?'),
    ).toBe(false)
    expect(isContextDependentFollowUp('Do you offer dental implants?')).toBe(
      false,
    )
  })
})

describe('isStandaloneFaqQuery', () => {
  it('rejects follow-ups and greetings', () => {
    expect(isStandaloneFaqQuery('How much does it cost?')).toBe(false)
    expect(isStandaloneFaqQuery('hi')).toBe(false)
  })

  it('accepts clear standalone asks', () => {
    expect(
      isStandaloneFaqQuery('Do you provide WhatsApp chatbot automation?'),
    ).toBe(true)
    expect(isStandaloneFaqQuery('Do you offer dental implants?')).toBe(true)
  })
})

describe('industry-independent subject inference', () => {
  const industries: Array<{ name: string; ask: string; reply: string; followUp: string; expectSubject: RegExp }> = [
    {
      name: 'digital marketing',
      ask: 'Do you run Google Ads campaigns?',
      reply: 'Yes, we manage Google Ads and Meta Ads for lead generation.',
      followUp: 'How much does it cost?',
      expectSubject: /google ads|meta ads|lead generation/i,
    },
    {
      name: 'healthcare',
      ask: 'Do you offer dental implants?',
      reply: 'Yes, we offer dental implant procedures.',
      followUp: 'How much does it cost?',
      expectSubject: /dental implant/i,
    },
    {
      name: 'real estate',
      ask: 'Are there 3BHK apartments available in Indiranagar?',
      reply: 'Yes, we have several 3BHK listings in Indiranagar.',
      followUp: 'What is the price?',
      expectSubject: /3bhk|indiranagar|apartment/i,
    },
    {
      name: 'education',
      ask: 'Do you have a data science certification course?',
      reply: 'Yes, our data science certification runs for 16 weeks.',
      followUp: 'How long does it take?',
      expectSubject: /data science|certification/i,
    },
    {
      name: 'hospitality',
      ask: 'Do you have ocean-view suites for next weekend?',
      reply: 'Yes, ocean-view suites are available next weekend.',
      followUp: 'What is the rate?',
      expectSubject: /ocean|suite/i,
    },
    {
      name: 'retail',
      ask: 'Do you sell wireless noise-cancelling headphones?',
      reply: 'Yes, we stock several wireless noise-cancelling headphones.',
      followUp: 'Is there a warranty?',
      expectSubject: /wireless|noise|headphone/i,
    },
    {
      name: 'automobile',
      ask: 'Do you service hybrid SUVs?',
      reply: 'Yes, our workshop services hybrid SUVs.',
      followUp: 'How much does a service cost?',
      expectSubject: /hybrid|suv/i,
    },
    {
      name: 'manufacturing',
      ask: 'Can you fabricate custom stainless steel brackets?',
      reply: 'Yes, we fabricate custom stainless steel brackets to spec.',
      followUp: 'What is the lead time?',
      expectSubject: /stainless|steel|bracket/i,
    },
  ]

  for (const industry of industries) {
    it(`resolves pricing/aspect follow-ups for ${industry.name}`, () => {
      const messages = thread([
        ['user', industry.ask],
        ['assistant', industry.reply],
        ['user', industry.followUp],
      ])
      const subject = inferConversationSubject(messages)
      expect(subject).toMatch(industry.expectSubject)
      const q = buildContextualSearchQuery(messages)
      expect(q.toLowerCase()).toMatch(industry.expectSubject)
      expect(q.toLowerCase()).toMatch(
        /pric|duration|timeline|warranty|cost|rate|lead/,
      )
    })
  }
})

describe('detectTopicChange', () => {
  it('detects a switch from dental implants to teeth whitening', () => {
    const messages = thread([
      ['user', 'Do you offer dental implants?'],
      ['assistant', 'Yes, we offer dental implant procedures.'],
      ['user', 'Actually I wanted teeth whitening packages'],
    ])
    expect(detectTopicChange(messages)).toBe(true)
    const q = buildContextualSearchQuery(messages)
    expect(q.toLowerCase()).toMatch(/teeth|whitening/)
  })
})

describe('faqLooksRelevant', () => {
  it('requires shared content tokens, not length alone', () => {
    expect(
      faqLooksRelevant(
        'dental implants pricing',
        'Our dental implant packages start after consultation.',
      ),
    ).toBe(true)
    expect(
      faqLooksRelevant(
        'dental implants pricing',
        'We open Monday to Friday and serve coffee in the lobby for visitors waiting for appointments and paperwork.',
      ),
    ).toBe(false)
  })
})

describe('buildContextualSearchQuery purpose fallback', () => {
  it('uses enquiry purpose when history is thin', () => {
    const q = buildContextualSearchQuery(
      [{ role: 'user', content: 'How much does it cost?' }],
      { purpose: 'Website redesign for leads' },
    )
    expect(q.toLowerCase()).toMatch(/website|redesign/)
  })
})
