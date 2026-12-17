import { spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'

// scripts/deploy/backup.sh with doubles of the tools it calls: what counts
// as a finished backup (OPS-006).

let dir: string
const TABLES = ['public accounts', 'public contacts', 'public conversations', 'public messages', 'auth users', 'storage objects']

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'backup-'))
  const tool = (name: string, body: string) => {
    writeFileSync(join(dir, name), `#!/bin/sh\necho "${name} $*" >> "${dir}/calls"\n${body}\n`)
    chmodSync(join(dir, name), 0o755)
  }
  tool('pg_dump', 'for a in "$@"; do case "$a" in --file=*) echo x > "${a#--file=}";; esac; done')
  tool('pg_restore', `cat "${dir}/toc"`)
  tool('rclone', `case "$*" in *"$FAIL_ON"*) [ -n "$FAIL_ON" ] && exit 1;; esac; exit 0`)
  tool('curl', '')
  writeFileSync(join(dir, 'toc'), TABLES.map((table) => `1; 0 1 TABLE DATA ${table} postgres\n`).join(''))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function run(now: string, failOn = '') {
  const result = spawnSync('bash', [join(process.cwd(), 'scripts/deploy/backup.sh')], {
    encoding: 'utf8',
    env: {
      NODE_ENV: 'test', PATH: `${dir}:/usr/bin:/bin`, BACKUP_NOW: now, FAIL_ON: failOn,
      BACKUP_REMOTE: 'dst:b', STORAGE_REMOTE: 'src:', HEARTBEAT_URL: 'https://crm.example.com/api/backup/cron',
      AUTOMATION_CRON_SECRET: 's',
    },
  })
  const calls = readFileSync(join(dir, 'calls'), 'utf8')
  return { ok: result.status === 0, output: result.stdout, reported: calls.includes('curl '), calls }
}
const tiers = (calls: string) => [...calls.matchAll(/rclone copy \S+ dst:b\/postgres\/(\w+)/g)].map(([, tier]) => tier)

it('keeps a daily copy, and a weekly and a monthly one on their day', () => {
  expect(tiers(run('2026-12-16T060000Z').calls)).toEqual(['daily'])
  expect(tiers(run('2026-12-20T060000Z').calls).slice(1)).toEqual(['daily', 'weekly'])
  expect(tiers(run('2027-01-01T060000Z').calls).slice(3)).toEqual(['daily', 'monthly'])
})

it('copies the files of every bucket, keeps what it replaces, and then reports', () => {
  const { ok, output, reported, calls } = run('2026-12-16T060000Z')
  expect({ ok, reported }).toEqual({ ok: true, reported: true })
  expect(output).toContain('BACKUP_OK')
  for (const bucket of ['avatars', 'flow-media', 'chat-media', 'brand-assets']) {
    expect(calls).toContain(`rclone copy --backup-dir dst:b/storage-replaced/2026-12-16T060000Z/${bucket} src:${bucket} dst:b/storage/${bucket}`)
  }
})

it.each(['check', 'storage/chat-media'])('does not report when this fails: %s', (step) => {
  expect(run('2026-12-16T060000Z', step)).toMatchObject({ ok: false, reported: false })
})

it('does not report a dump without the messages', () => {
  writeFileSync(join(dir, 'toc'), '1; 0 1 TABLE DATA public accounts postgres\n')
  expect(run('2026-12-16T060000Z')).toMatchObject({ ok: false, reported: false })
})
