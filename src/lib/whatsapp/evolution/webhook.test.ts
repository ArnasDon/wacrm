import { describe, expect, it } from 'vitest';
import {
  evolutionConnectionUpdate,
  evolutionEventName,
  evolutionMediaId,
  evolutionUpdateToMeta,
  evolutionUpsertToMeta,
  isEvolutionMediaId,
  parseEvolutionMediaId,
  phoneFromJid,
} from './webhook';

const INSTANCE = 'wacrm-abc';
const PNID = 'evo:wacrm-abc';
const JID = '5511999990000@s.whatsapp.net';

function upsert(
  message: Record<string, unknown>,
  key: Record<string, unknown> = {}
) {
  return {
    key: { remoteJid: JID, fromMe: false, id: '3EB0AAA', ...key },
    pushName: 'Maria',
    message,
    messageType: Object.keys(message)[0],
    messageTimestamp: 1764540000,
  };
}

function only(data: unknown) {
  const bodies = evolutionUpsertToMeta(data, INSTANCE, PNID);
  expect(bodies).toHaveLength(1);
  const value = bodies[0].entry[0].changes[0].value;
  return { value, message: value.messages![0] };
}

describe('media ids', () => {
  it('round-trips and rejects foreign ids', () => {
    const id = evolutionMediaId(INSTANCE, '3EB0AAA');
    expect(id).toBe('evo.wacrm-abc.3EB0AAA');
    expect(isEvolutionMediaId(id)).toBe(true);
    expect(parseEvolutionMediaId(id)).toEqual({
      instance: INSTANCE,
      messageId: '3EB0AAA',
    });
    expect(isEvolutionMediaId('1234567890')).toBe(false);
    expect(isEvolutionMediaId('evo.wacrm-abc.../etc')).toBe(false);
    expect(() => evolutionMediaId(INSTANCE, 'a/b')).toThrow();
  });
});

describe('evolutionEventName', () => {
  it('accepts both spellings', () => {
    expect(evolutionEventName('messages.upsert')).toBe('messages.upsert');
    expect(evolutionEventName('MESSAGES_UPSERT')).toBe('messages.upsert');
    expect(evolutionEventName('CONNECTION_UPDATE')).toBe('connection.update');
    expect(evolutionEventName('chats.upsert')).toBe('other');
    expect(evolutionEventName(undefined)).toBe('other');
  });
});

describe('phoneFromJid', () => {
  it('keeps one-to-one chats only', () => {
    expect(phoneFromJid(JID)).toBe('5511999990000');
    expect(phoneFromJid('5511999990000:12@s.whatsapp.net')).toBe(
      '5511999990000'
    );
    expect(phoneFromJid('1203630@g.us')).toBeNull();
    expect(phoneFromJid('status@broadcast')).toBeNull();
    expect(phoneFromJid('123456@lid', JID)).toBe('5511999990000');
    expect(phoneFromJid('123456@lid')).toBeNull();
  });
});

describe('evolutionUpsertToMeta', () => {
  it('converts a text message into the Meta envelope', () => {
    const bodies = evolutionUpsertToMeta(
      upsert({ conversation: 'Oi' }),
      INSTANCE,
      PNID
    );
    expect(bodies).toEqual([
      {
        object: 'whatsapp_business_account',
        entry: [
          {
            id: PNID,
            changes: [
              {
                field: 'messages',
                value: {
                  messaging_product: 'whatsapp',
                  metadata: { display_phone_number: '', phone_number_id: PNID },
                  contacts: [
                    { profile: { name: 'Maria' }, wa_id: '5511999990000' },
                  ],
                  messages: [
                    {
                      id: '3EB0AAA',
                      from: '5511999990000',
                      timestamp: '1764540000',
                      type: 'text',
                      text: { body: 'Oi' },
                    },
                  ],
                },
              },
            ],
          },
        ],
      },
    ]);
  });

  it('keeps reply context from extended text', () => {
    const { message } = only(
      upsert({
        extendedTextMessage: {
          text: 'Sim',
          contextInfo: { stanzaId: 'ORIG1' },
        },
      })
    );
    expect(message).toMatchObject({
      type: 'text',
      text: { body: 'Sim' },
      context: { id: 'ORIG1' },
    });
  });

  it('maps media to evo media ids', () => {
    const img = only(
      upsert({ imageMessage: { mimetype: 'image/jpeg', caption: 'foto' } })
    );
    expect(img.message).toMatchObject({
      type: 'image',
      image: {
        id: 'evo.wacrm-abc.3EB0AAA',
        mime_type: 'image/jpeg',
        caption: 'foto',
      },
    });
    const audio = only(
      upsert({
        audioMessage: { mimetype: 'audio/ogg; codecs=opus', ptt: true },
      })
    );
    expect(audio.message).toMatchObject({
      type: 'audio',
      audio: { mime_type: 'audio/ogg' },
    });
    const doc = only(
      upsert({
        documentWithCaptionMessage: {
          message: {
            documentMessage: {
              mimetype: 'application/pdf',
              fileName: 'a.pdf',
              caption: 'nota',
            },
          },
        },
      })
    );
    expect(doc.message).toMatchObject({
      type: 'document',
      document: {
        mime_type: 'application/pdf',
        filename: 'a.pdf',
        caption: 'nota',
      },
    });
    const sticker = only(upsert({ stickerMessage: {} }));
    expect(sticker.message).toMatchObject({
      type: 'sticker',
      sticker: { mime_type: 'image/webp' },
    });
    const video = only(
      upsert({
        ephemeralMessage: {
          message: { videoMessage: { mimetype: 'video/mp4' } },
        },
      })
    );
    expect(video.message.type).toBe('video');
  });

  it('maps location, reactions and interactive replies', () => {
    expect(
      only(
        upsert({
          locationMessage: {
            degreesLatitude: -23.5,
            degreesLongitude: -46.6,
            name: 'Loja',
          },
        })
      ).message
    ).toMatchObject({
      type: 'location',
      location: { latitude: -23.5, longitude: -46.6, name: 'Loja' },
    });
    expect(
      only(upsert({ reactionMessage: { key: { id: 'OUT1' }, text: '❤️' } }))
        .message
    ).toEqual(
      expect.objectContaining({
        type: 'reaction',
        reaction: { message_id: 'OUT1', emoji: '❤️' },
      })
    );
    expect(
      only(
        upsert({
          buttonsResponseMessage: {
            selectedButtonId: 'yes',
            selectedDisplayText: 'Sim',
          },
        })
      ).message.interactive
    ).toEqual({
      type: 'button_reply',
      button_reply: { id: 'yes', title: 'Sim' },
    });
    expect(
      only(
        upsert({
          listResponseMessage: {
            title: 'Corte',
            singleSelectReply: { selectedRowId: 'r1' },
          },
        })
      ).message.interactive
    ).toEqual({ type: 'list_reply', list_reply: { id: 'r1', title: 'Corte' } });
    expect(
      only(
        upsert({
          templateButtonReplyMessage: {
            selectedId: 'p1',
            selectedDisplayText: 'Quero',
          },
        })
      ).message.button
    ).toEqual({ text: 'Quero', payload: 'p1' });
  });

  it('marks unknown content as unsupported with the Evolution type', () => {
    const { message } = only(
      upsert({ newKindMessage: { foo: 1 }, messageContextInfo: {} })
    );
    expect(message.type).toBe('unsupported');
    expect(message.errors?.[0]).toMatchObject({
      code: 131051,
      message: 'Evolution message type: newKindMessage',
    });
  });

  const textOf = (message: Record<string, unknown>) => {
    const { message: m } = only(upsert({ ...message, messageContextInfo: {} }));
    expect(m.type).toBe('text');
    return m.text?.body;
  };

  it("shows a business template's text and link buttons", () => {
    expect(
      textOf({
        templateMessage: {
          templateId: '1',
          hydratedTemplate: {
            imageMessage: { mimetype: 'image/jpeg' },
            hydratedContentText: 'Oi, Antonio. Você tem 2 novas atualizações.',
            hydratedFooterText: 'TikTok',
            hydratedButtons: [{ index: 0, urlButton: { displayText: 'Ver detalhes', url: 'https://w.meta.me/s/x' } }],
          },
        },
      })
    ).toBe('Oi, Antonio. Você tem 2 novas atualizações.\n\nTikTok\n\nVer detalhes: https://w.meta.me/s/x');
  });

  it('shows interactive messages and replies to them as text', () => {
    expect(
      textOf({ interactiveMessage: { header: { title: 'Anúncio' }, body: { text: 'Preencha o formulário.' } } })
    ).toBe('Anúncio\n\nPreencha o formulário.');
    expect(textOf({ interactiveResponseMessage: { body: { text: 'Sent', format: 1 } } })).toBe('Sent');
  });

  it('shows shared contacts with name and number', () => {
    expect(
      textOf({
        contactMessage: {
          displayName: 'H2i Marketing',
          vcard: 'BEGIN:VCARD\nVERSION:3.0\nFN:H2i Marketing\nTEL;waid=556499258504:+55 64 99925-8504\nEND:VCARD',
        },
      })
    ).toBe('Contato: H2i Marketing · +55 64 99925-8504');
    expect(
      textOf({
        contactsArrayMessage: {
          contacts: [
            { displayName: 'Jorcilon', vcard: 'BEGIN:VCARD\nFN:Jorcilon\nitem1.TEL;waid=556492439450:+55 64 9243-9450\nEND:VCARD' },
            { displayName: 'Ana', vcard: 'BEGIN:VCARD\nFN:Ana\nEND:VCARD' },
          ],
        },
      })
    ).toBe('Contatos:\nJorcilon · +55 64 9243-9450\nAna');
  });

  it('shows polls with their options', () => {
    expect(
      textOf({ pollCreationMessageV3: { name: 'Vai?', options: [{ optionName: 'Vou' }, { optionName: 'Não' }] } })
    ).toBe('Enquete: Vai?\n\n• Vou\n• Não');
  });

  it('opens album items like any other photo', () => {
    const { message } = only(
      upsert({ associatedChildMessage: { message: { imageMessage: { mimetype: 'image/jpeg', caption: 'foto 1' } } } })
    );
    expect(message.type).toBe('image');
    expect(message.image?.caption).toBe('foto 1');
  });

  it('skips what has nothing to show: album headers, placeholders, encrypted edits and votes', () => {
    for (const message of [
      { albumMessage: { expectedImageCount: 2 } },
      { placeholderMessage: { type: 0 } },
      { secretEncryptedMessage: { encPayload: 'x', secretEncType: 2 } },
      { pollUpdateMessage: { vote: {} } },
      { messageHistoryNotice: {} },
    ]) {
      expect(evolutionUpsertToMeta(upsert({ ...message, messageContextInfo: {} }), INSTANCE, PNID)).toEqual([]);
    }
  });

  it('turns our own messages into coexistence echoes', () => {
    const [body] = evolutionUpsertToMeta(
      upsert({ conversation: 'enviado do celular' }, { fromMe: true }),
      INSTANCE,
      PNID
    );
    const change = body.entry[0].changes[0];
    expect(change.field).toBe('smb_message_echoes');
    expect(change.value.messages).toBeUndefined();
    expect(change.value.contacts).toBeUndefined();
    const [echo] = change.value.message_echoes ?? [];
    expect(echo).toMatchObject({
      id: '3EB0AAA',
      from: '',
      type: 'text',
      text: { body: 'enviado do celular' },
    });
    expect(echo.to).toMatch(/^\d+$/);
  });

  it('skips reactions we sent', () => {
    expect(
      evolutionUpsertToMeta(
        upsert(
          { reactionMessage: { key: { id: 'X' }, text: '👍' } },
          { fromMe: true }
        ),
        INSTANCE,
        PNID
      )
    ).toEqual([]);
  });

  it('skips group, status, protocol and LID-only messages', () => {
    const skipped = [
      upsert({ conversation: 'x' }, { remoteJid: '1203630@g.us' }),
      upsert({ conversation: 'x' }, { remoteJid: 'status@broadcast' }),
      upsert({ conversation: 'x' }, { remoteJid: '99@lid' }),
      upsert({ protocolMessage: { type: 0 } }),
      upsert({ messageContextInfo: {} }),
      { key: { remoteJid: JID }, message: { conversation: 'no id' } },
    ];
    expect(evolutionUpsertToMeta(skipped, INSTANCE, PNID)).toEqual([]);
  });

  it('uses the phone fallback for LID senders and handles arrays', () => {
    const bodies = evolutionUpsertToMeta(
      [
        upsert(
          { conversation: 'a' },
          { remoteJid: '99@lid', remoteJidAlt: JID, id: 'A1' }
        ),
        upsert({ conversation: 'b' }, { id: 'B1' }),
      ],
      INSTANCE,
      PNID
    );
    expect(
      bodies.map((b) => b.entry[0].changes[0].value.messages![0].id)
    ).toEqual(['A1', 'B1']);
    expect(bodies[0].entry[0].changes[0].value.messages![0].from).toBe(
      '5511999990000'
    );
  });

  it('rejects an invalid instance', () => {
    expect(
      evolutionUpsertToMeta(upsert({ conversation: 'x' }), 'Bad Name', PNID)
    ).toEqual([]);
  });
});

describe('evolutionUpdateToMeta', () => {
  it('maps receipts for our messages', () => {
    const body = evolutionUpdateToMeta(
      [
        { keyId: 'OUT1', remoteJid: JID, fromMe: true, status: 'DELIVERY_ACK' },
        { keyId: 'OUT2', remoteJid: JID, fromMe: true, status: 'READ' },
        { keyId: 'OUT3', remoteJid: JID, fromMe: true, status: 'PLAYED' },
        { keyId: 'IN1', remoteJid: JID, fromMe: false, status: 'READ' },
        { keyId: 'OUT4', remoteJid: JID, fromMe: true, status: 'PENDING' },
      ],
      PNID
    );
    const statuses = body!.entry[0].changes[0].value.statuses!;
    expect(statuses.map((s) => [s.id, s.status, s.recipient_id])).toEqual([
      ['OUT1', 'delivered', '5511999990000'],
      ['OUT2', 'read', '5511999990000'],
      ['OUT3', 'read', '5511999990000'],
    ]);
  });

  it('returns null when nothing applies', () => {
    expect(
      evolutionUpdateToMeta({ keyId: 'X', fromMe: false, status: 'READ' }, PNID)
    ).toBeNull();
    expect(evolutionUpdateToMeta(null, PNID)).toBeNull();
  });
});

describe('evolutionConnectionUpdate', () => {
  it('reads state, phone and profile name', () => {
    expect(
      evolutionConnectionUpdate({
        state: 'open',
        wuid: JID,
        profileName: 'Loja',
      })
    ).toEqual({ state: 'open', phone: '5511999990000', profileName: 'Loja' });
    expect(evolutionConnectionUpdate({ state: 'refused' })?.state).toBe(
      'close'
    );
    expect(evolutionConnectionUpdate({})).toBeNull();
  });
});
