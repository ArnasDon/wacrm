import { createClient } from '@supabase/supabase-js'
import { decrypt, encrypt, isLegacyFormat } from '../src/lib/whatsapp/encryption.ts'
import {
  formatRotationSummary,
  parseRotationArgs,
  rotateAllTables,
} from '../src/lib/whatsapp/secret-rotation.ts'

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim()
  if (!value) throw new Error(`${name} must be set`)
  return value
}

async function main(): Promise<number> {
  const parsed = parseRotationArgs(process.argv.slice(2))
  if (!parsed.ok) {
    console.error(parsed.error)
    console.error('Usage: npm run secrets:reencrypt -- [--dry-run] [--batch-size=200]')
    return 2
  }

  const db = createClient(
    requiredEnv('NEXT_PUBLIC_SUPABASE_URL'),
    requiredEnv('SUPABASE_SERVICE_ROLE_KEY'),
    { auth: { persistSession: false, autoRefreshToken: false } },
  )

  const results = await rotateAllTables({
    db,
    isStale: isLegacyFormat,
    reencrypt: (value) => encrypt(decrypt(value)),
    options: parsed.options,
  })

  console.log(parsed.options.dryRun ? 'Dry run: nothing was written.' : 'Re-encryption finished.')
  for (const line of formatRotationSummary(results, parsed.options.dryRun)) {
    console.log(line)
  }
  return results.some((result) => result.counts.failed > 0) ? 1 : 0
}

main().then(
  (code) => {
    process.exitCode = code
  },
  (err: unknown) => {
    console.error(err instanceof Error ? `${err.name}: ${err.message}` : 'Re-encryption failed')
    process.exitCode = 1
  },
)
