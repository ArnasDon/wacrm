// AG LABS: on Evolution accounts, button and list messages go out as a
// numbered text menu (see send.ts). This maps the customer's typed answer,
// a number ("2", "2.", "2️⃣") or an option's title, back to the option's
// reply_id so flows advance exactly as if the option had been tapped.

interface MenuOption {
  reply_id: string;
  title?: string;
}

/** Options in the order they were numbered when sent. */
export function menuOptions(node: {
  node_type: string;
  config: Record<string, unknown>;
}): MenuOption[] {
  const cfg = node.config as {
    buttons?: MenuOption[];
    sections?: Array<{ rows?: MenuOption[] }>;
  };
  if (node.node_type === 'send_buttons') return cfg.buttons ?? [];
  if (node.node_type === 'send_list') {
    return (cfg.sections ?? []).flatMap((s) => s.rows ?? []);
  }
  return [];
}

const KEYCAP = /^([0-9])\uFE0F?\u20E3$/u;

function typedNumber(text: string): number | null {
  if (text === '🔟') return 10;
  const keycap = KEYCAP.exec(text);
  if (keycap) return Number(keycap[1]);
  const m = /^(\d{1,2})[.)]?$/.exec(text);
  return m ? Number(m[1]) : null;
}

export function typedMenuReplyId(
  node: { node_type: string; config: Record<string, unknown> },
  text: string
): string | null {
  const options = menuOptions(node);
  if (!options.length) return null;
  const answer = text.trim();
  const n = typedNumber(answer);
  if (n !== null) return options[n - 1]?.reply_id ?? null;
  const normalized = answer.toLocaleLowerCase();
  const byTitle = options.filter(
    (o) => o.title?.trim().toLocaleLowerCase() === normalized
  );
  return byTitle.length === 1 ? byTitle[0].reply_id : null;
}
