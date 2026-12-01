import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  sendInteractiveButtons,
  sendInteractiveList,
  sendMediaMessage,
  sendReactionMessage,
  sendTemplateMessage,
  sendTextMessage,
  sendTypingIndicator,
} from '../meta-api';
import { interactiveAsText } from './send';

// Exercises the AG LABS guards in meta-api.ts end to end: an `evo:` phone
// number id must reach the Evolution server, never graph.facebook.com.

const EVO = { phoneNumberId: 'evo:wacrm-abc', accessToken: 'INSTANCE-KEY' };
const fetchMock = vi.fn<typeof fetch>();

function lastCall() {
  const [url, init] = fetchMock.mock.calls.at(-1)!;
  return {
    url: String(url),
    apikey: (init?.headers as Record<string, string>).apikey,
    body: JSON.parse(String(init?.body)),
  };
}

beforeEach(() => {
  vi.stubEnv('EVOLUTION_API_URL', 'https://evo.example.com');
  vi.stubEnv('EVOLUTION_API_KEY', 'GLOBAL');
  fetchMock.mockReset();
  fetchMock.mockImplementation(
    async () =>
      new Response(JSON.stringify({ key: { id: 'EVO-MSG-1' } }), {
        status: 201,
      })
  );
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('meta-api senders on Evolution accounts', () => {
  it('sends text with the instance key and a quote', async () => {
    const res = await sendTextMessage({
      ...EVO,
      to: '5511999990000',
      text: 'Olá',
      contextMessageId: 'IN1',
    });
    expect(res).toEqual({ messageId: 'EVO-MSG-1' });
    expect(lastCall()).toMatchObject({
      url: 'https://evo.example.com/message/sendText/wacrm-abc',
      apikey: 'INSTANCE-KEY',
      body: {
        number: '5511999990000',
        text: 'Olá',
        quoted: { key: { id: 'IN1' } },
      },
    });
    expect(
      fetchMock.mock.calls.some(([u]) =>
        String(u).includes('graph.facebook.com')
      )
    ).toBe(false);
  });

  it('sends media, keeping Meta rules for audio captions', async () => {
    await sendMediaMessage({
      ...EVO,
      to: '5511999990000',
      kind: 'document',
      link: 'https://files.example.com/a.pdf',
      caption: 'Orçamento',
      filename: 'orcamento.pdf',
    });
    expect(lastCall().body).toMatchObject({
      mediatype: 'document',
      media: 'https://files.example.com/a.pdf',
      caption: 'Orçamento',
      fileName: 'orcamento.pdf',
    });
    await sendMediaMessage({
      ...EVO,
      to: '5511999990000',
      kind: 'audio',
      link: 'https://f/a.ogg',
      caption: 'x',
    });
    expect(lastCall().url).toContain('/message/sendWhatsAppAudio/');
    expect(lastCall().body).toEqual({
      number: '5511999990000',
      audio: 'https://f/a.ogg',
    });
  });

  it("reacts to the customer's message", async () => {
    await sendReactionMessage({
      ...EVO,
      to: '+55 11 99999-0000',
      targetMessageId: 'IN1',
      emoji: '👍',
    });
    expect(lastCall().body).toEqual({
      key: {
        remoteJid: '5511999990000@s.whatsapp.net',
        fromMe: false,
        id: 'IN1',
      },
      reaction: '👍',
    });
  });

  it('skips the typing indicator without calling out', async () => {
    await sendTypingIndicator({ ...EVO, messageId: 'IN1' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends a template as a regular message with its variables filled', async () => {
    await sendTemplateMessage({
      ...EVO,
      to: '5511999990000',
      templateName: 'boas_vindas',
      params: ['Ana'],
      template: {
        id: 't1',
        user_id: 'u1',
        name: 'boas_vindas',
        category: 'Utility',
        body_text: 'Oi {{1}}, tudo bem?',
        created_at: '',
      },
    });
    const call = lastCall();
    expect(call.url).toContain('/message/sendText/');
    expect(call.body.text).toBe('Oi Ana, tudo bem?');
  });

  it('sends a template with a media header as media with caption', async () => {
    await sendTemplateMessage({
      ...EVO,
      to: '5511999990000',
      templateName: 'promo',
      template: {
        id: 't2',
        user_id: 'u1',
        name: 'promo',
        category: 'Marketing',
        header_type: 'image',
        header_media_url: 'https://cdn.example.com/p.jpg',
        body_text: 'Promoção da semana',
        created_at: '',
      },
    });
    const call = lastCall();
    expect(call.url).toContain('/message/sendMedia/');
    expect(call.body.caption).toBe('Promoção da semana');
  });

  it('refuses a template it cannot find, before calling Evolution', async () => {
    await expect(
      sendTemplateMessage({ ...EVO, to: '5511999990000', templateName: 'hello' })
    ).rejects.toThrow(/not found/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends buttons and lists as a numbered text menu, after the usual validation', async () => {
    await sendInteractiveButtons({
      ...EVO,
      to: '5511999990000',
      headerText: 'Agenda',
      bodyText: 'Qual horário?',
      footerText: 'Responda com o número',
      buttons: [
        { id: 'a', title: 'Manhã' },
        { id: 'b', title: 'Tarde' },
      ],
    });
    expect(lastCall().body.text).toBe(
      '*Agenda*\n\nQual horário?\n\n1️⃣ Manhã\n2️⃣ Tarde\n\n_Responda com o número_'
    );

    await sendInteractiveList({
      ...EVO,
      to: '5511999990000',
      bodyText: 'Escolha',
      buttonLabel: 'Ver',
      sections: [
        { title: 'S1', rows: [{ id: 'r1', title: 'Corte' }] },
        { title: 'S2', rows: [{ id: 'r2', title: 'Barba' }] },
      ],
    });
    expect(lastCall().body.text).toBe('Escolha\n\n1️⃣ Corte\n2️⃣ Barba');

    fetchMock.mockClear();
    await expect(
      sendInteractiveButtons({
        ...EVO,
        to: '5511999990000',
        bodyText: 'x',
        buttons: [],
      })
    ).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('leaves Meta accounts on the Graph API', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ messages: [{ id: 'wamid.1' }] }), {
        status: 200,
      })
    );
    await sendTextMessage({
      phoneNumberId: '106540352242922',
      accessToken: 't',
      to: '5511999990000',
      text: 'x',
    });
    expect(String(fetchMock.mock.calls[0][0])).toContain('graph.facebook.com');
  });
});

describe('interactiveAsText', () => {
  it('numbers past ten without emoji', () => {
    const options = Array.from({ length: 11 }, (_, i) => `O${i + 1}`);
    expect(
      interactiveAsText({ bodyText: 'b', options }).split('\n').at(-1)
    ).toBe('11. O11');
  });
});
