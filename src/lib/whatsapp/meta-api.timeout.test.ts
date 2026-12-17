import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getCallSettings } from './calls-api';
import * as metaApi from './meta-api';
import { MetaTimeoutError } from './meta-api-request';

const line = { phoneNumberId: 'line', accessToken: 'tok' };
const chat = { ...line, to: '51999' };
const waba = { wabaId: 'waba', accessToken: 'tok' };

type Case = [call: () => Promise<unknown>, seconds: number, outcomeUnknown: boolean];

/** Every call to Meta: how long it may wait and whether it may have had effect. */
const CALLS: Record<string, Case> = {
  verifyPhoneNumber: [() => metaApi.verifyPhoneNumber(line), 8, false],
  getSubscribedApps: [() => metaApi.getSubscribedApps(waba), 8, false],
  getMediaUrl: [() => metaApi.getMediaUrl({ mediaId: 'm', accessToken: 'tok' }), 8, false],
  sendTextMessage: [() => metaApi.sendTextMessage({ ...chat, text: 'hola' }), 15, true],
  sendMediaMessage: [
    () => metaApi.sendMediaMessage({ ...chat, kind: 'image', link: 'https://x.test/a.png' }),
    15,
    true,
  ],
  sendTemplateMessage: [() => metaApi.sendTemplateMessage({ ...chat, templateName: 't' }), 15, true],
  sendReactionMessage: [
    () => metaApi.sendReactionMessage({ ...chat, targetMessageId: 'w', emoji: 'x' }),
    15,
    true,
  ],
  sendInteractiveButtons: [
    () =>
      metaApi.sendInteractiveButtons({
        ...chat,
        bodyText: 'b',
        buttons: [{ id: '1', title: 'Sí' }],
      }),
    15,
    true,
  ],
  sendInteractiveList: [
    () =>
      metaApi.sendInteractiveList({
        ...chat,
        bodyText: 'b',
        buttonLabel: 'Ver',
        sections: [{ rows: [{ id: '1', title: 'Uno' }] }],
      }),
    15,
    true,
  ],
  registerPhoneNumber: [() => metaApi.registerPhoneNumber({ ...line, pin: '123456' }), 30, true],
  subscribeWabaToApp: [() => metaApi.subscribeWabaToApp(waba), 30, true],
  submitMessageTemplate: [
    () => metaApi.submitMessageTemplate({ ...waba, payload: {} as never }),
    30,
    true,
  ],
  editMessageTemplate: [
    () => metaApi.editMessageTemplate({ metaTemplateId: 't', accessToken: 'tok', components: [] }),
    30,
    true,
  ],
  deleteMessageTemplate: [() => metaApi.deleteMessageTemplate({ ...waba, name: 't' }), 30, true],
  uploadResumableMedia: [
    () =>
      metaApi.uploadResumableMedia({
        appId: 'a',
        accessToken: 'tok',
        fileName: 'f.png',
        mimeType: 'image/png',
        bytes: new Uint8Array(1),
      }),
    60,
    false,
  ],
  downloadMedia: [
    () => metaApi.downloadMedia({ downloadUrl: 'https://cdn.test/m', accessToken: 'tok' }),
    30,
    false,
  ],
};

/** A connection that opens and never answers. */
const silent = vi.fn(
  (_url: unknown, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal!.reason));
    }),
);

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', silent);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Error of `call` once `seconds` have gone by, or undefined if it is still waiting. */
async function errorAfter(call: () => Promise<unknown>, seconds: number) {
  let error: unknown;
  call().catch((e: unknown) => (error = e));
  await vi.advanceTimersByTimeAsync(seconds * 1000 - 1);
  expect(error).toBeUndefined();
  await vi.advanceTimersByTimeAsync(1);
  return error;
}

describe('a call Meta never answers ends on time (API-006)', () => {
  it('covers every function of the client', () => {
    const exported = Object.entries(metaApi)
      .filter(([, value]) => typeof value === 'function')
      .map(([name]) => name);
    expect(Object.keys(CALLS).sort()).toEqual(exported.sort());
  });

  it.each(Object.entries(CALLS))('%s', async (_name, [call, seconds, outcomeUnknown]) => {
    const error = await errorAfter(call, seconds);
    expect(error).toBeInstanceOf(MetaTimeoutError);
    expect((error as MetaTimeoutError).outcomeUnknown).toBe(outcomeUnknown);
    expect(silent).toHaveBeenCalledOnce();
  });

  it('also when the headers arrive and the body does not', async () => {
    vi.stubGlobal('fetch', async (_url: unknown, init: RequestInit) => {
      const body = new ReadableStream({
        start: (c) => init.signal!.addEventListener('abort', () => c.error(init.signal!.reason)),
      });
      return new Response(body);
    });
    const error = await errorAfter(CALLS.sendTextMessage[0], 15);
    expect(error).toBeInstanceOf(MetaTimeoutError);
  });

  it('keeps the shorter limit of the caller', async () => {
    const reason = new Error('caller gave up');
    const own = new AbortController();
    setTimeout(() => own.abort(reason), 2000);
    const call = () =>
      metaApi.getMediaUrl({ mediaId: 'm', accessToken: 'tok', signal: own.signal });
    expect(await errorAfter(call, 2)).toBe(reason);
  });

  it('reads the calling settings within the limit of the other call requests', async () => {
    const error = await errorAfter(() => getCallSettings(line), 8);
    expect(error).toBeInstanceOf(MetaTimeoutError);
  });
});

describe('errors reported by Meta', () => {
  const rejected = () =>
    Response.json(
      { error: { message: 'Error validating access token', code: 190, error_subcode: 463 } },
      { status: 401 },
    );

  it.each(['sendTextMessage', 'verifyPhoneNumber', 'registerPhoneNumber'])(
    '%s keeps the message, the code and the subcode',
    async (name) => {
      vi.stubGlobal('fetch', async () => rejected());
      await expect(CALLS[name][0]()).rejects.toMatchObject({
        message: 'Error validating access token',
        code: 190,
        error_subcode: 463,
      });
    },
  );

  it('keeps the generic message when the answer is not JSON', async () => {
    vi.stubGlobal('fetch', async () => new Response('<html>', { status: 502 }));
    await expect(CALLS.sendTextMessage[0]()).rejects.toThrow('Meta API error: 502');
  });
});
