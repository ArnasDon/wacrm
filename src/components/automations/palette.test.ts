// UI-005: los editores, las difusiones y los anuncios usan los tokens de color
// (`destructive`, `success`, `warning`, `info`) y no la paleta de Tailwind. Un
// color que distingue categorías lleva un tono por modo.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(process.cwd(), 'src');
const OWN = [
  'components/automations', 'components/flows', 'components/broadcasts', 'components/interactive',
  'app/(dashboard)/automations', 'app/(dashboard)/flows', 'app/(dashboard)/broadcasts', 'app/(dashboard)/campaigns',
  'lib/automations/templates.ts', 'lib/automations/trigger-meta.ts', 'lib/flows/templates.ts',
];

function sources(path: string): string[] {
  const full = join(SRC, path);
  if (statSync(full).isFile()) return [full];
  return readdirSync(full, { withFileTypes: true }).flatMap((entry) => {
    const inner = join(path, entry.name);
    if (entry.isDirectory()) return sources(inner);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [join(SRC, inner)] : [];
  });
}
const files = OWN.flatMap(sources);
const body = (file: string) => readFileSync(file, 'utf8');

describe('colores de los editores y las difusiones', () => {
  it('no queda ninguna clase de la paleta directa de estado', () => {
    const palette = /\b(?:bg|text|border|ring|fill|stroke|from|to|via|divide|outline|accent|border-l|border-t)-(?:red|rose|amber|yellow|orange|green|emerald|lime|blue|sky|slate|gray|zinc|neutral|stone)-\d{2,3}\b/;
    expect(files.filter((file) => palette.test(body(file)))).toEqual([]);
  });

  it('un color de categoría de texto lleva un tono por modo', () => {
    const lone = /(?<!dark:(?:hover:)?)(?<!hover:)\btext-(?:purple|cyan|indigo|teal|pink|fuchsia|violet)-(?!700\b)\d{2,3}\b/;
    const offenders = files.flatMap((file) => body(file).split('\n').filter((line) => lone.test(line)).map(() => file));
    expect(offenders).toEqual([]);
    const dark = /text-(?:purple|cyan|indigo|teal|pink|fuchsia|violet)-700(?! dark:(?:hover:)?text-)/;
    expect(files.filter((file) => dark.test(body(file)))).toEqual([]);
  });

  it('ni blanco, negro ni hexadecimales fijos', () => {
    const fixed = /\b(?:bg|text|border)-(?:white|black)\b|(?:bg|text|border|ring)-\[#[0-9a-f]{3,8}\]/i;
    expect(files.filter((file) => fixed.test(body(file)))).toEqual([]);
  });

  it('el texto no baja de opacidad ni se atenúa con la clase primaria', () => {
    expect(files.filter((file) => /text-(?:muted-foreground|primary)\/\d+/.test(body(file)))).toEqual([]);
  });

  it('nada late sin fin: los avisos usan motion-ping', () => {
    expect(files.filter((file) => /\banimate-(?:ping|pulse)\b/.test(body(file)))).toEqual([]);
  });
});
