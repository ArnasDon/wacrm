// UI-004, UX-010: en las pantallas de este frente ningún texto visible va
// escrito en el componente ni llega tal cual del servidor o de la base de
// datos. Recorre el árbol de cada archivo; lo que busca es lo que ve la persona.
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SRC = join(process.cwd(), 'src');
const OWN = [
  'components/settings',
  'components/agents',
  'app/(dashboard)/agents',
  'app/(auth)',
  'app/join',
];
/** El frente de IA es de otro dueño: sus textos se piden aparte. */
const NOT_OURS = /settings\/ai-[\w-]+\.tsx$|settings-rail\.tsx$|\.test\.tsx?$/;

const files = OWN.flatMap((dir) => readdirSync(join(SRC, dir), { recursive: true, encoding: 'utf8' })
  .map((file) => join(SRC, dir, file))
  .filter((file) => /\.tsx$/.test(file) && !NOT_OURS.test(file)));

/** Names that are the same in every language. */
const PROPER = /^(WhatsApp|Meta|Google Ads|Meta Ads|CRM|PNG|JPG|WebP|CSV|JSONL|URL|API|ID|OTP|TOTP|PIN|SMS|JSON|HTML|Ada Lovelace)$/i;
/** Example values and identifiers (`act_123`, `en_US`, `EAAG...`) are not prose. */
const CODE_LIKE = /[_\d]|\.\.\./;
const readable = (text: string) => {
  const clean = text.replace(/&\w+;/g, ' ').replace(/\s+/g, ' ').trim();
  return /\p{L}{2,}/u.test(clean) && !PROPER.test(clean) && !CODE_LIKE.test(clean) ? clean : null;
};

const VISIBLE_ATTRIBUTES = new Set(['title', 'aria-label', 'placeholder', 'alt', 'label', 'description']);
const NOTICES = /^toast(\.(error|success|info|warning|message))?$/;

function offenders(file: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const report = (node: ts.Node, why: string, text: string) => {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart());
    found.push(`${relative(SRC, file)}:${line + 1} ${why}: ${text.slice(0, 60)}`);
  };
  const visit = (node: ts.Node) => {
    if (ts.isJsxText(node)) {
      const text = readable(node.text);
      if (text) report(node, 'texto en JSX', text);
    }
    if (ts.isJsxAttribute(node) && VISIBLE_ATTRIBUTES.has(node.name.getText()) && node.initializer
      && ts.isStringLiteral(node.initializer)) {
      const text = readable(node.initializer.text);
      if (text) report(node, `atributo ${node.name.getText()}`, text);
    }
    if (ts.isCallExpression(node) && NOTICES.test(node.expression.getText())) {
      const [first] = node.arguments;
      if (first && (ts.isStringLiteralLike(first) || ts.isTemplateExpression(first))) {
        const text = readable(ts.isStringLiteralLike(first) ? first.text : first.getText());
        if (text) report(node, 'aviso con texto fijo', text);
      }
      // Lo que llega del servidor o de la base de datos no se enseña.
      if (node.arguments.some((arg) => /\b(payload|data|json|body|err|error|updateError|uploadError|emailError)\w*\??\.(error|message)\b/.test(arg.getText()))) {
        report(node, 'aviso con texto del servidor', node.getText());
      }
    }
    if (ts.isCallExpression(node) && /^set(Error|Message|Notice|ConflictMessage)$/.test(node.expression.getText())) {
      const [first] = node.arguments;
      if (first && /\.(message|error)\b/.test(first.getText())) report(node, 'error con texto ajeno', first.getText());
      if (first && ts.isStringLiteralLike(first) && readable(first.text)) report(node, 'error con texto fijo', first.text);
    }
    if (ts.isNewExpression(node) && node.expression.getText() === 'Error') {
      const [first] = node.arguments ?? [];
      if (first && ts.isStringLiteralLike(first) && readable(first.text)) report(node, 'Error visible con texto fijo', first.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

describe('textos fuera de los componentes', () => {
  it.each(files.map((file) => [relative(SRC, file), file]))('%s', (_name, file) => {
    expect(offenders(file)).toEqual([]);
  });
});

// UI-008: fechas y números con el idioma de la pantalla, no con uno fijo.
describe('formatos', () => {
  it.each(files.map((file) => [relative(SRC, file), file]))('%s no fija el idioma de una fecha', (_name, file) => {
    expect(readFileSync(file, 'utf8').match(/toLocale(Date|Time)?String\(\s*(['"][a-z]{2}(-[A-Z]{2})?['"]|undefined)/g) ?? []).toEqual([]);
  });
});
