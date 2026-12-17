// PERF-008: cada pantalla recibe solo sus textos. Esta prueba sigue las
// importaciones de cada page.tsx y layout.tsx, reúne los espacios que piden
// con useTranslations y exige que los layouts de su ruta los envíen. Sin ella,
// un olvido se vería en pantalla como una clave cruda.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import en from '../../../messages/en.json';
import es from '../../../messages/es.json';
import { mergeMessages, pickMessages, type Messages } from './pick-messages';
import {
  headerIsH1, ROOT_MESSAGES, SECTIONS, SECTIONS_WITHOUT_LAYOUT, SHELL_MESSAGES, type SectionId,
} from './sections';

const SRC = join(process.cwd(), 'src');
const APP = join(SRC, 'app');

interface Scan { imports: string[]; namespaces: string[]; h1: boolean }
const scans = new Map<string, Scan>();

function resolveImport(from: string, specifier: string): string | null {
  const base = specifier.startsWith('@/') ? join(SRC, specifier.slice(2))
    : specifier.startsWith('.') ? resolve(dirname(from), specifier) : null;
  if (!base) return null;
  return ['', '.ts', '.tsx', '/index.ts', '/index.tsx'].map((end) => base + end)
    .find((file) => /\.tsx?$/.test(file) && existsSync(file) && statSync(file).isFile()) ?? null;
}

function scan(file: string): Scan {
  const known = scans.get(file);
  if (known) return known;
  const found: Scan = { imports: [], namespaces: [], h1: false };
  scans.set(file, found);
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true,
    file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const follow = (node: ts.Node | undefined) => {
    const target = node && ts.isStringLiteralLike(node) ? resolveImport(file, node.text) : null;
    if (target) found.imports.push(target);
  };
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly) follow(node.moduleSpecifier);
    if (ts.isExportDeclaration(node) && !node.isTypeOnly) follow(node.moduleSpecifier);
    if (ts.isJsxOpeningLikeElement(node) && node.tagName.getText() === 'h1') found.h1 = true;
    if (ts.isCallExpression(node)) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword) follow(node.arguments[0]);
      if (ts.isIdentifier(node.expression) && node.expression.text === 'useTranslations') {
        const [namespace] = node.arguments;
        if (!namespace || !ts.isStringLiteralLike(namespace)) {
          throw new Error(`${relative(SRC, file)}: useTranslations necesita un espacio literal`);
        }
        found.namespaces.push(namespace.text);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

function reachable(file: string, seen = new Set<string>()): Set<string> {
  if (!seen.has(file)) {
    seen.add(file);
    for (const next of scan(file).imports) reachable(next, seen);
  }
  return seen;
}

const files = readdirSync(APP, { recursive: true, encoding: 'utf8' }).map((file) => join(APP, file));
const pages = files.filter((file) => /\/page\.tsx$/.test(file));
const url = (file: string) =>
  relative(APP, dirname(file)).split('/').filter((part) => !part.startsWith('(')).join('/');
const sectionIds = Object.keys(SECTIONS) as SectionId[];
const ownLayout = (id: SectionId) => {
  const layout = join(APP, '(dashboard)', id, 'layout.tsx');
  return existsSync(layout) ? readFileSync(layout, 'utf8') : '';
};
const hasLayout = (id: SectionId) => new RegExp(`sectionLayout\\(['"]${id}['"]\\)`).test(ownLayout(id));

/** Branches the layouts above this file send. */
function sent(file: string): string[] {
  if (!file.includes('/(dashboard)/')) return [...ROOT_MESSAGES];
  const section = url(file).split('/')[0] as SectionId;
  return [
    ...ROOT_MESSAGES,
    ...SHELL_MESSAGES,
    // Los de otra sección no cuentan aunque hoy viajen con la aplicación:
    // dejarán de llegar cuando esa sección tenga su layout.
    ...(hasLayout(section) || SECTIONS_WITHOUT_LAYOUT.includes(section) ? SECTIONS[section].messages : []),
  ];
}

const screens = files.filter((file) => /\/(page|layout)\.tsx$/.test(file));

describe('textos por ruta', () => {
  it.each(screens.map((file) => [relative(APP, file), file]))('%s recibe todos los que usa', (_name, file) => {
    const available = sent(file);
    const missing = [...reachable(file)].flatMap((used) => scan(used).namespaces
      .filter((namespace) => !available.some((path) => `${namespace}.`.startsWith(`${path}.`)))
      .map((namespace) => `${namespace} (${relative(SRC, used)})`));
    expect([...new Set(missing)]).toEqual([]);
  });

  it('una sección tiene layout propio o consta como pendiente', () => {
    const own = sectionIds.filter(hasLayout);
    // La bandeja tiene un layout de cliente: sus textos van con la aplicación.
    expect([...own, ...SECTIONS_WITHOUT_LAYOUT, 'inbox'].sort()).toEqual([...sectionIds].sort());
    // Y ese layout pone también el título de la ventana.
    for (const id of own) expect(ownLayout(id)).toMatch(new RegExp(`sectionTitle\\(['"]${id}['"]\\)`));
  });

  it('cada ruta declarada existe en el catálogo', () => {
    const paths = [...ROOT_MESSAGES, ...SHELL_MESSAGES, ...sectionIds.flatMap((id) => [...SECTIONS[id].messages])];
    for (const messages of [es, en] as unknown as Messages[]) {
      expect(paths.filter((path) => Object.keys(pickMessages(messages, [path])).length === 0)).toEqual([]);
    }
  });

  it('una pantalla sencilla recibe una fracción del catálogo', () => {
    const size = (value: unknown) => JSON.stringify(value).length;
    const inbox = pickMessages(es as unknown as Messages, sent(join(APP, '(dashboard)/inbox/layout.tsx')));
    expect(size(inbox) / size(es)).toBeLessThan(0.35);
  });
});

describe('un h1 por pantalla', () => {
  it.each(pages.filter((file) => file.includes('/(dashboard)/') && !file.includes('/inbox/'))
    .map((file) => [`/${url(file)}`, file]))('%s', (route, file) => {
    const own = [...reachable(file)].some((used) => !used.includes('/components/layout/') && scan(used).h1);
    expect(headerIsH1(route, false)).toBe(!own);
  });
});

describe('pickMessages', () => {
  const all = { A: { one: '1', two: { deep: '2' } }, B: { three: '3' } };

  it('conserva solo las ramas pedidas, aunque compartan raíz', () => {
    expect(pickMessages(all, ['A.two', 'B', 'A.one'])).toEqual(all);
    expect(pickMessages(all, ['A.two'])).toEqual({ A: { two: { deep: '2' } } });
    expect(pickMessages(all, ['C', 'A.missing'])).toEqual({});
  });

  it('un layout añade textos sin quitar los de arriba', () => {
    expect(mergeMessages({ A: { one: '1' } }, { A: { two: { deep: '2' } }, B: { three: '3' } })).toEqual(all);
  });
});
