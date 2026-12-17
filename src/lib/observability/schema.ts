import { readdirSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Which migrations this build needs, read from its own supabase/migrations so
 * there is no number to keep up to date (OPS-005).
 */

// From this one on every migration registers itself in `schema_release`;
// older ones may be applied and not listed.
const FIRST_REGISTERED = '070'

/**
 * Applied after deploying the code, sometimes much later. Their absence is
 * reported, but does not hold a deployment back.
 */
const AFTER_DEPLOY = new Set(['072', '074', '082'])

export interface SchemaReport {
  /** Null: the files are not in this image, so nothing can be compared. */
  expected: string | null
  applied: string | null
  missing: string[]
  pendingAfterDeploy: string[]
}

let known: string[] | null | undefined
export function repositoryMigrations(): string[] | null {
  if (known !== undefined) return known
  try {
    known = readdirSync(join(process.cwd(), 'supabase', 'migrations'))
      .flatMap((file) => /^(\d{3})_.+\.sql$/.exec(file)?.[1] ?? [])
      .sort()
  } catch {
    known = null
  }
  return known
}

export function compareSchema(applied: readonly string[], repository = repositoryMigrations()): SchemaReport {
  const present = new Set(applied)
  const absent = [...new Set(repository)].filter((version) => version >= FIRST_REGISTERED && !present.has(version))
  return {
    expected: repository?.at(-1) ?? null,
    applied: [...applied].sort().at(-1) ?? null,
    missing: absent.filter((version) => !AFTER_DEPLOY.has(version)),
    pendingAfterDeploy: absent.filter((version) => AFTER_DEPLOY.has(version)),
  }
}
