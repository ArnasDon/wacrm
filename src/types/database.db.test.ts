import { readFileSync } from 'node:fs';

import { Client } from 'pg';
import { expect, test } from 'vitest';

import {
  OUTPUT,
  renderDatabaseTypes,
} from '../../scripts/dev/gen-db-types.mjs';
import { supabaseAdminTyped } from '@/lib/supabase/admin';
import type { Tables, TablesInsert } from '@/types/database';

test('src/types/database.ts coincide con el esquema migrado', async () => {
  const db = new Client({ connectionString: process.env.TEST_DB_URL });
  await db.connect();
  let generated: string;
  try {
    generated = await renderDatabaseTypes(db);
  } finally {
    await db.end();
  }
  // Si falla: `pnpm gen:types` y commitear el archivo.
  expect(readFileSync(OUTPUT, 'utf8') === generated).toBe(true);
});

test('el cliente tipado lee la base y respeta los null', async () => {
  const { data, error } = await supabaseAdminTyped()
    .from('accounts')
    .select('id, name')
    .limit(1);
  expect(error).toBeNull();
  const row: Pick<Tables<'accounts'>, 'id' | 'name'> | undefined = data?.[0];
  if (row) expect(typeof row.id).toBe('string');
});

/** Comprobaciones de compilación: `tsc` falla si el cliente deja de conocer el esquema. */
export function schemaIsEnforcedAtCompileTime() {
  const admin = supabaseAdminTyped();
  // @ts-expect-error una columna que no existe
  admin.from('contacts').insert({ no_such_column: 1 });
  // @ts-expect-error `phone` es obligatoria al insertar
  const missing: TablesInsert<'contacts'> = { account_id: 'x' };
  // El autor puede faltar (migración 085): el tipo lo admite.
  const author: Tables<'contacts'>['user_id'] = null;
  return [missing, author];
}
