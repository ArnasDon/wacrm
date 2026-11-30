import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as relations from '@/db/relations';
import * as tables from '@/db/schema';

const schema = { ...tables, ...relations };

export type Db = ReturnType<typeof drizzle<typeof schema>>;

export async function withDb<T>(fn: (db: Db) => Promise<T>): Promise<T> {
  const url = process.env.SUPABASE_DB_URL;
  if (!url) throw new Error('SUPABASE_DB_URL is not set');
  const client = postgres(url, { prepare: false, max: 1, ssl: 'require' });
  try {
    return await fn(drizzle({ client, schema }));
  } finally {
    await client.end({ timeout: 5 });
  }
}
