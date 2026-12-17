// Contraste calculado desde los tokens de globals.css (A11Y-003, A11Y-011,
// UI-005). Las diez combinaciones de modo y acento, más la paleta oscura que
// se aplica por debajo de 1024 px.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compile } from 'tailwindcss';
import { describe, expect, it } from 'vitest';
import { THEMES, THEME_IDS, MODES } from '@/lib/themes';

const css = readFileSync(join(process.cwd(), 'src/app/globals.css'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '');

type Tokens = Record<string, string>;
type Rgb = [number, number, number];

const [everywhere, mobile] = css.split('@media (max-width: 63.99rem)');

/** Declarations of every rule whose selector matches this mode and accent. */
function rules(source: string, mode: string, theme: string, specificity: number): Tokens {
  const tokens: Tokens = {};
  for (const [, selector, body] of source.matchAll(/((?::root|html\[)[^{}]*)\{([^}]*)\}/g)) {
    const matches = selector.split(',').some((part) => {
      const wanted = [...part.matchAll(/data-(mode|theme)="(\w+)"/g)];
      return wanted.length === specificity
        && wanted.every(([, kind, value]) => value === (kind === 'mode' ? mode : theme));
    });
    if (!matches) continue;
    for (const [, name, value] of body.matchAll(/(--[\w-]+):\s*([^;]+);/g)) tokens[name] = value.trim();
  }
  return tokens;
}

function tokensFor(mode: string, theme: string, phone: boolean): Tokens {
  const tokens = { ...rules(everywhere, mode, theme, 1), ...rules(everywhere, mode, theme, 2) };
  return phone ? { ...tokens, ...rules(mobile, mode, theme, 2) } : tokens;
}

function color(tokens: Tokens, name: string): Rgb {
  let value = tokens[name];
  while (value?.startsWith('var(')) value = tokens[value.slice(4, -1)];
  const parts = /^oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)$/.exec(value ?? '');
  if (!parts) throw new Error(`${name}: ${value}`);
  const [L, C, H] = parts.slice(1).map(Number);
  const a = C * Math.cos((H * Math.PI) / 180);
  const b = C * Math.sin((H * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map((x) => {
    const linear = Math.min(1, Math.max(0, x));
    return linear <= 0.0031308 ? 12.92 * linear : 1.055 * linear ** (1 / 2.4) - 0.055;
  }) as Rgb;
}

const over = (top: Rgb, alpha: number, below: Rgb) =>
  top.map((x, i) => x * alpha + below[i] * (1 - alpha)) as Rgb;

function contrast(one: Rgb, other: Rgb) {
  const [high, low] = [one, other]
    .map((rgb) => rgb.map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)))
    .map(([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b)
    .sort((a, b) => b - a);
  return (high + 0.05) / (low + 0.05);
}

const SURFACES = ['--background', '--card', '--card-2', '--popover', '--muted', '--secondary', '--accent'];
/** Tints in use: bg-x/5 to bg-x/20 and bg-primary-soft. */
const TINTS = [0, 0.05, 0.1, 0.12, 0.15, 0.16, 0.2];

const combinations = MODES.flatMap((mode) => THEME_IDS.flatMap((theme) =>
  [false, true].map((phone) => ({ mode, theme, phone, width: phone ? 'móvil' : 'escritorio' }))));

describe.each(combinations)('$mode · $theme · $width', ({ mode, theme, phone }) => {
  const tokens = tokensFor(mode, theme, phone);
  const get = (name: string) => color(tokens, name);
  const failures: string[] = [];
  const need = (minimum: number, label: string, one: Rgb, other: Rgb) => {
    const ratio = contrast(one, other);
    if (ratio < minimum) failures.push(`${label}: ${ratio.toFixed(2)}`);
  };

  it('el texto llega a 4,5:1', () => {
    failures.length = 0;
    for (const surface of SURFACES) {
      for (const name of ['primary', 'success', 'warning', 'info', 'destructive']) {
        for (const tint of TINTS) {
          need(4.5, `${name}-text sobre ${name}/${tint} en ${surface}`,
            get(`--${name}-text`), over(get(`--${name}`), tint, get(surface)));
        }
      }
      // Filas seleccionadas o sin leer: texto secundario sobre bg-primary-soft.
      for (const tint of [0, 0.05, 0.1, phone && mode === 'dark' ? 0.16 : 0.12]) {
        need(4.5, `muted-foreground sobre primary/${tint} en ${surface}`,
          get('--muted-foreground'), over(get('--primary'), tint, get(surface)));
        need(4.5, `foreground sobre primary/${tint} en ${surface}`,
          get('--foreground'), over(get('--primary'), tint, get(surface)));
      }
    }
    // Estados neutros: texto secundario sobre su propio tinte.
    for (const surface of ['--background', '--card', '--popover']) {
      need(4.5, `muted-foreground sobre muted-foreground/0.1 en ${surface}`,
        get('--muted-foreground'), over(get('--muted-foreground'), 0.1, get(surface)));
    }
    for (const name of ['primary', 'success', 'warning', 'info', 'destructive']) {
      need(4.5, `${name}-foreground sobre ${name}`, get(`--${name}-foreground`), get(`--${name}`));
    }
    need(4.5, 'botón principal con hover:bg-primary/90',
      get('--primary-foreground'), over(get('--primary'), 0.9, get('--card')));
    need(4.5, 'botón principal con hover:bg-primary-hover', get('--primary-foreground'), get('--primary-hover'));
    need(4.5, 'botón rojo en hover', get('--destructive-foreground'), get('--destructive-hover'));
    expect(failures).toEqual([]);
  });

  it('el foco, los campos, los interruptores y las casillas llegan a 3:1', () => {
    failures.length = 0;
    for (const surface of SURFACES) {
      for (const name of ['--ring', '--control-border', '--control-on', '--success', '--warning', '--info', '--destructive']) {
        need(3, `${name} en ${surface}`, get(name), get(surface));
      }
    }
    // El pulgar del interruptor y la marca de la casilla.
    need(3, 'pulgar apagado', get('--card'), get('--control-border'));
    need(3, 'pulgar encendido', get('--card'), get('--control-on'));
    need(3, 'marca de la casilla', get('--control-on-foreground'), get('--control-on'));
    expect(failures).toEqual([]);
  });
});

it('las clases de Tailwind usan el token que toca', async () => {
  const source = css.replace(/@import [^;]+;/g, (line) => (line.includes('"tailwindcss"') ? '@tailwind utilities;' : ''));
  const { build } = await compile(source);
  const output = build(['text-primary', 'bg-primary', 'text-destructive', 'text-success', 'border-input', 'bg-input', 'dark:text-info']);
  const value = (name: string) =>
    new RegExp(`\\.${name.replace(':', '\\\\:')} \\{[^}]*?(var\\(--[\\w-]+\\))`).exec(output)?.[1];
  expect(value('text-primary')).toBe('var(--primary-text)');
  expect(value('bg-primary')).toBe('var(--primary)');
  expect(value('text-destructive')).toBe('var(--destructive-text)');
  expect(value('text-success')).toBe('var(--success-text)');
  expect(value('border-input')).toBe('var(--control-border)');
  expect(value('bg-input')).toBe('var(--input)');
  // `dark:` sigue al modo que fija data-mode en <html>.
  expect(output).toMatch(/\.dark\\:text-info \{\s*&:is\(\[data-mode="dark"\] \*\)/);
});

it('los componentes base y la estructura no usan la paleta directa', () => {
  const palette = /\b(?:bg|text|border|ring|fill|stroke)-(?:red|amber|yellow|orange|green|emerald|blue|sky|slate|gray|zinc)-\d{2,3}\b/;
  const own = ['ui', 'layout'].flatMap((folder) => {
    const path = join(process.cwd(), 'src/components', folder);
    return readdirSync(path).filter((file) => /^[^.]+\.tsx$/.test(file)).map((file) => join(path, file));
  });
  expect(own.filter((file) => palette.test(readFileSync(file, 'utf8')))).toEqual([]);
});

it('la muestra de cada tema es su color principal', () => {
  for (const { id, swatch } of THEMES) {
    expect(swatch, id).toBe(rules(everywhere, 'dark', id, 1)['--primary']);
  }
});
