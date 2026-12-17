#!/usr/bin/env node
/**
 * `pnpm dev:setup`: de un clon recien hecho a poder iniciar sesion.
 *
 *   1. arranca Supabase local (Docker) si no esta en marcha;
 *   2. crea `.env.local` con las claves locales, solo si no existe;
 *   3. deja un usuario de desarrollo con contrasena y un chat de ejemplo.
 *
 * Es idempotente y solo trabaja contra una base local: se niega si la URL de
 * Supabase no es de esta maquina, y nunca modifica un `.env.local` existente.
 *
 * Opciones:
 *   --no-start   no arranca Supabase; usa uno que ya este en marcha
 *   --from-env   toma las claves del entorno en vez de `supabase status`
 *   --out        archivo de entorno (por defecto .env.local)
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';

import { createClient } from '@supabase/supabase-js';

import {
  LOCAL_ENCRYPTION_KEY,
  assertLoopbackUrl,
  loadEnvFile,
  parseEnv,
  writeEnvIfAbsent,
} from './local.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

export const DEV_USER = {
  email: 'dev@local.test',
  password: 'Prueba-local-1',
  name: 'Dev Local',
};
const SAMPLE = {
  contact: 'de000000-0000-4000-8000-0000000000c1',
  conversation: 'de000000-0000-4000-8000-0000000000c2',
  message: 'de000000-0000-4000-8000-0000000000c3',
  phone: '+51987654321',
};
const SEED_PHONE_NUMBER_ID = '999888777';

const args = process.argv.slice(2);
const has = (flag) => args.includes(flag);
const option = (flag) => {
  const i = args.indexOf(flag);
  return i === -1 ? undefined : args[i + 1];
};

function fail(message) {
  console.error(`\n${message}`);
  process.exit(1);
}

function run(cmd, cmdArgs, options = {}) {
  return spawnSync(cmd, cmdArgs, { cwd: ROOT, encoding: 'utf8', ...options });
}

/** Valores de `supabase status -o env`, o `null` si no esta en marcha. */
function supabaseStatus() {
  const result = run('supabase', ['status', '-o', 'env']);
  if (result.error?.code === 'ENOENT') {
    fail(
      'No encuentro la CLI de Supabase. Instalala (https://supabase.com/docs/guides/cli) y vuelve a ejecutar.'
    );
  }
  if (result.status !== 0) return null;
  const values = parseEnv(result.stdout);
  return values.API_URL && values.ANON_KEY && values.SERVICE_ROLE_KEY
    ? values
    : null;
}

function localValues() {
  if (has('--from-env')) {
    const need = [
      'NEXT_PUBLIC_SUPABASE_URL',
      'NEXT_PUBLIC_SUPABASE_ANON_KEY',
      'SUPABASE_SERVICE_ROLE_KEY',
    ];
    const missing = need.filter((key) => !process.env[key]);
    if (missing.length) fail(`Faltan en el entorno: ${missing.join(', ')}.`);
    return {
      NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
      SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
      TEST_DB_URL:
        process.env.TEST_DB_URL ??
        'postgresql://postgres:postgres@127.0.0.1:54322/postgres',
    };
  }
  let status = supabaseStatus();
  if (!status && !has('--no-start')) {
    console.log(
      'Arrancando Supabase local (la primera vez descarga imagenes de Docker)...'
    );
    const started = run('pnpm', ['run', 'supabase:start:inbox:test'], {
      stdio: 'inherit',
    });
    if (started.status !== 0) {
      fail(
        'Supabase no arranco. Comprueba que Docker esta abierto y mira el mensaje de arriba.'
      );
    }
    status = supabaseStatus();
  }
  if (!status)
    fail(
      'Supabase local no esta en marcha. Quita --no-start o ejecuta `pnpm supabase:start:inbox:test`.'
    );
  return {
    NEXT_PUBLIC_SUPABASE_URL: status.API_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: status.ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: status.SERVICE_ROLE_KEY,
    TEST_DB_URL:
      status.DB_URL ??
      'postgresql://postgres:postgres@127.0.0.1:54322/postgres',
  };
}

/** Crea el usuario de desarrollo o le pone la contrasena conocida. */
async function ensureDevUser(admin) {
  let userId;
  for (let page = 1; !userId; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({
      page,
      perPage: 200,
    });
    if (error) throw new Error(`No pude leer los usuarios: ${error.message}`);
    userId = data.users.find(
      (u) => u.email?.toLowerCase() === DEV_USER.email
    )?.id;
    if (data.users.length < 200) break;
  }
  if (userId) {
    const { error } = await admin.auth.admin.updateUserById(userId, {
      password: DEV_USER.password,
      email_confirm: true,
    });
    if (error) throw new Error(`No pude fijar la contrasena: ${error.message}`);
    return userId;
  }
  const { data, error } = await admin.auth.admin.createUser({
    email: DEV_USER.email,
    password: DEV_USER.password,
    email_confirm: true,
    user_metadata: { full_name: DEV_USER.name },
  });
  if (error || !data.user)
    throw new Error(`No pude crear el usuario: ${error?.message}`);
  return data.user.id;
}

const check = (label, { error }) => {
  if (error) throw new Error(`${label}: ${error.message}`);
};

async function seedSampleChat(admin, userId) {
  const { data: profile, error } = await admin
    .from('profiles')
    .select('account_id')
    .eq('user_id', userId)
    .maybeSingle();
  if (error || !profile?.account_id) {
    throw new Error(
      'El usuario no tiene empresa: las migraciones no estan aplicadas. Ejecuta `supabase db reset`.'
    );
  }
  const accountId = profile.account_id;
  check(
    'empresa',
    await admin
      .from('accounts')
      .update({ name: 'Cuenta de prueba' })
      .eq('id', accountId)
  );

  const { data: line } = await admin
    .from('whatsapp_config')
    .select('id')
    .eq('phone_number_id', SEED_PHONE_NUMBER_ID)
    .maybeSingle();
  if (!line) {
    console.warn(
      `Aviso: no hay una linea de WhatsApp de prueba (${SEED_PHONE_NUMBER_ID}). Viene de supabase/seed.sql: ` +
        '`supabase db reset` la crea. Sin ella el simulador de mensajes no tiene a donde escribir.'
    );
  }

  check(
    'contacto',
    await admin
      .from('contacts')
      .upsert(
        {
          id: SAMPLE.contact,
          account_id: accountId,
          user_id: userId,
          phone: SAMPLE.phone,
          name: 'Cliente de ejemplo',
        },
        { onConflict: 'id' }
      )
  );
  check(
    'conversacion',
    await admin.from('conversations').upsert(
      {
        id: SAMPLE.conversation,
        account_id: accountId,
        user_id: userId,
        contact_id: SAMPLE.contact,
        status: 'open',
        last_message_text: 'Hola, quiero informacion',
        last_message_at: new Date().toISOString(),
        unread_count: 1,
      },
      { onConflict: 'id' }
    )
  );
  check(
    'mensaje',
    await admin.from('messages').upsert(
      {
        id: SAMPLE.message,
        conversation_id: SAMPLE.conversation,
        sender_type: 'customer',
        content_type: 'text',
        content_text: 'Hola, quiero informacion',
        status: 'delivered',
      },
      { onConflict: 'id' }
    )
  );
}

async function main() {
  const major = Number(process.versions.node.split('.')[0]);
  if (major < 22 || major > 25)
    fail(
      `Node ${process.versions.node}: el proyecto pide Node 22 a 25 (se recomienda 24).`
    );
  if (!existsSync(resolve(ROOT, 'node_modules')))
    fail(
      'Faltan las dependencias: ejecuta `corepack enable && pnpm install --frozen-lockfile`.'
    );

  const envPath = resolve(ROOT, option('--out') ?? '.env.local');
  const existing = existsSync(envPath)
    ? parseEnv(readFileSync(envPath, 'utf8'))
    : null;

  // Si ya hay un .env.local, manda: ni se reescribe ni se siembra otra base.
  if (existing) {
    const url = existing.NEXT_PUBLIC_SUPABASE_URL;
    if (!url)
      fail(
        `${envPath} existe pero no define NEXT_PUBLIC_SUPABASE_URL. Completalo a mano o borralo para generarlo de nuevo.`
      );
    try {
      assertLoopbackUrl(url, 'NEXT_PUBLIC_SUPABASE_URL de tu .env.local');
    } catch (error) {
      fail(`${error.message}\nNo he tocado nada.`);
    }
    loadEnvFile(envPath);
    console.log(`Uso el ${envPath} que ya existe (no se modifica).`);
  } else {
    const local = localValues();
    assertLoopbackUrl(local.NEXT_PUBLIC_SUPABASE_URL, 'Supabase');
    const wrote = writeEnvIfAbsent(envPath, {
      ...local,
      ENCRYPTION_KEY: LOCAL_ENCRYPTION_KEY,
      META_APP_SECRET: 'local-meta-app-secret',
      AUTOMATION_CRON_SECRET: randomBytes(24).toString('hex'),
      NEXT_PUBLIC_APP_LOCALE: 'es',
    });
    if (!wrote)
      fail(
        'Otro proceso creo el .env.local mientras tanto; no lo he tocado. Vuelve a ejecutar.'
      );
    Object.entries(local).forEach(
      ([key, value]) => (process.env[key] ??= value)
    );
    console.log(`Creado ${envPath}`);
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceKey)
    fail('Falta SUPABASE_SERVICE_ROLE_KEY en el entorno de la base local.');
  assertLoopbackUrl(url, 'Supabase');

  const admin = createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  try {
    const userId = await ensureDevUser(admin);
    await seedSampleChat(admin, userId);
  } catch (error) {
    fail(error.message);
  }

  if (existing && existing.ENCRYPTION_KEY !== LOCAL_ENCRYPTION_KEY) {
    console.warn(
      '\nAviso: tu ENCRYPTION_KEY no es la de desarrollo. El token de WhatsApp del seed esta cifrado con la de\n' +
        'desarrollo, asi que `node scripts/dev/simulate-inbound.mjs` devolvera 200 y el mensaje no aparecera.\n' +
        `Para probar el simulador usa ENCRYPTION_KEY=${LOCAL_ENCRYPTION_KEY}`
    );
  }

  console.log(`
Listo.

  pnpm dev          arranca la aplicacion en http://localhost:3000
  pnpm dev:mock     lo mismo, sin salir nunca a Meta ni a la IA

  Entrar:  http://localhost:3000/login
  Correo:  ${DEV_USER.email}
  Clave:   ${DEV_USER.password}

  Estas credenciales solo existen en tu base local.
  Mensaje entrante de prueba:  node scripts/dev/simulate-inbound.mjs --phone-number-id ${SEED_PHONE_NUMBER_ID}
  Guia completa:               docs/desarrollo.md
`);
}

await main();
