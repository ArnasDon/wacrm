import { describe, expect, it } from 'vitest';
import { typedMenuReplyId } from './menu-reply';

const buttons = {
  node_type: 'send_buttons',
  config: {
    buttons: [
      { reply_id: 'am', title: 'Manhã', next_node_key: 'n1' },
      { reply_id: 'pm', title: 'Tarde', next_node_key: 'n2' },
    ],
  },
};
const list = {
  node_type: 'send_list',
  config: {
    sections: [
      { rows: [{ reply_id: 'r1', title: 'Corte' }] },
      {
        rows: [
          { reply_id: 'r2', title: 'Barba' },
          { reply_id: 'r3', title: 'Combo' },
        ],
      },
    ],
  },
};

describe('typedMenuReplyId', () => {
  it('accepts numbers in the sent order, across list sections', () => {
    expect(typedMenuReplyId(buttons, '1')).toBe('am');
    expect(typedMenuReplyId(buttons, ' 2. ')).toBe('pm');
    expect(typedMenuReplyId(buttons, '2)')).toBe('pm');
    expect(typedMenuReplyId(buttons, '2️⃣')).toBe('pm');
    expect(typedMenuReplyId(list, '3')).toBe('r3');
  });

  it('accepts an exact title, ignoring case', () => {
    expect(typedMenuReplyId(buttons, 'tarde')).toBe('pm');
    expect(typedMenuReplyId(list, 'BARBA')).toBe('r2');
  });

  it('ignores anything else', () => {
    expect(typedMenuReplyId(buttons, '3')).toBeNull();
    expect(typedMenuReplyId(buttons, '0')).toBeNull();
    expect(typedMenuReplyId(buttons, 'quero de manhã')).toBeNull();
    expect(
      typedMenuReplyId({ node_type: 'collect_input', config: {} }, '1')
    ).toBeNull();
  });
});
