import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

interface CliOptions {
  dryRun: boolean;
  verify: boolean;
  verifyOnly: boolean;
  force: boolean;
  local: boolean;
  cli: boolean;
  help: boolean;
  fromVersion: number | null;
  toVersion: number | null;
  projectRef: string | null;
}

interface MigrationFile {
  filename: string;
  version: string;
  versionNum: number | null;
  slug: string;
  fullPath: string;
}

interface SchemaMigrationRow {
  version: string;
  name: string | null;
}

const MIGRATIONS_DIR = resolve(process.cwd(), 'supabase', 'migrations');
const VERIFY_SQL_PATH = resolve(
  process.cwd(),
  'supabase',
  'ci',
  'verify-schema.sql'
);

const USAGE = `Usage: npm run db:migrate -- [options]

Apply SQL migrations from supabase/migrations/ to Supabase.

Options:
  --dry-run             List migrations and their status without applying
  --verify              Run supabase/ci/verify-schema.sql after migrating
  --verify-only         Only run supabase/ci/verify-schema.sql
  --force               Re-apply migrations even if already recorded
  --from=<NNN>          Start from migration number (inclusive, e.g. --from=71)
  --to=<NNN>            Stop at migration number (inclusive, e.g. --to=74)
  --project-ref=<ref>   Override target Supabase project ref
  --local               Reset & replay all migrations locally via Supabase CLI
  --cli                 Push migrations via Supabase CLI (supabase db push)
  -h, --help            Show this help message

Environment variables (remote Management API mode, default):
  SUPABASE_ACCESS_TOKEN     Personal access token (database:write scope)
  SUPABASE_PROJECT_REF      Optional project ref (falls back to NEXT_PUBLIC_SUPABASE_URL)
  NEXT_PUBLIC_SUPABASE_URL  Used to derive project ref when SUPABASE_PROJECT_REF is unset
`;

/** Parse CLI arguments into validated options, returning an error message on invalid input. */
function parseArgs(
  argv: string[]
): { ok: true; options: CliOptions } | { ok: false; error: string } {
  const options: CliOptions = {
    dryRun: false,
    verify: false,
    verifyOnly: false,
    force: false,
    local: false,
    cli: false,
    help: false,
    fromVersion: null,
    toVersion: null,
    projectRef: null,
  };

  for (const arg of argv) {
    if (arg === '--dry-run') {
      options.dryRun = true;
    } else if (arg === '--verify') {
      options.verify = true;
    } else if (arg === '--verify-only') {
      options.verifyOnly = true;
      options.verify = true;
    } else if (arg === '--force') {
      options.force = true;
    } else if (arg === '--local') {
      options.local = true;
    } else if (arg === '--cli') {
      options.cli = true;
    } else if (arg === '-h' || arg === '--help') {
      options.help = true;
    } else if (arg.startsWith('--from=')) {
      const parsed = Number.parseInt(arg.slice('--from='.length), 10);
      if (!Number.isFinite(parsed) || parsed < 0) {
        return { ok: false, error: `Invalid --from value: ${arg}` };
      }
      options.fromVersion = parsed;
    } else if (arg.startsWith('--to=')) {
      const parsed = Number.parseInt(arg.slice('--to='.length), 10);
      if (!Number.isFinite(parsed) || parsed < 0) {
        return { ok: false, error: `Invalid --to value: ${arg}` };
      }
      options.toVersion = parsed;
    } else if (arg.startsWith('--project-ref=')) {
      const ref = arg.slice('--project-ref='.length).trim();
      if (!ref) {
        return { ok: false, error: '--project-ref cannot be empty' };
      }
      options.projectRef = ref;
    } else {
      return { ok: false, error: `Unknown option: ${arg}` };
    }
  }

  if (options.local && options.cli) {
    return { ok: false, error: 'Cannot combine --local and --cli' };
  }
  if (
    options.fromVersion !== null &&
    options.toVersion !== null &&
    options.fromVersion > options.toVersion
  ) {
    return { ok: false, error: '--from cannot be greater than --to' };
  }

  return { ok: true, options };
}

/** Resolve the Supabase project ref from CLI override, SUPABASE_PROJECT_REF, or NEXT_PUBLIC_SUPABASE_URL. */
function resolveProjectRef(override: string | null): string | null {
  if (override) return override;

  const explicit = process.env.SUPABASE_PROJECT_REF?.trim();
  if (explicit) return explicit;

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  if (!supabaseUrl) return null;

  try {
    const { hostname } = new URL(supabaseUrl);
    const match = hostname.match(/^([a-z0-9-]+)\.supabase\.(?:co|in)$/i);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

/** Load and sort all SQL migration files from supabase/migrations/. */
function loadMigrationFiles(options: CliOptions): MigrationFile[] {
  const entries = readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.sql'))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));

  const parsed: MigrationFile[] = entries.map((filename) => {
    const base = filename.replace(/\.sql$/i, '');
    const match = base.match(/^(\d+)_(.+)$/);
    const version = match ? match[1] : base;
    const slug = match ? match[2] : base;
    const versionNum = match ? Number.parseInt(match[1], 10) : null;
    return {
      filename,
      version,
      versionNum,
      slug,
      fullPath: resolve(MIGRATIONS_DIR, filename),
    };
  });

  return parsed.filter((m) => {
    if (options.fromVersion !== null && m.versionNum !== null) {
      if (m.versionNum < options.fromVersion) return false;
    }
    if (options.toVersion !== null && m.versionNum !== null) {
      if (m.versionNum > options.toVersion) return false;
    }
    return true;
  });
}

/** Execute SQL against the Supabase Management API database query endpoint. */
async function runManagementQuery<T = Record<string, unknown>>(
  projectRef: string,
  accessToken: string,
  query: string,
  opts: { readOnly?: boolean; parameters?: unknown[] } = {}
): Promise<T[]> {
  const url = `https://api.supabase.com/v1/projects/${encodeURIComponent(projectRef)}/database/query`;
  const body: Record<string, unknown> = {
    query,
    disable_statement_timeout: true,
  };
  if (opts.readOnly) body.read_only = true;
  if (opts.parameters) body.parameters = opts.parameters;

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  const text = await response.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!response.ok) {
    const detail =
      typeof data === 'object' && data !== null && 'message' in data
        ? String((data as { message: unknown }).message)
        : typeof data === 'string' && data
          ? data
          : response.statusText;
    throw new Error(
      `Supabase Management API error (${response.status}): ${detail}`
    );
  }

  return Array.isArray(data) ? (data as T[]) : [];
}

/** Check whether a migration file is already represented in supabase_migrations.schema_migrations. */
function isMigrationRecorded(
  migration: MigrationFile,
  recorded: SchemaMigrationRow[]
): boolean {
  const baseName = migration.filename.replace(/\.sql$/i, '');

  for (const row of recorded) {
    if (row.version === migration.version || row.version === baseName) {
      return true;
    }
    if (
      row.name &&
      (row.name === migration.slug ||
        row.name === baseName ||
        row.name === migration.filename)
    ) {
      return true;
    }

    // Recognize batched MCP migration entries (e.g. migrations_001_to_008, migrations_017_account_sharing).
    if (row.name && migration.versionNum !== null) {
      const rangeMatch = row.name.match(/^migrations_(\d+)_to_(\d+)$/);
      if (rangeMatch) {
        const start = Number.parseInt(rangeMatch[1], 10);
        const end = Number.parseInt(rangeMatch[2], 10);
        if (migration.versionNum >= start && migration.versionNum <= end) {
          return true;
        }
      }
      const singleBatchMatch = row.name.match(/^migrations_(\d+)_/);
      if (singleBatchMatch) {
        const singleNum = Number.parseInt(singleBatchMatch[1], 10);
        if (migration.versionNum === singleNum) {
          return true;
        }
      }
    }
  }

  return false;
}

/** Fetch existing migration records, returning null if schema_migrations does not exist yet. */
async function fetchRecordedMigrations(
  projectRef: string,
  accessToken: string
): Promise<SchemaMigrationRow[] | null> {
  const existsRows = await runManagementQuery<{ exists: boolean }>(
    projectRef,
    accessToken,
    "SELECT to_regclass('supabase_migrations.schema_migrations') IS NOT NULL AS exists;",
    { readOnly: true }
  );

  if (!existsRows[0]?.exists) {
    return null;
  }

  return runManagementQuery<SchemaMigrationRow>(
    projectRef,
    accessToken,
    'SELECT version, name FROM supabase_migrations.schema_migrations ORDER BY version;',
    { readOnly: true }
  );
}

/** Ensure supabase_migrations.schema_migrations exists before recording new versions. */
async function ensureMigrationsTable(
  projectRef: string,
  accessToken: string
): Promise<void> {
  await runManagementQuery(
    projectRef,
    accessToken,
    `CREATE SCHEMA IF NOT EXISTS supabase_migrations;
CREATE TABLE IF NOT EXISTS supabase_migrations.schema_migrations (
  version text PRIMARY KEY,
  statements text[],
  name text
);`
  );
}

/** Run a child command synchronously with inherited stdio. */
function runCommand(command: string, args: string[]): number {
  const result = spawnSync(command, args, {
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  return result.status ?? 1;
}

/** Execute local or CLI-based Supabase migration mode. */
function runCliMode(options: CliOptions): number {
  if (options.local) {
    if (options.dryRun) {
      console.log(
        'Dry run (--local): would run `npx supabase db reset --local --no-seed`'
      );
      return 0;
    }
    const resetCode = runCommand('npx', [
      '--yes',
      'supabase',
      'db',
      'reset',
      '--local',
      '--no-seed',
    ]);
    if (resetCode !== 0) return resetCode;

    if (options.verify) {
      return runCommand('npx', [
        '--yes',
        'supabase',
        'db',
        'query',
        '--local',
        '--file',
        VERIFY_SQL_PATH,
      ]);
    }
    return 0;
  }

  const pushArgs = ['--yes', 'supabase', 'db', 'push'];
  if (options.dryRun) pushArgs.push('--dry-run');
  return runCommand('npx', pushArgs);
}

async function main(): Promise<number> {
  const parsed = parseArgs(process.argv.slice(2));
  if (!parsed.ok) {
    console.error(parsed.error);
    console.error(USAGE);
    return 2;
  }

  const { options } = parsed;
  if (options.help) {
    console.log(USAGE);
    return 0;
  }

  if (options.local || options.cli) {
    return runCliMode(options);
  }

  const projectRef = resolveProjectRef(options.projectRef);
  const accessToken = process.env.SUPABASE_ACCESS_TOKEN?.trim() || null;
  const migrations = loadMigrationFiles(options);

  if (!options.verifyOnly && migrations.length === 0) {
    console.log('No migration files matched in supabase/migrations/.');
    return 0;
  }

  if (options.dryRun) {
    let recorded: SchemaMigrationRow[] | null = null;
    if (projectRef && accessToken) {
      recorded = await fetchRecordedMigrations(projectRef, accessToken);
    }

    console.log(
      `Dry run: ${migrations.length} migration file(s)` +
        (projectRef ? ` (target project: ${projectRef})` : ' (offline preview)')
    );
    for (const m of migrations) {
      const status = recorded
        ? isMigrationRecorded(m, recorded) && !options.force
          ? 'applied'
          : 'pending'
        : 'queued';
      console.log(`  [${status}] ${m.filename}`);
    }
    if (options.verify) {
      console.log('  [verify] supabase/ci/verify-schema.sql');
    }
    return 0;
  }

  if (!projectRef) {
    throw new Error(
      'Could not determine Supabase project ref. Set SUPABASE_PROJECT_REF or NEXT_PUBLIC_SUPABASE_URL, or pass --project-ref=<ref>.'
    );
  }
  if (!accessToken) {
    throw new Error(
      'SUPABASE_ACCESS_TOKEN must be set for remote migration (or pass --local / --cli / --dry-run).'
    );
  }

  if (!options.verifyOnly) {
    const recorded =
      (await fetchRecordedMigrations(projectRef, accessToken)) ?? [];
    const pending = options.force
      ? migrations
      : migrations.filter((m) => !isMigrationRecorded(m, recorded));

    if (pending.length === 0) {
      console.log(
        `All ${migrations.length} migration(s) are already applied on ${projectRef}.`
      );
    } else {
      await ensureMigrationsTable(projectRef, accessToken);
      console.log(
        `Applying ${pending.length} migration(s) to ${projectRef}...`
      );

      for (const m of pending) {
        const sql = readFileSync(m.fullPath, 'utf8');
        process.stdout.write(`  -> ${m.filename} ... `);
        await runManagementQuery(projectRef, accessToken, sql);
        await runManagementQuery(
          projectRef,
          accessToken,
          `INSERT INTO supabase_migrations.schema_migrations (version, name)
           VALUES ($1, $2)
           ON CONFLICT (version) DO NOTHING;`,
          { parameters: [m.version, m.slug] }
        );
        console.log('done');
      }
    }
  }

  if (options.verify) {
    process.stdout.write('Running supabase/ci/verify-schema.sql ... ');
    const verifySql = readFileSync(VERIFY_SQL_PATH, 'utf8');
    await runManagementQuery(projectRef, accessToken, verifySql);
    console.log('passed');
  }

  return 0;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (err: unknown) => {
    console.error(
      err instanceof Error ? `${err.name}: ${err.message}` : 'Migration failed'
    );
    process.exitCode = 1;
  }
);
