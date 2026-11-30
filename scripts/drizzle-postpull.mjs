/**
 * Patches drizzle-kit pull output for things it can't introspect:
 * - FKs to Supabase `auth.users` (outside schemaFilter) → drizzle-orm/supabase authUsers
 * - `tsvector` columns → custom type from src/lib/db/custom-types.ts
 *
 * Usage: node scripts/drizzle-postpull.mjs (run by `npm run db:pull`)
 */
import fs from 'node:fs';

const file = 'src/db/schema.ts';
let src = fs.readFileSync(file, 'utf8');

const imports = [];
if (/\busers\.id\b/.test(src) && !src.includes('drizzle-orm/supabase')) {
  imports.push(
    'import { authUsers as users } from "drizzle-orm/supabase"',
    'export { users as usersInAuth }'
  );
}
if (/\/\/ TODO: failed to parse database type 'tsvector'/.test(src)) {
  src = src
    .replace(
      /^\s*\/\/ TODO: failed to parse database type 'tsvector'\r?\n/gm,
      ''
    )
    .replace(/\bunknown\(/g, 'tsvector(');
  imports.push('import { tsvector } from "../lib/db/custom-types"');
}
if (/\/\/ TODO: failed to parse/.test(src) || /\bunknown\(/.test(src)) {
  throw new Error(`${file}: unhandled type in drizzle-kit pull output`);
}

if (imports.length) {
  const lines = src.split('\n');
  const lastImport = lines.findLastIndex((l) => l.startsWith('import '));
  lines.splice(lastImport + 1, 0, ...imports);
  src = lines.join('\n');
}
fs.writeFileSync(file, src);
console.log(`${file}: patched (${imports.length} line(s) added)`);
