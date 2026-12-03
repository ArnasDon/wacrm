import { describe, expect, it, vi } from 'vitest';
import {
  EVOLUTION_WEBHOOK_EVENTS,
  EVOLUTION_WEBHOOK_SECRET_HEADER,
  EvolutionApiError,
  EvolutionClient,
  EvolutionConfigError,
  evolutionClientFromEnv,
  evolutionRecipient,
} from './client';

const BASE = 'https://evo.example.com/';
const GLOBAL_KEY = 'global-key-123';
const TOKEN = 'instance-key-456';
const INSTANCE = 'wacrm-abc';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function setup(...responses: Array<Response | Error>) {
  const fetchMock = vi.fn<typeof fetch>();
  for (const r of responses) {
    if (r instanceof Error) fetchMock.mockRejectedValueOnce(r);
    else fetchMock.mockResolvedValueOnce(r);
  }
  const client = new EvolutionClient({
    baseUrl: BASE,
    globalApiKey: GLOBAL_KEY,
    fetch: fetchMock,
  });
  const call = (i = 0) => {
    const [url, init] = fetchMock.mock.calls[i];
    const headers = init?.headers as Record<string, string>;
    return {
      url: String(url),
      method: init?.method,
      apikey: headers.apikey,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    };
  };
  return { client, fetchMock, call };
}

const SENT = { key: { id: 'MSG1', remoteJid: '5511999990000@s.whatsapp.net' } };

describe('EvolutionClient construction', () => {
  it('requires a valid URL and the global key', () => {
    expect(
      () => new EvolutionClient({ baseUrl: 'nope', globalApiKey: 'k' })
    ).toThrow(EvolutionConfigError);
    expect(
      () => new EvolutionClient({ baseUrl: 'ftp://x.y', globalApiKey: 'k' })
    ).toThrow(EvolutionConfigError);
    expect(
      () => new EvolutionClient({ baseUrl: BASE, globalApiKey: '' })
    ).toThrow(EvolutionConfigError);
  });

  it('builds from env or returns null when not configured', () => {
    expect(evolutionClientFromEnv({})).toBeNull();
    expect(evolutionClientFromEnv({ EVOLUTION_API_URL: BASE })).toBeNull();
    expect(
      evolutionClientFromEnv({
        EVOLUTION_API_URL: BASE,
        EVOLUTION_API_KEY: GLOBAL_KEY,
      })
    ).toBeInstanceOf(EvolutionClient);
  });
});

describe('instances', () => {
  it('creates an instance with the global key and webhook secret header', async () => {
    const { client, call } = setup(
      jsonResponse(
        {
          instance: {
            instanceName: INSTANCE,
            instanceId: 'id-1',
            status: 'connecting',
          },
          hash: 'NEW-INSTANCE-KEY',
          qrcode: {
            base64: 'data:image/png;base64,AAA',
            code: '2@x',
            count: 1,
          },
        },
        201
      )
    );
    const created = await client.createInstance({
      instanceName: INSTANCE,
      webhook: { url: 'https://crm.example.com/hook', secret: 's3cret' },
    });

    expect(created).toEqual({
      instanceName: INSTANCE,
      instanceId: 'id-1',
      token: 'NEW-INSTANCE-KEY',
      state: 'connecting',
      qr: {
        base64: 'data:image/png;base64,AAA',
        code: '2@x',
        pairingCode: null,
        count: 1,
      },
    });
    const c = call();
    expect(c.url).toBe('https://evo.example.com/instance/create');
    expect(c.method).toBe('POST');
    expect(c.apikey).toBe(GLOBAL_KEY);
    expect(c.body).toMatchObject({
      instanceName: INSTANCE,
      integration: 'WHATSAPP-BAILEYS',
      qrcode: true,
      groupsIgnore: true,
      webhook: {
        enabled: true,
        url: 'https://crm.example.com/hook',
        headers: { [EVOLUTION_WEBHOOK_SECRET_HEADER]: 's3cret' },
        events: [...EVOLUTION_WEBHOOK_EVENTS],
      },
    });
  });

  it('accepts the older { hash: { apikey } } shape', async () => {
    const { client } = setup(
      jsonResponse({ instance: { status: 'close' }, hash: { apikey: 'K' } })
    );
    const created = await client.createInstance({ instanceName: INSTANCE });
    expect(created.token).toBe('K');
    expect(created.qr).toBeNull();
    expect(created.state).toBe('close');
  });

  it('fails when no instance key comes back', async () => {
    const { client } = setup(jsonResponse({ instance: {} }, 201));
    await expect(
      client.createInstance({ instanceName: INSTANCE })
    ).rejects.toBeInstanceOf(EvolutionApiError);
  });

  it('connect returns the QR code while pairing', async () => {
    const { client, call } = setup(
      jsonResponse({
        base64: 'data:x',
        code: '2@y',
        pairingCode: null,
        count: 2,
      })
    );
    const res = await client.connect(INSTANCE, TOKEN);
    expect(res).toEqual({
      state: 'connecting',
      qr: { base64: 'data:x', code: '2@y', pairingCode: null, count: 2 },
    });
    expect(call().url).toBe(
      `https://evo.example.com/instance/connect/${INSTANCE}`
    );
    expect(call().apikey).toBe(TOKEN);
  });

  it('connect reports open when already linked, and passes a pairing number', async () => {
    const { client, call } = setup(
      jsonResponse({ instance: { instanceName: INSTANCE, state: 'open' } })
    );
    expect(
      await client.connect(INSTANCE, TOKEN, {
        phoneNumber: '+55 11 99999-0000',
      })
    ).toEqual({ state: 'open' });
    expect(call().url).toContain('?number=5511999990000');
  });

  it('reads the connection state', async () => {
    const { client } = setup(
      jsonResponse({ instance: { state: 'open' } }),
      jsonResponse({ instance: { state: 'weird' } })
    );
    expect(await client.connectionState(INSTANCE, TOKEN)).toBe('open');
    expect(await client.connectionState(INSTANCE, TOKEN)).toBe('close');
  });

  it('fetches instance details with the global key', async () => {
    const { client, call } = setup(
      jsonResponse([
        {
          name: INSTANCE,
          connectionStatus: 'open',
          ownerJid: '5511999990000@s.whatsapp.net',
          profileName: 'Loja',
          token: 'SHOULD-NOT-SURFACE',
        },
      ]),
      jsonResponse([]),
      jsonResponse({ response: { message: ['not found'] } }, 404)
    );
    const info = await client.fetchInstance(INSTANCE);
    expect(info).toEqual({
      state: 'open',
      phoneNumber: '5511999990000',
      profileName: 'Loja',
    });
    expect(call().url).toBe(
      `https://evo.example.com/instance/fetchInstances?instanceName=${INSTANCE}`
    );
    expect(call().apikey).toBe(GLOBAL_KEY);
    expect(await client.fetchInstance(INSTANCE)).toBeNull();
    expect(await client.fetchInstance(INSTANCE)).toBeNull();
  });

  it('restarts with the instance key', async () => {
    const { client, call } = setup(
      jsonResponse({ instance: { instanceName: INSTANCE, state: 'open' } })
    );
    await client.restart(INSTANCE, TOKEN);
    expect(call()).toMatchObject({
      url: `https://evo.example.com/instance/restart/${INSTANCE}`,
      method: 'POST',
      apikey: TOKEN,
    });
  });

  it('logs out with the instance key', async () => {
    const { client, call } = setup(jsonResponse({ status: 'SUCCESS' }));
    await client.logout(INSTANCE, TOKEN);
    expect(call()).toMatchObject({
      url: `https://evo.example.com/instance/logout/${INSTANCE}`,
      method: 'DELETE',
      apikey: TOKEN,
    });
  });

  it('deletes with the global key and ignores a missing instance', async () => {
    const { client, call } = setup(
      jsonResponse({ status: 'SUCCESS' }),
      jsonResponse({ response: { message: ['not found'] } }, 404)
    );
    await client.deleteInstance(INSTANCE);
    await expect(client.deleteInstance(INSTANCE)).resolves.toBeUndefined();
    expect(call()).toMatchObject({ method: 'DELETE', apikey: GLOBAL_KEY });
  });

  it('sets the webhook', async () => {
    const { client, call } = setup(jsonResponse({ id: 'w1' }, 201));
    await client.setWebhook(INSTANCE, TOKEN, {
      url: 'https://crm.example.com/hook',
      secret: 'abc',
      events: ['MESSAGES_UPSERT'],
    });
    expect(call().url).toBe(`https://evo.example.com/webhook/set/${INSTANCE}`);
    expect(call().body).toEqual({
      webhook: {
        enabled: true,
        url: 'https://crm.example.com/hook',
        byEvents: false,
        base64: false,
        headers: { [EVOLUTION_WEBHOOK_SECRET_HEADER]: 'abc' },
        events: ['MESSAGES_UPSERT'],
      },
    });
  });

  it('rejects unsafe instance names before calling out', async () => {
    const { client, fetchMock } = setup();
    await expect(
      client.connectionState('../admin', TOKEN)
    ).rejects.toBeInstanceOf(EvolutionConfigError);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('messages', () => {
  it('sends text, with an optional quote', async () => {
    const { client, call } = setup(jsonResponse(SENT, 201));
    const res = await client.sendText(INSTANCE, TOKEN, {
      to: '+55 (11) 99999-0000',
      text: 'Olá',
      quotedMessageId: 'Q1',
    });
    expect(res).toEqual({
      messageId: 'MSG1',
      remoteJid: '5511999990000@s.whatsapp.net',
    });
    expect(call().url).toBe(
      `https://evo.example.com/message/sendText/${INSTANCE}`
    );
    expect(call().body).toEqual({
      number: '5511999990000',
      text: 'Olá',
      linkPreview: true,
      quoted: { key: { id: 'Q1' } },
    });
  });

  it('sends a document with caption and file name', async () => {
    const { client, call } = setup(jsonResponse(SENT, 201));
    await client.sendMedia(INSTANCE, TOKEN, {
      to: '5511999990000',
      kind: 'document',
      media: 'https://files.example.com/a.pdf',
      mimetype: 'application/pdf',
      caption: 'Orçamento',
      fileName: 'orcamento.pdf',
    });
    expect(call().url).toContain('/message/sendMedia/');
    expect(call().body).toEqual({
      number: '5511999990000',
      mediatype: 'document',
      media: 'https://files.example.com/a.pdf',
      mimetype: 'application/pdf',
      caption: 'Orçamento',
      fileName: 'orcamento.pdf',
    });
  });

  it('drops the file name for non-documents', async () => {
    const { client, call } = setup(jsonResponse(SENT, 201));
    await client.sendMedia(INSTANCE, TOKEN, {
      to: '5511999990000',
      kind: 'image',
      media: 'https://files.example.com/a.png',
      fileName: 'a.png',
    });
    expect(call().body.fileName).toBeUndefined();
  });

  it('sends audio as a voice note without caption', async () => {
    const { client, call } = setup(jsonResponse(SENT, 201));
    await client.sendMedia(INSTANCE, TOKEN, {
      to: '5511999990000',
      kind: 'audio',
      media: 'https://files.example.com/a.ogg',
      caption: 'ignored',
    });
    expect(call().url).toContain('/message/sendWhatsAppAudio/');
    expect(call().body).toEqual({
      number: '5511999990000',
      audio: 'https://files.example.com/a.ogg',
    });
  });

  it('reacts to a message', async () => {
    const { client, call } = setup(jsonResponse(SENT, 201));
    await client.sendReaction(INSTANCE, TOKEN, {
      remoteJid: '5511999990000@s.whatsapp.net',
      messageId: 'M9',
      fromMe: false,
      emoji: '👍',
    });
    expect(call().body).toEqual({
      key: {
        remoteJid: '5511999990000@s.whatsapp.net',
        fromMe: false,
        id: 'M9',
      },
      reaction: '👍',
    });
  });

  it('sends presence', async () => {
    const { client, call } = setup(
      jsonResponse({ presence: 'composing' }, 201)
    );
    await client.sendPresence(INSTANCE, TOKEN, {
      to: '5511999990000',
      presence: 'composing',
      delayMs: 1200.4,
    });
    expect(call().url).toContain('/chat/sendPresence/');
    expect(call().body).toEqual({
      number: '5511999990000',
      presence: 'composing',
      delay: 1200,
    });
  });

  it('downloads media as base64', async () => {
    const { client, call } = setup(
      jsonResponse(
        { base64: 'QUJD', mimetype: 'image/jpeg', mediaType: 'imageMessage' },
        201
      )
    );
    expect(
      await client.getMediaBase64(INSTANCE, TOKEN, { messageId: 'M1' })
    ).toEqual({ base64: 'QUJD', mimetype: 'image/jpeg', fileName: null });
    expect(call().body).toEqual({
      message: { key: { id: 'M1' } },
      convertToMp4: false,
    });
  });

  it('fails when a send returns no message id', async () => {
    const { client } = setup(jsonResponse({ status: 'PENDING' }, 201));
    await expect(
      client.sendText(INSTANCE, TOKEN, { to: '5511999990000', text: 'x' })
    ).rejects.toThrow(/no message id/);
  });
});

describe('errors', () => {
  it('surfaces Evolution error messages with status and endpoint', async () => {
    const { client } = setup(
      jsonResponse(
        {
          status: 400,
          error: 'Bad Request',
          response: { message: [{ exists: false, number: '5511' }] },
        },
        400
      )
    );
    const err = await client
      .sendText(INSTANCE, TOKEN, { to: '5511999990000', text: 'x' })
      .catch((e) => e);
    expect(err).toBeInstanceOf(EvolutionApiError);
    expect(err.status).toBe(400);
    expect(err.endpoint).toBe(`/message/sendText/${INSTANCE}`);
    expect(err.message).toContain('"exists":false');
  });

  it('treats { error: true } bodies as failures', async () => {
    const { client } = setup(jsonResponse({ error: true, message: 'boom' }));
    await expect(client.connect(INSTANCE, TOKEN)).rejects.toThrow('boom');
  });

  it('never leaks a key into the error message', async () => {
    const { client } = setup(
      jsonResponse({ message: `invalid apikey ${TOKEN}` }, 401)
    );
    const err = await client.connectionState(INSTANCE, TOKEN).catch((e) => e);
    expect(err.message).not.toContain(TOKEN);
    expect(err.message).toContain('[redacted]');
    expect(JSON.stringify(err)).not.toContain(TOKEN);
  });

  it('reports timeouts and network failures with status 0', async () => {
    const timeout = Object.assign(new Error('t'), { name: 'TimeoutError' });
    const { client } = setup(timeout, new TypeError('fetch failed'));
    const t = await client.connectionState(INSTANCE, TOKEN).catch((e) => e);
    expect(t).toMatchObject({ status: 0, timedOut: true });
    const n = await client.connectionState(INSTANCE, TOKEN).catch((e) => e);
    expect(n).toMatchObject({ status: 0, timedOut: false });
    expect(n.message).toBe('Could not reach the Evolution API');
  });

  it('handles non-JSON error bodies', async () => {
    const { client } = setup(new Response('<html>502</html>', { status: 502 }));
    await expect(client.connectionState(INSTANCE, TOKEN)).rejects.toThrow(
      'Evolution API error: 502'
    );
  });
});

describe('evolutionRecipient', () => {
  it('keeps digits and passes JIDs through', () => {
    expect(evolutionRecipient('+55 11 99999-0000')).toBe('5511999990000');
    expect(evolutionRecipient('123@g.us')).toBe('123@g.us');
    expect(() => evolutionRecipient('12')).toThrow(EvolutionConfigError);
  });
});
