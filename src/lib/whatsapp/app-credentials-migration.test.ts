import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const migrationsDir = join(process.cwd(), 'supabase', 'migrations')
const migrationName = readdirSync(migrationsDir).find((name) => name.endsWith('_whatsapp_config_app_credentials.sql'))
const sql = migrationName ? readFileSync(join(migrationsDir, migrationName), 'utf8') : ''

describe('whatsapp_config app credentials migration', () => {
  it('exists', () => {
    expect(migrationName).toBeDefined()
  })

  it('adds nullable app_id and app_secret columns idempotently', () => {
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS app_id TEXT;/)
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS app_secret TEXT;/)
    expect(sql).not.toMatch(/app_(id|secret) TEXT NOT NULL/i)
  })

  it('keeps app_id to Meta digits so it can go into a Graph URL', () => {
    expect(sql).toMatch(/CHECK \(app_id IS NULL OR app_id ~ '\^\[0-9\]\{1,32\}\$'\)/)
  })

  it('indexes waba_id for the webhook lookup', () => {
    expect(sql).toMatch(/CREATE INDEX IF NOT EXISTS \w+ ON whatsapp_config \(waba_id\)/)
  })

  it('keeps every write to whatsapp_config on the server, except the media switch', () => {
    expect(sql).toMatch(/REVOKE INSERT, UPDATE ON whatsapp_config FROM anon, authenticated;/)
    expect(sql).toMatch(/GRANT UPDATE \(mirror_inbound_media\) ON whatsapp_config TO authenticated;/)
    expect(sql).not.toMatch(/GRANT (INSERT|UPDATE)\s+ON whatsapp_config/i)
    expect(sql).not.toMatch(/GRANT UPDATE \([^)]*app_/i)
  })

  it('has no comments', () => {
    expect(sql).not.toMatch(/--|\/\*/)
  })
})
