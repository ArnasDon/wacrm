// UI-004, UX-010: en ninguna pantalla hay texto visible escrito en el
// componente ni que llegue tal cual del servidor o de la base de datos. Recorre el árbol de cada archivo; lo que busca es lo que ve la persona.
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SRC = join(process.cwd(), 'src');
const OWN = ['components', 'app', 'hooks'];
const NOT_OURS = /\.test\.tsx?$/;

const files = OWN.flatMap((dir) => readdirSync(join(SRC, dir), { recursive: true, encoding: 'utf8' })
  .map((file) => join(SRC, dir, file))
  .filter((file) => /\.tsx?$/.test(file) && !/^app\/api\//.test(relative(SRC, file)) && !NOT_OURS.test(file)));

/** Names that are the same in every language. */
const PROPER = /^(WhatsApp|WhatsApp Business|Meta|Google Ads|Meta Ads|CRM|PNG|JPG|WebP|CSV|JSONL|URL|API|ID|OTP|TOTP|PIN|SMS|JSON|HTML|Ada Lovelace)$/i;
/** Example values and identifiers (`act_123`, `en_US`, `EAAG...`) are not prose. */
const CODE_LIKE = /[_\d]|\.\.\./;
const readable = (text: string) => {
  const clean = text.replace(/&\w+;/g, ' ').replace(/\s+/g, ' ').trim();
  return /\p{L}{2,}/u.test(clean) && !PROPER.test(clean) && !CODE_LIKE.test(clean) ? clean : null;
};

const VISIBLE_ATTRIBUTES = new Set(['title', 'aria-label', 'placeholder', 'alt', 'label', 'description']);
const NOTICES = /^toast(\.(error|success|info|warning|message))?$/;
/** Where the server, the database or the browser put their own sentence. */
const FOREIGN = /^(error|message|warning|error_message|last_error)$/;

/** Whether the value of an expression can be one of those sentences: `x.error`,
 *  `x.error ?? t('…')`, `\`${x.message}\``, or a constant that holds one. A call
 *  translates it (`tErrors(dbErrorKey(error))`), so it is not followed inside,
 *  except for the values of a text: `t('failed', { reason: x.error })`. */
function foreign(node: ts.Expression | undefined, constants: Map<string, ts.Expression>, depth = 0): boolean {
  if (!node || depth > 8) return false;
  const inside = (next: ts.Expression | undefined) => foreign(next, constants, depth + 1);
  if (ts.isPropertyAccessExpression(node)) return FOREIGN.test(node.name.text);
  if (ts.isIdentifier(node)) return inside(constants.get(node.text));
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node)) return inside(node.expression);
  if (ts.isConditionalExpression(node)) return inside(node.whenTrue) || inside(node.whenFalse);
  if (ts.isBinaryExpression(node)) {
    const operator = node.operatorToken.kind;
    if (operator === ts.SyntaxKind.AmpersandAmpersandToken) return inside(node.right);
    return [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.PlusToken].includes(operator)
      && (inside(node.left) || inside(node.right));
  }
  if (ts.isTemplateExpression(node)) return node.templateSpans.some((span) => inside(span.expression));
  if (ts.isCallExpression(node) && node.expression.getText() === 'String') return inside(node.arguments[0]);
  if (ts.isCallExpression(node)) {
    return node.arguments.some((arg) => ts.isObjectLiteralExpression(arg) && arg.properties.some((property) =>
      ts.isPropertyAssignment(property) ? inside(property.initializer)
        : ts.isShorthandPropertyAssignment(property) && inside(property.name)));
  }
  return false;
}
/** Quoted on purpose, and presented as such: what Meta answered, and the
 *  technical detail in the history of an automation. */
const QUOTED = /^t\(["'](errorDetail)["'],/;

function offenders(file: string, code = readFileSync(file, 'utf8')): string[] {
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, /x$/.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const constants = new Map<string, ts.Expression>();
  const collect = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) constants.set(node.name.text, node.initializer);
    ts.forEachChild(node, collect);
  };
  collect(source);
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
      if (foreign(first, constants)) report(node, 'aviso con texto del servidor', node.getText());
    }
    if (ts.isCallExpression(node) && /^set(Error|Message|Notice|ConflictMessage)$/.test(node.expression.getText())) {
      const [first] = node.arguments;
      if (foreign(first, constants)) report(node, 'error con texto ajeno', first.getText());
      if (first && ts.isStringLiteralLike(first) && readable(first.text)) report(node, 'error con texto fijo', first.text);
    }
    if (ts.isJsxExpression(node) && (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))
      && foreign(node.expression, constants) && !QUOTED.test(node.expression!.getText())) {
      report(node, 'texto ajeno en JSX', node.getText());
    }
    if (ts.isNewExpression(node) && node.expression.getText() === 'Error') {
      const [first] = node.arguments ?? [];
      if (first && ts.isStringLiteralLike(first) && readable(first.text) && !/must be called inside/.test(first.text)) report(node, 'Error visible con texto fijo', first.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

describe('lo que busca', () => {
  it.each([
    ["toast.error(data.error ?? t('failed'))"],
    ["toast.error(j?.error ?? t('failed'))"],
    ["toast.error(err instanceof Error && err.message ? err.message : t('failed'))"],
    ["const reason = payload?.error || `HTTP ${res.status}`; toast.error(t('failed', { reason }))"],
    ["toast.warning(data.warning)"],
    ["setError(`${t('failed')}: ${error.message}`)"],
    ["const a = <p>{log.error_message ?? '-'}</p>"],
  ])('%s', (code) => {
    expect(offenders(join(SRC, 'x.tsx'), code)).toHaveLength(1);
  });
  it.each([
    ["toast.error(tErrors(statusErrorKey(res.status)))"],
    ["if (error) toast.error(tErrors(dbErrorKey(error)))"],
    ["const a = <p>{sync.error ? t('failed') : null}</p>"],
  ])('deja pasar %s', (code) => {
    expect(offenders(join(SRC, 'x.tsx'), code)).toEqual([]);
  });
});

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
