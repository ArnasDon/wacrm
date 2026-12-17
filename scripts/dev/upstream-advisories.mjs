#!/usr/bin/env node
/**
 * Revision semanal de los avisos del repositorio original (UPS-014).
 *
 *   pnpm audit:upstream                 lista avisos sin clasificar y arreglos nuevos
 *   pnpm audit:upstream -- --strict     sale con error si hay un aviso sin clasificar
 *   pnpm audit:upstream -- --mark-reviewed   anota hoy como fecha de ultima revision
 *
 * Usa la API publica de GitHub sin clave (60 consultas por hora de sobra) y no
 * necesita ningun servicio de pago ni activar nada en GitHub. Con `GITHUB_TOKEN`
 * en el entorno solo sube el limite. El registro donde se clasifica cada aviso es
 * docs/security/upstream-advisories.md.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const UPSTREAM = 'ArnasDon/wacrm';
export const REGISTER = resolve(ROOT, 'docs/security/upstream-advisories.md');
const REVIEW_LINE = /^Ultima revision: (\d{4}-\d{2}-\d{2})/m;
const SECURITY_COMMIT =
  /^(fix|security)(\(|:|!)|\b(security|vulnerab|ghsa|cve|ssrf|idor|xss|injection)\b/i;

/** Filas `| GHSA-... | ... | estado |` del registro: id -> estado. */
export function parseRegister(text) {
  const rows = new Map();
  for (const line of text.split('\n')) {
    const cells = line.split('|').map((c) => c.trim());
    if (cells.length < 6 || !/^GHSA-/.test(cells[1])) continue;
    rows.set(cells[1], cells[4].toLowerCase());
  }
  return rows;
}

export function lastReview(text) {
  return REVIEW_LINE.exec(text)?.[1] ?? null;
}

/** Avisos del original que el registro no tiene, o que siguen "sin clasificar". */
export function unclassified(advisories, register) {
  return advisories.filter((a) => {
    const state = register.get(a.ghsa_id);
    return state === undefined || state === 'sin clasificar';
  });
}

/** Commits cuyo asunto suena a seguridad. */
export function securityCommits(commits) {
  return commits.filter((c) =>
    SECURITY_COMMIT.test(c.commit.message.split('\n')[0])
  );
}

async function github(path) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'wacrm-upstream-review',
  };
  if (process.env.GITHUB_TOKEN)
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const response = await fetch(
    `https://api.github.com/repos/${UPSTREAM}${path}`,
    { headers }
  );
  if (!response.ok)
    throw new Error(`GitHub respondio ${response.status} en ${path}`);
  return response.json();
}

async function main() {
  const args = process.argv.slice(2);
  const register = readFileSync(REGISTER, 'utf8');
  const since = lastReview(register);

  const advisories = await github('/security-advisories?per_page=100');
  const pending = unclassified(advisories, parseRegister(register));

  console.log(
    `Avisos publicados en ${UPSTREAM}: ${advisories.length}. Sin clasificar: ${pending.length}.`
  );
  for (const a of pending) {
    console.log(
      `  ${a.ghsa_id}  ${a.severity}  ${a.published_at.slice(0, 10)}  ${a.summary}\n    ${a.html_url}`
    );
  }

  if (since) {
    const commits = securityCommits(
      await github(`/commits?since=${since}T00:00:00Z&per_page=100`)
    );
    console.log(
      `\nArreglos de seguridad en el original desde ${since}: ${commits.length}.`
    );
    for (const c of commits) {
      console.log(`  ${c.sha.slice(0, 7)}  ${c.commit.message.split('\n')[0]}`);
    }
    console.log(
      'Cada uno se anota como portado, descartado o no aplica, con su motivo, en el registro.'
    );
  }

  if (args.includes('--mark-reviewed')) {
    const today = new Date().toISOString().slice(0, 10);
    writeFileSync(
      REGISTER,
      register.replace(REVIEW_LINE, `Ultima revision: ${today}`)
    );
    console.log(`\nUltima revision: ${today}`);
  }
  if (args.includes('--strict') && pending.length > 0) process.exit(1);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(2);
  });
}
