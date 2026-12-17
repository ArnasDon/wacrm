#!/usr/bin/env node
/**
 * `pnpm dev:mock`: `next dev` con Meta y los proveedores de IA simulados.
 *
 * Ningun mensaje sale a WhatsApp ni a OpenAI o Anthropic: un envio aparece como
 * enviado en la bandeja y no hay trafico externo. Usa los mismos dobles que la
 * suite E2E (e2e/support/provider-mocks.mjs), que exigen una base local.
 *
 * Solo para desarrollo. Se niega a correr si la base no es local o si el entorno
 * es de produccion: con los dobles puestos, un despliegue real perderia los
 * mensajes de verdad.
 *
 *   pnpm dev:mock                 puerto 3000
 *   pnpm dev:mock -- --port 3100  los demas argumentos pasan a `next dev`
 */
import { spawn } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { assertLoopbackUrl, loadEnvFile } from './local.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
loadEnvFile(resolve(ROOT, '.env.local'));

try {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('dev:mock no puede correr con NODE_ENV=production.');
  }
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) {
    throw new Error(
      'Falta NEXT_PUBLIC_SUPABASE_URL. Ejecuta `pnpm dev:setup` primero.'
    );
  }
  assertLoopbackUrl(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    'NEXT_PUBLIC_SUPABASE_URL'
  );
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

const mocks = resolve(ROOT, 'e2e/support/provider-mocks.mjs');
const child = spawn(
  process.execPath,
  [
    resolve(ROOT, 'node_modules/next/dist/bin/next'),
    'dev',
    ...process.argv.slice(2).filter((a) => a !== '--'),
  ],
  {
    cwd: ROOT,
    stdio: 'inherit',
    env: {
      ...process.env,
      E2E_PROVIDER_MOCKS: '1',
      WHATSAPP_TEMPLATES_DRY_RUN: 'true',
      NODE_OPTIONS:
        `${process.env.NODE_OPTIONS ?? ''} --import=${mocks}`.trim(),
    },
  }
);

console.log(
  'dev:mock: Meta, OpenAI y Anthropic estan simulados; no sale ningun mensaje real.'
);
for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, () => child.kill(signal));
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
