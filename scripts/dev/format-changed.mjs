#!/usr/bin/env node
/**
 * Formatea, o comprueba, solo los archivos que tu rama cambia respecto de la
 * base. La regla del proyecto es esa: lo que tocas queda con el formato de
 * `.prettierrc`; lo demas no se reescribe, para que los cambios sean pequenos y
 * los traslados desde el original sigan siendo posibles.
 *
 *   pnpm format:changed                 reescribe tus archivos
 *   pnpm format:changed -- --check      solo comprueba (lo que corre CI en un PR)
 *   pnpm format:changed -- --base main  contra otra base (por defecto origin/main, o main)
 */
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2).filter((a) => a !== '--');
const check = args.includes('--check');
const baseFlag = args.indexOf('--base');

const git = (...a) => spawnSync('git', a, { cwd: ROOT, encoding: 'utf8' });
const ok = (ref) => git('rev-parse', '--verify', '--quiet', ref).status === 0;

const base =
  baseFlag !== -1 ? args[baseFlag + 1] : ['origin/main', 'main'].find(ok);
if (!base || !ok(base)) {
  console.error('No encuentro la rama base. Pasala con --base <rama>.');
  process.exit(2);
}

const lines = (result) => result.stdout.split('\n').filter(Boolean);
// `A...B` needs the common ancestor; a shallow CI checkout lacks it, and there
// the merge commit already holds just the pull request's changes against the base.
const range =
  git('merge-base', base, 'HEAD').status === 0
    ? `${base}...HEAD`
    : `${base}..HEAD`;
const files = new Set([
  ...lines(git('diff', '--name-only', '--diff-filter=ACMR', range)),
  ...lines(git('diff', '--name-only', '--diff-filter=ACMR', 'HEAD')),
  ...lines(git('ls-files', '--others', '--exclude-standard')),
]);

// Code only. Markdown, JSON and YAML keep their hand-made layout (tables, aligned lists).
const CODE = /\.(?:[cm]?[jt]sx?|css)$/;
for (const file of [...files]) if (!CODE.test(file)) files.delete(file);

if (files.size === 0) {
  console.log('Ningun archivo de codigo cambiado respecto de la base.');
  process.exit(0);
}

const prettier = resolve(ROOT, 'node_modules/.bin/prettier');
// `--ignore-unknown` salta lo que prettier no entiende y `.prettierignore` manda.
const result = spawnSync(
  prettier,
  [check ? '--check' : '--write', '--ignore-unknown', ...files],
  {
    cwd: ROOT,
    stdio: 'inherit',
  }
);
if (check && result.status !== 0) {
  console.error(
    '\nHay archivos de tu cambio sin formato. Ejecuta `pnpm format:changed`.'
  );
}
process.exit(result.status ?? 1);
