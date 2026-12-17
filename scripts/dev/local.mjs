/**
 * Piezas comunes de los scripts de desarrollo. Todos trabajan solo contra una
 * base local y ninguno pisa un `.env.local` que ya exista.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

/** Clave de cifrado de desarrollo: la que usa el token de `supabase/seed.sql`. */
export const LOCAL_ENCRYPTION_KEY =
  '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff';

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

/** Lanza si la URL no apunta a esta maquina. */
export function assertLoopbackUrl(value, what) {
  let host;
  try {
    host = new URL(value).hostname;
  } catch {
    throw new Error(`${what}: la direccion no es valida.`);
  }
  if (!LOOPBACK.has(host)) {
    throw new Error(
      `${what} apunta a ${host}. Estos comandos solo trabajan con una base local (127.0.0.1 o localhost).`
    );
  }
}

/** Lee `KEY=valor` de un archivo, sin pisar lo que ya este en el entorno. */
export function parseEnv(text) {
  const values = {};
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    values[trimmed.slice(0, eq).trim()] = trimmed
      .slice(eq + 1)
      .trim()
      .replace(/^["']|["']$/g, '');
  }
  return values;
}

export function loadEnvFile(path) {
  if (!existsSync(path)) return;
  for (const [key, value] of Object.entries(
    parseEnv(readFileSync(path, 'utf8'))
  )) {
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

/**
 * Escribe `.env.local` solo si no existe. Devuelve `false` y no toca nada si ya
 * hay uno.
 */
export function writeEnvIfAbsent(path, values) {
  if (existsSync(path)) return false;
  const text = `${Object.entries(values)
    .map(([key, value]) => `${key}=${value}`)
    .join('\n')}\n`;
  // `wx`: falla en vez de sobrescribir si alguien lo crea entre medias.
  writeFileSync(path, text, { flag: 'wx', mode: 0o600 });
  return true;
}
