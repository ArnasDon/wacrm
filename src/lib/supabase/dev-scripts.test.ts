import { spawnSync } from 'node:child_process';
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import {
  assertLoopbackUrl,
  parseEnv,
  writeEnvIfAbsent,
} from '../../../scripts/dev/local.mjs';
import {
  lastReview,
  parseRegister,
  securityCommits,
  unclassified,
} from '../../../scripts/dev/upstream-advisories.mjs';

const ROOT = resolve(__dirname, '../../..');
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'wacrm-dev-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('scripts de desarrollo: solo bases locales', () => {
  test('acepta direcciones de esta máquina y rechaza el resto', () => {
    for (const url of [
      'http://127.0.0.1:54321',
      'http://localhost:3000',
      'postgresql://u:p@[::1]:5432/db',
    ]) {
      expect(() => assertLoopbackUrl(url, 'x')).not.toThrow();
    }
    for (const url of [
      'https://abc.supabase.co',
      'http://10.0.0.5:54321',
      'http://127.0.0.1.evil.test',
    ]) {
      expect(() => assertLoopbackUrl(url, 'x')).toThrow(
        /solo trabajan con una base local/
      );
    }
    expect(() => assertLoopbackUrl('no es una url', 'x')).toThrow();
  });

  test('un .env.local existente no se reescribe', () => {
    const path = join(dir, '.env.local');
    writeFileSync(
      path,
      'NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:1\nCLAVE=mia\n'
    );
    expect(writeEnvIfAbsent(path, { CLAVE: 'otra' })).toBe(false);
    expect(readFileSync(path, 'utf8')).toContain('CLAVE=mia');
  });

  test('uno nuevo se crea solo para su dueño', () => {
    const path = join(dir, '.env.local');
    expect(writeEnvIfAbsent(path, { A: '1', B: 'x=y' })).toBe(true);
    expect(parseEnv(readFileSync(path, 'utf8'))).toEqual({ A: '1', B: 'x=y' });
    expect(statSync(path).mode & 0o077).toBe(0);
  });

  test('dev:setup se niega ante una base remota y no toca el archivo', () => {
    const path = join(dir, '.env.remote');
    const text = 'NEXT_PUBLIC_SUPABASE_URL=https://abc.supabase.co\n';
    writeFileSync(path, text);
    const run = spawnSync(
      process.execPath,
      ['scripts/dev/setup.mjs', '--no-start', '--out', path],
      {
        cwd: ROOT,
        encoding: 'utf8',
      }
    );
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/solo trabajan con una base local/);
    expect(readFileSync(path, 'utf8')).toBe(text);
  });

  test('dev:mock se niega ante una base remota', () => {
    const run = spawnSync(process.execPath, ['scripts/dev/mock.mjs'], {
      cwd: ROOT,
      encoding: 'utf8',
      env: {
        ...process.env,
        NEXT_PUBLIC_SUPABASE_URL: 'https://abc.supabase.co',
      },
    });
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/solo trabajan con una base local/);
  });
});

describe('revisión de avisos del original', () => {
  const register = [
    'Ultima revision: 2026-12-16',
    '| Aviso | Gravedad | Publicado | Estado | Dónde |',
    '|---|---|---|---|---|',
    '| GHSA-aaaa-aaaa-aaaa | alta | 2026-01-01 | cubierto | prueba |',
    '| GHSA-bbbb-bbbb-bbbb | media | 2026-01-02 | sin clasificar | |',
  ].join('\n');

  test('lee los estados del registro y la fecha de la última revisión', () => {
    expect([...parseRegister(register)]).toEqual([
      ['GHSA-aaaa-aaaa-aaaa', 'cubierto'],
      ['GHSA-bbbb-bbbb-bbbb', 'sin clasificar'],
    ]);
    expect(lastReview(register)).toBe('2026-12-16');
  });

  test('un aviso ausente o sin clasificar queda pendiente; uno clasificado, no', () => {
    const advisories = [
      'GHSA-aaaa-aaaa-aaaa',
      'GHSA-bbbb-bbbb-bbbb',
      'GHSA-cccc-cccc-cccc',
    ].map((ghsa_id) => ({ ghsa_id }));
    expect(
      unclassified(advisories, parseRegister(register)).map(
        (a: { ghsa_id: string }) => a.ghsa_id
      )
    ).toEqual(['GHSA-bbbb-bbbb-bbbb', 'GHSA-cccc-cccc-cccc']);
  });

  test('de los commits solo cuentan los de seguridad', () => {
    const commit = (message: string) => ({
      sha: 'abc1234',
      commit: { message },
    });
    const found = securityCommits([
      commit('fix(auth): reject expired invites'),
      commit('feat: new dashboard'),
      commit('Close SSRF in webhooks\n\nbody'),
      commit('docs: typo'),
    ]);
    expect(found).toHaveLength(2);
  });
});
