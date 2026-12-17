#!/usr/bin/env node
/**
 * Genera `src/types/database.ts` a partir de la base local migrada.
 *
 * No usa contenedores ni el CLI de Supabase: lee el catalogo de Postgres con
 * `pg`, que ya es dependencia de desarrollo. El formato es el de
 * `supabase gen types typescript`, asi que `createClient<Database>()` lo acepta.
 *
 *   pnpm gen:types             reescribe src/types/database.ts
 *   pnpm gen:types -- --check  sale con error si el archivo no esta al dia
 *
 * Conexion: `--db-url`, o `TEST_DB_URL` (entorno o .env.local), o la base de
 * `supabase start`. Solo acepta bases locales.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import pg from 'pg';

import { assertLoopbackUrl, loadEnvFile } from './local.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const OUTPUT = resolve(ROOT, 'src/types/database.ts');
export const DEFAULT_DB_URL =
  'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const SCHEMA = 'public';

const NUMBERS = new Set([
  'int2',
  'int4',
  'int8',
  'float4',
  'float8',
  'numeric',
  'oid',
]);
const STRINGS = new Set([
  'text',
  'varchar',
  'bpchar',
  'char',
  'name',
  'citext',
  'uuid',
  'bytea',
  'date',
  'time',
  'timetz',
  'timestamp',
  'timestamptz',
  'interval',
  'inet',
  'cidr',
  'macaddr',
  'vector',
  'tsvector',
  'tsquery',
  'xml',
  'money',
]);

async function loadCatalog(db) {
  const q = async (text, values = []) => (await db.query(text, values)).rows;
  const types = new Map(
    (
      await q(`
        SELECT t.oid::int AS oid, t.typname, t.typtype, t.typcategory, t.typelem::int AS elem,
               t.typbasetype::int AS base, n.nspname AS schema, t.typrelid::int AS relid
        FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace`)
    ).map((row) => [row.oid, row])
  );
  const enums = await q(
    `
    SELECT t.typname AS name, array_agg(e.enumlabel::text ORDER BY e.enumsortorder) AS labels
    FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = $1 GROUP BY t.typname ORDER BY t.typname`,
    [SCHEMA]
  );
  const relations = await q(
    `
    SELECT c.oid::int AS oid, c.relname AS name, c.relkind AS kind
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = $1 AND c.relkind IN ('r', 'p', 'v', 'm')
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype = 'e')
    ORDER BY c.relname`,
    [SCHEMA]
  );
  const columns = await q(
    `
    SELECT a.attrelid::int AS rel, a.attname AS name, a.atttypid::int AS type,
           a.attnotnull AS notnull, a.atthasdef AS hasdef, a.attidentity AS identity,
           a.attgenerated AS generated
    FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = $1 AND a.attnum > 0 AND NOT a.attisdropped
    ORDER BY a.attrelid, a.attnum`,
    [SCHEMA]
  );
  const keys = await q(
    `
    SELECT con.conname AS name, con.conrelid::int AS rel, con.confrelid::int AS ref,
           (SELECT relname::text FROM pg_class WHERE oid = con.confrelid) AS ref_name,
           (SELECT array_agg(a.attname::text ORDER BY k.ord) FROM unnest(con.conkey) WITH ORDINALITY k(attnum, ord)
              JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.attnum) AS columns,
           (SELECT array_agg(a.attname::text ORDER BY k.ord) FROM unnest(con.confkey) WITH ORDINALITY k(attnum, ord)
              JOIN pg_attribute a ON a.attrelid = con.confrelid AND a.attnum = k.attnum) AS ref_columns,
           EXISTS (SELECT 1 FROM pg_constraint u WHERE u.conrelid = con.conrelid AND u.contype IN ('p', 'u')
                     AND u.conkey = con.conkey) AS one_to_one
    FROM pg_constraint con JOIN pg_namespace n ON n.oid = con.connamespace
    WHERE con.contype = 'f' AND n.nspname = $1
    ORDER BY con.conname`,
    [SCHEMA]
  );
  const functions = await q(
    `
    SELECT p.proname AS name, p.proretset AS setof, p.prorettype::int AS ret, p.pronargdefaults AS ndefaults,
           p.proargtypes::oid[]::int[] AS arg_types, p.proargnames AS arg_names, p.proargmodes::text[] AS arg_modes,
           p.proallargtypes::oid[]::int[] AS all_types, p.pronargs AS nargs, p.oid::int AS oid
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = $1 AND p.prokind = 'f'
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
    ORDER BY p.proname, p.oid`,
    [SCHEMA]
  );
  return { types, enums, relations, columns, keys, functions };
}

function typeOf(oid, catalog, enumNames) {
  const t = catalog.types.get(oid);
  if (!t) return 'unknown';
  if (t.typcategory === 'A' && t.elem)
    return `${wrap(typeOf(t.elem, catalog, enumNames))}[]`;
  if (t.typtype === 'd') return typeOf(t.base, catalog, enumNames);
  if (t.typtype === 'e') {
    return t.schema === SCHEMA && enumNames.has(t.typname)
      ? `Database["${SCHEMA}"]["Enums"]["${t.typname}"]`
      : 'string';
  }
  if (t.typtype === 'c') {
    const rel = catalog.relations.find((r) => r.oid === t.relid);
    return rel && t.schema === SCHEMA
      ? `Database["${SCHEMA}"]["Tables"]["${rel.name}"]["Row"]`
      : 'Record<string, unknown>';
  }
  if (NUMBERS.has(t.typname)) return 'number';
  if (t.typname === 'bool') return 'boolean';
  if (t.typname === 'json' || t.typname === 'jsonb') return 'Json';
  if (STRINGS.has(t.typname)) return 'string';
  return 'unknown';
}

const wrap = (type) => (/[ |]/.test(type) ? `(${type})` : type);
const key = (name) =>
  /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : JSON.stringify(name);
const pad = (n) => '  '.repeat(n);

function tableBlock(rel, columns, relationships, catalog, enumNames) {
  const row = [];
  const insert = [];
  const update = [];
  for (const c of columns) {
    const type = typeOf(c.type, catalog, enumNames);
    const nullable = c.notnull ? '' : ' | null';
    row.push(`${pad(5)}${key(c.name)}: ${type}${nullable}`);
    const blocked = c.generated === 's' || c.identity === 'a';
    if (blocked) {
      insert.push(`${pad(5)}${key(c.name)}?: never`);
      update.push(`${pad(5)}${key(c.name)}?: never`);
      continue;
    }
    const optional = !c.notnull || c.hasdef || c.identity === 'd';
    insert.push(
      `${pad(5)}${key(c.name)}${optional ? '?' : ''}: ${type}${nullable}`
    );
    update.push(`${pad(5)}${key(c.name)}?: ${type}${nullable}`);
  }
  const rels = relationships.length
    ? `[\n${relationships.map((r) => relationshipBlock(r)).join(',\n')}\n${pad(4)}]`
    : '[]';
  return [
    `${pad(3)}${key(rel.name)}: {`,
    `${pad(4)}Row: {\n${row.join('\n')}\n${pad(4)}}`,
    `${pad(4)}Insert: {\n${insert.join('\n')}\n${pad(4)}}`,
    `${pad(4)}Update: {\n${update.join('\n')}\n${pad(4)}}`,
    `${pad(4)}Relationships: ${rels}`,
    `${pad(3)}}`,
  ].join('\n');
}

function relationshipBlock(k) {
  const list = (names) => `[${names.map((n) => JSON.stringify(n)).join(', ')}]`;
  return [
    `${pad(5)}{`,
    `${pad(6)}foreignKeyName: ${JSON.stringify(k.name)}`,
    `${pad(6)}columns: ${list(k.columns)}`,
    `${pad(6)}isOneToOne: ${k.one_to_one}`,
    `${pad(6)}referencedRelation: ${JSON.stringify(k.ref_name)}`,
    `${pad(6)}referencedColumns: ${list(k.ref_columns)}`,
    `${pad(5)}}`,
  ].join('\n');
}

function viewBlock(rel, columns, catalog, enumNames) {
  const row = columns.map(
    (c) =>
      `${pad(5)}${key(c.name)}: ${typeOf(c.type, catalog, enumNames)} | null`
  );
  return [
    `${pad(3)}${key(rel.name)}: {`,
    `${pad(4)}Row: {\n${row.join('\n')}\n${pad(4)}}`,
    `${pad(4)}Relationships: []`,
    `${pad(3)}}`,
  ].join('\n');
}

function functionSignature(fn, catalog, enumNames) {
  const modes = fn.arg_modes ?? [];
  const types = fn.all_types ?? fn.arg_types;
  const names = fn.arg_names ?? [];
  const inputs = [];
  const outputs = [];
  types.forEach((oid, i) => {
    const mode = modes[i] ?? 'i';
    const entry = {
      name: names[i] ?? '',
      type: typeOf(oid, catalog, enumNames),
    };
    if (mode === 'i' || mode === 'b' || mode === 'v') inputs.push(entry);
    if (mode === 'o' || mode === 'b' || mode === 't') outputs.push(entry);
  });
  // Los ultimos `ndefaults` argumentos de entrada pueden omitirse.
  const firstOptional = inputs.length - fn.ndefaults;
  const args =
    inputs.length === 0
      ? 'Record<PropertyKey, never>'
      : `{ ${inputs
          .map(
            (a, i) =>
              `${key(a.name || '')}${i >= firstOptional ? '?' : ''}: ${a.type}`
          )
          .join('; ')} }`;
  const retType = catalog.types.get(fn.ret);
  let returns;
  if (outputs.length > 0 && modes.includes('t')) {
    returns = `{ ${outputs.map((o) => `${key(o.name)}: ${o.type}`).join('; ')} }[]`;
  } else if (retType?.typname === 'void') {
    returns = 'undefined';
  } else if (retType?.typname === 'record') {
    returns = fn.setof
      ? 'Record<string, unknown>[]'
      : 'Record<string, unknown>';
  } else {
    const base = typeOf(fn.ret, catalog, enumNames);
    returns = fn.setof ? `${wrap(base)}[]` : base;
  }
  return { args, returns };
}

function functionBlock(name, signatures) {
  const unique = [
    ...new Map(signatures.map((s) => [`${s.args}|${s.returns}`, s])).values(),
  ];
  if (unique.length === 1) {
    const [only] = unique;
    return `${pad(3)}${key(name)}: {\n${pad(4)}Args: ${only.args}\n${pad(4)}Returns: ${only.returns}\n${pad(3)}}`;
  }
  const lines = unique.map(
    (s) => `${pad(4)}| { Args: ${s.args}; Returns: ${s.returns} }`
  );
  return `${pad(3)}${key(name)}:\n${lines.join('\n')}`;
}

/** El texto completo del archivo, a partir de una conexion de `pg` abierta. */
export async function renderDatabaseTypes(db) {
  const catalog = await loadCatalog(db);
  const enumNames = new Set(catalog.enums.map((e) => e.name));
  const byRel = new Map();
  for (const c of catalog.columns) {
    if (!byRel.has(c.rel)) byRel.set(c.rel, []);
    byRel.get(c.rel).push(c);
  }
  const tables = catalog.relations.filter(
    (r) => r.kind === 'r' || r.kind === 'p'
  );
  const views = catalog.relations.filter(
    (r) => r.kind === 'v' || r.kind === 'm'
  );

  const fnByName = new Map();
  for (const fn of catalog.functions) {
    const returnType = catalog.types.get(fn.ret);
    if (
      returnType?.typname === 'trigger' ||
      returnType?.typname === 'event_trigger'
    )
      continue;
    if (!fnByName.has(fn.name)) fnByName.set(fn.name, []);
    fnByName.get(fn.name).push(functionSignature(fn, catalog, enumNames));
  }

  const section = (items) =>
    items.length ? `\n${items.join('\n')}\n${pad(2)}` : ' [_ in never]: never ';
  const enums = catalog.enums.map(
    (e) =>
      `${pad(3)}${key(e.name)}: ${e.labels.map((l) => JSON.stringify(l)).join(' | ')}`
  );

  const body = [
    `${pad(1)}${SCHEMA}: {`,
    `${pad(2)}Tables: {${section(
      tables.map((t) =>
        tableBlock(
          t,
          byRel.get(t.oid) ?? [],
          catalog.keys.filter((k) => k.rel === t.oid),
          catalog,
          enumNames
        )
      )
    )}}`,
    `${pad(2)}Views: {${section(views.map((v) => viewBlock(v, byRel.get(v.oid) ?? [], catalog, enumNames)))}}`,
    `${pad(2)}Functions: {${section([...fnByName].map(([name, sigs]) => functionBlock(name, sigs)))}}`,
    `${pad(2)}Enums: {${section(enums)}}`,
    `${pad(2)}CompositeTypes: { [_ in never]: never }`,
    `${pad(1)}}`,
  ].join('\n');

  return `// Generado por \`pnpm gen:types\` (scripts/dev/gen-db-types.mjs) desde la base local
// migrada. No se edita a mano: tras una migracion, vuelve a generarlo. Una prueba
// \`db\` falla si no esta al dia.
/* eslint-disable */

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
${body}
}

type DefaultSchema = Database[Extract<keyof Database, "${SCHEMA}">]

export type Tables<T extends keyof DefaultSchema["Tables"]> = DefaultSchema["Tables"][T]["Row"]
export type TablesInsert<T extends keyof DefaultSchema["Tables"]> = DefaultSchema["Tables"][T]["Insert"]
export type TablesUpdate<T extends keyof DefaultSchema["Tables"]> = DefaultSchema["Tables"][T]["Update"]
export type Enums<T extends keyof DefaultSchema["Enums"]> = DefaultSchema["Enums"][T]
`;
}

async function main() {
  const args = process.argv.slice(2);
  const flag = (name) => {
    const i = args.indexOf(name);
    return i === -1 ? undefined : (args[i + 1] ?? '');
  };
  loadEnvFile(resolve(ROOT, '.env.local'));
  const url = flag('--db-url') || process.env.TEST_DB_URL || DEFAULT_DB_URL;
  assertLoopbackUrl(url, 'la base de datos');

  const db = new pg.Client({ connectionString: url });
  try {
    await db.connect();
  } catch (error) {
    console.error(
      `No hay base en ${url.replace(/:[^:@/]*@/, ':***@')}: ${error.message}\nArrancala con \`pnpm supabase:start:test\` o pasa --db-url.`
    );
    process.exit(1);
  }
  let text;
  try {
    text = await renderDatabaseTypes(db);
  } finally {
    await db.end();
  }

  if (args.includes('--check')) {
    let current = '';
    try {
      current = readFileSync(OUTPUT, 'utf8');
    } catch {}
    if (current !== text) {
      console.error(
        'src/types/database.ts no esta al dia con el esquema. Ejecuta `pnpm gen:types`.'
      );
      process.exit(1);
    }
    console.log('src/types/database.ts esta al dia.');
    return;
  }
  writeFileSync(OUTPUT, text);
  console.log(`Escrito ${OUTPUT.replace(`${ROOT}/`, '')}`);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await main();
}
