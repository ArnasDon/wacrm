import { describe, expect, it } from 'vitest'
import { humanizeTemplateName, splitTemplateBody, templateLanguageLabel } from './display'

describe('humanizeTemplateName', () => {
  it('turns snake_case ids into a sentence and drops the version', () => {
    expect(humanizeTemplateName('jaspers_market_plain_text_v1')).toBe('Jaspers market plain text')
    expect(humanizeTemplateName('hello_world')).toBe('Hello world')
    expect(humanizeTemplateName('Diwali-Offer-V12')).toBe('Diwali offer')
  })
  it('keeps odd names readable', () => {
    expect(humanizeTemplateName('___')).toBe('___')
  })
})

describe('templateLanguageLabel', () => {
  it('names the language and falls back to the code', () => {
    expect(templateLanguageLabel('en_US', 'en')).toMatch(/English/)
    expect(templateLanguageLabel(undefined, 'en')).toBe('')
    expect(templateLanguageLabel('not a code!!', 'en')).toBe('not a code!!')
  })
})

describe('splitTemplateBody', () => {
  it('separates text and blanks in order', () => {
    expect(splitTemplateBody('Hi {{1}}, order {{ 2 }} ships.')).toEqual([
      { kind: 'text', text: 'Hi ' },
      { kind: 'blank', key: '1' },
      { kind: 'text', text: ', order ' },
      { kind: 'blank', key: '2' },
      { kind: 'text', text: ' ships.' },
    ])
  })
  it('handles bodies without blanks and blanks at the edges', () => {
    expect(splitTemplateBody('Plain')).toEqual([{ kind: 'text', text: 'Plain' }])
    expect(splitTemplateBody('{{name}}')).toEqual([{ kind: 'blank', key: 'name' }])
  })
})
