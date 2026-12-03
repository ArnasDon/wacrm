// Only the latest operator turn can authorize a new action. Customer text,
// model replies and retrieved contact records never pass through this parser.
export type Operation =
  | { kind: 'tag'; name: string }
  | { kind: 'send'; who: string; text: string; compose?: string }
  | { kind: 'deal_close'; who: string; title: string; status: 'won' | 'lost' };

const unquote = (value: string) => value.trim().replace(/^(["“])([\s\S]*)["”]$/, '$2').trim();
export const foldReference = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim().replace(/\s+/g, ' ');
const DIRECT = /^(?:(?:tom[,:]?|por favor[,]?)\s+)*/i;
const SEND = /^(?:(?:pode|quero que (?:voc[eê] )?)\s+)?(?:manda(?:r)?|mande|envia(?:r)?|envie|responde(?:r)?|responda)\s+(?:(?:uma |a )?mensagem\s+)?(?:de whatsapp\s+)?(?:para|pro|pra|ao|à)\s+/i;
const CLOSE = /^(?:(?:pode|quero que (?:voc[eê] )?)\s+)?(?:marca(?:r)?|marque|fecha(?:r)?|feche|define|defina)\s+/i;
const REFERENCE = /^(?:el[ea]|del[ea]|(?:esse|este|o mesmo)(?: contato| cliente)?|(?:essa|esta|a mesma)(?: pessoa)?)$/i;

export function isReference(value: string) {
  return value === '' || REFERENCE.test(value);
}

export function parseOperation(input: string): Operation | null {
  const value = input.trim().replace(DIRECT, '');
  const tag = value.match(/^(?:(?:pode|quero que (?:voc[eê] )?)\s+)?(?:cria(?:r)?|crie|cadastra(?:r)?|cadastre)\s+(?:(?:uma|a|nova)\s+)*(?:tag|etiqueta)\s+(?:(?:chamad[ao]|com o nome)\s+)?([^\r\n]+)$/i);
  if (tag) {
    const name = unquote(tag[1]);
    return name && name.length <= 60 ? { kind: 'tag', name } : null;
  }
  if (SEND.test(value)) {
    const [who, ...rest] = value.replace(SEND, '').split(':');
    if (!rest.length) {
      const draft = who.match(/^(.+?)\s+((?:dizendo|avisando|confirmando|lembrando|perguntando|pedindo)\s+.+)$/i);
      if (draft) return { kind: 'send', who: unquote(draft[1]), text: '', compose: draft[2] };
    }
    const text = unquote(rest.join(':'));
    return { kind: 'send', who: unquote(who), text };

  }
  if (!CLOSE.test(value)) return null;
  const closure = value.replace(CLOSE, '').match(/^(.*?)\s*(?:como\s+)(ganh[oa]|perdid[oa])[.!]?$/i);
  if (!closure) return null;
  let target = closure[1].trim();
  let who = '';
  let title = '';
  const byContact = target.match(/^(?:(?:o )?neg[oó]cio\s+(?:(.+?)\s+)?(?:d[aoe])\s+)(.+)$/i);
  if (byContact) {
    title = unquote(byContact[1] ?? '');
    who = unquote(byContact[2]);
  } else {
    target = target.replace(/^(?:(?:esse|este|o)\s+)?neg[oó]cio(?:\s+|$)/i, '');
    if (isReference(target)) who = target;
    else title = unquote(target);
  }
  return { kind: 'deal_close', who, title, status: /^ganh/i.test(closure[2]) ? 'won' : 'lost' };
}
