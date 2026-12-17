// COV-014, UI-008: los tres idiomas llevan las mismas claves y los mismos
// parámetros, y el español no mezcla voseo. Sin esto, un idioma se queda atrás
// sin que nadie lo vea hasta que alguien lo abre.
import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import en from '../../messages/en.json';
import es from '../../messages/es.json';
import ko from '../../messages/ko.json';
import { overlay, type Dictionary } from './merge';

const LOCALES = { es, en, ko } as unknown as Record<string, Dictionary>;

function flatten(tree: Dictionary, prefix = ''): Record<string, string> {
  return Object.entries(tree).reduce<Record<string, string>>((all, [key, value]) => {
    if (typeof value === 'string') all[prefix + key] = value;
    else Object.assign(all, flatten(value, `${prefix}${key}.`));
    return all;
  }, {});
}

/** Names an ICU message needs: `{name}`, plural/select arguments, `<tag>`. */
export function parameters(message: string): string[] {
  const found = new Set<string>();
  const block = (text: string, from: number) => {
    let depth = 1;
    let end = from + 1;
    while (end < text.length && depth) {
      if (text[end] === '{') depth++;
      if (text[end] === '}') depth--;
      end++;
    }
    return end;
  };
  const scan = (raw: string) => {
    const text = raw.replace(/'[{}<>](?:[^']|'')*'/g, '');
    for (const tag of text.matchAll(/<\/?([A-Za-z][\w-]*)\s*\/?>/g)) found.add(`<${tag[1]}>`);
    for (let i = 0; i < text.length; i++) {
      if (text[i] !== '{') continue;
      const end = block(text, i);
      const body = text.slice(i + 1, end - 1);
      const [name, kind] = body.split(',').map((part) => part.trim());
      if (name) found.add(name);
      if (kind === 'plural' || kind === 'select' || kind === 'selectordinal') {
        // Branches are `selector {message}`: each message is scanned alone.
        const branches = body.slice(body.indexOf(',', body.indexOf(',') + 1) + 1);
        for (let j = 0; j < branches.length; j++) {
          if (branches[j] !== '{') continue;
          const close = block(branches, j);
          scan(branches.slice(j + 1, close - 1));
          j = close - 1;
        }
      }
      i = end - 1;
    }
  };
  scan(message);
  return [...found].sort();
}

const flat = Object.fromEntries(Object.entries(LOCALES).map(([id, tree]) => [id, flatten(tree)]));
const reference = flat.en;

describe('paridad de idiomas', () => {
  it.each(Object.keys(flat).filter((id) => id !== 'en'))('%s tiene las mismas claves que en', (id) => {
    const keys = new Set(Object.keys(flat[id]));
    expect(Object.keys(reference).filter((key) => !keys.has(key))).toEqual([]);
    expect(Object.keys(flat[id]).filter((key) => !(key in reference))).toEqual([]);
  });

  it.each(Object.keys(flat).filter((id) => id !== 'en'))('%s usa los mismos parámetros que en', (id) => {
    const differences = Object.keys(reference)
      .filter((key) => key in flat[id])
      .filter((key) => parameters(reference[key]).join() !== parameters(flat[id][key]).join())
      .map((key) => `${key}: ${parameters(reference[key])} ≠ ${parameters(flat[id][key])}`);
    expect(differences).toEqual([]);
  });

  it.each(Object.keys(flat))('%s no tiene textos vacíos', (id) => {
    expect(Object.entries(flat[id]).filter(([, text]) => !text.trim()).map(([key]) => key)).toEqual([]);
  });
});

// Un texto que next-intl no entiende sale en pantalla como su clave.
describe('formato', () => {
  it.each(Object.keys(flat))('%s: todos los textos se pueden mostrar', (id) => {
    const broken: string[] = [];
    let key = '';
    const t = createTranslator({
      locale: id,
      messages: LOCALES[id] as never,
      onError: (error) => {
        if (error.code === 'INVALID_MESSAGE') broken.push(key);
      },
    }) as unknown as { rich: (key: string, values: object) => unknown };
    for (key of Object.keys(flat[id])) t.rich(key, {});
    expect(broken).toEqual([]);
    // Las variables de una plantilla se leen tal cual, no son parámetros.
    expect(t.rich('Settings.templates.bodyHint', {})).toContain('{{1}}, {{2}}');
  });
});

describe('español', () => {
  // Imperativos y verbos del voseo; el tuteo no los usa.
  const voseo = /(?<!\p{L})(vos|podés|tenés|querés|sabés|hacés|sos|tocá|usá|creá|elegí|escribí|agregá|ingresá|revisá|probá|seleccioná|pegá|copiá|guardá|descargá|conectá|volvé|esperá|cargá|subí|buscá|abrí|mirá|confirmá|cancelá|eliminá|borrá|editá|activá|desactivá|pausá|iniciá|cerrá|enviá|mandá|asigná|filtrá|ordená|configurá|definí|completá|verificá|asegurate|dejá|poné|andá|entrá|generá|compartí|aplicá|tené|quitá|agregalo|hacelo|probalo|elegilo|usalo)(?!\p{L})/iu;

  it('tutea: no hay voseo', () => {
    expect(Object.entries(flat.es).filter(([, text]) => voseo.test(text)).map(([key]) => key)).toEqual([]);
  });

  it('no deja entidades HTML a la vista', () => {
    expect(Object.entries(flat.es).filter(([, text]) => /&(lt|gt|amp|apos|quot);/.test(text)).map(([key]) => key)).toEqual([]);
  });
});

// LIC-002: ningún texto manda a quien usa la aplicación al dominio ni a los
// repositorios del original. LICENSE y la autoría no se tocan.
describe('marca y dominio', () => {
  it.each(Object.keys(flat))('%s no enlaza al dominio del original', (id) => {
    expect(Object.entries(flat[id]).filter(([, text]) => /wacrm\.tech|ArnasDon/i.test(text)).map(([key]) => key)).toEqual([]);
  });
});

describe('overlay', () => {
  it('muestra el texto en inglés donde falta el del idioma, sin perder los demás', () => {
    const merged = overlay(
      { A: { one: 'one', two: 'two' }, B: 'b' },
      { A: { two: 'dos' } },
    );
    expect(merged).toEqual({ A: { one: 'one', two: 'dos' }, B: 'b' });
  });
});

describe('parameters', () => {
  it('lee argumentos, plurales y etiquetas', () => {
    expect(parameters('{count} {count, plural, =1 {click} other {clicks}} <b>{name}</b>')).toEqual(['<b>', 'count', 'name']);
    expect(parameters("'{'literal'}' sin nada")).toEqual([]);
  });
});
