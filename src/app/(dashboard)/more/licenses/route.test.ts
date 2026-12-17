// Los avisos de licencia acompañan a lo que se distribuye (LIC-001, LIC-003).
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'

import { buildNotices } from '../../../../../scripts/licenses/generate.mjs'

import { GET } from './route'

const file = (path: string) => readFileSync(join(process.cwd(), path))

describe('avisos de terceros', () => {
  test('el archivo corresponde a lo instalado', () => {
    // Si falla: node scripts/licenses/generate.mjs
    expect(file('THIRD_PARTY_NOTICES.md').toString() === buildNotices(), 'ejecuta node scripts/licenses/generate.mjs').toBe(true)
  })

  test('la aplicación los entrega, con lo que no viene de npm', async () => {
    const response = await GET()
    expect(response.headers.get('Content-Type')).toContain('text/plain')
    const text = await response.text()
    for (const name of ['react', 'recharts', 'pdfjs-dist', '@img/sharp-libvips', 'web-push', 'Inter', 'Tremor', 'shadcn/ui']) {
      expect(text).toMatch(new RegExp(`^- ${name}[ :]`, 'm'))
    }
    for (const license of ['GNU LESSER GENERAL PUBLIC LICENSE', 'Mozilla Public License', 'SIL OPEN FONT LICENSE', 'Apache License']) {
      expect(text).toContain(license)
    }
  })

  test('el codificador de audio va con su licencia y es el del paquete', () => {
    expect(file('public/opus/LICENSE.md')).toEqual(file('node_modules/opus-recorder/LICENSE.md'))
    expect(file('public/opus/encoderWorker.min.js')).toEqual(file('node_modules/opus-recorder/dist/encoderWorker.min.js'))
  })
})
