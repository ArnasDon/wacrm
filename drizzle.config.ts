import { loadEnvConfig } from '@next/env';
import { defineConfig } from 'drizzle-kit';

loadEnvConfig(process.cwd());

const url = new URL(process.env.SUPABASE_DB_URL!);
if (url.port === '6543') url.port = '5432';

export default defineConfig({
  dialect: 'postgresql',
  out: './src/db',
  schema: './src/db/schema.ts',
  schemaFilter: ['public'],
  introspect: { casing: 'preserve' },
  dbCredentials: {
    url: url.toString(),
  },
});
