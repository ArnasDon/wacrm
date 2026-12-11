import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { AI_PROVIDERS } from './types'

const migration = readFileSync(new URL('../../../supabase/migrations/070_ai_cloud_providers.sql', import.meta.url), 'utf8')

describe('cloud provider database migration', () => {
  it.each(AI_PROVIDERS)('permits %s in configuration and usage logging', (provider) => {
    const [configuration, usage] = migration.split('ALTER TABLE ai_usage_log ADD CONSTRAINT')
    expect(configuration).toContain("'" + provider + "'")
    expect(usage).toContain("'" + provider + "'")
  })
  it('requires endpoints for cloud and compatible providers', () => {
    expect(migration).toContain("provider NOT IN ('openai_compatible', 'amazon_bedrock', 'azure_ai')")
    expect(migration).toContain("base_url IS NOT NULL AND btrim(base_url) <> ''")
  })
})
