import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CRONS } from './crons'

const API = join(process.cwd(), 'src/app/api')

describe('scheduled jobs', () => {
  it('every route using withCron is watched, with its own method and path', () => {
    const declared = readdirSync(API, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('route.ts'))
      .flatMap((file) => [...readFileSync(join(API, file), 'utf8').matchAll(/export const (GET|POST) = withCron\('([^']+)'/g)]
        .map(([, method, name]) => `${method} /api/${file.replace(/\/route\.ts$/, '')} ${name}`))
    expect(declared.sort()).toEqual(CRONS.map((cron) => `${cron.method} ${cron.path} ${cron.name}`).sort())
  })

  it('the operations guide lists all of them', () => {
    const guide = readFileSync(join(process.cwd(), 'docs/operations/tareas-programadas.md'), 'utf8')
    for (const { method, path, schedule } of CRONS) {
      expect(guide).toContain(`| \`${method} ${path}\` | \`${schedule}\` |`)
    }
  })

  it('a stopped minute job is noticed within five minutes', () => {
    // The watcher looks once a minute.
    for (const cron of CRONS.filter(({ schedule }) => schedule === '* * * * *')) {
      expect(cron.lateAfterMinutes + 1).toBeLessThanOrEqual(5)
    }
  })
})
