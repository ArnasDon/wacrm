import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'

// The worker has to be served from our own origin, so it is a copy. After
// updating opus-recorder, copy dist/encoderWorker.min.js again (SUP-006).
it('the voice note encoder we serve is the one of the installed package', () => {
  const hash = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex')
  const dist = dirname(createRequire(import.meta.url).resolve('opus-recorder'))
  expect(hash(join(process.cwd(), 'public/opus/encoderWorker.min.js'))).toBe(hash(join(dist, 'encoderWorker.min.js')))
})
