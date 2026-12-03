// AG LABS: typed client for the Evolution API v2 (checked against 2.3.6).
// See docs/aglabs/adr/0001-evolution-api-como-provedor.md.
//
// Two kinds of key:
//   - the global key (EVOLUTION_API_KEY) creates and deletes instances;
//   - each instance's own key (stored encrypted in whatsapp_config.access_token)
//     is used for everything scoped to that instance.
// Keys travel only in the `apikey` header and never appear in errors or logs.

export const EVOLUTION_DEFAULT_TIMEOUT_MS = 15_000;

/** Header the inbound webhook route checks against the per-instance secret. */
export const EVOLUTION_WEBHOOK_SECRET_HEADER = 'x-wacrm-webhook-secret';

/** Events the inbound webhook route handles. */
export const EVOLUTION_WEBHOOK_EVENTS = [
  'MESSAGES_UPSERT',
  'MESSAGES_UPDATE',
  'CONNECTION_UPDATE',
  'QRCODE_UPDATED',
] as const;

export type EvolutionConnectionState = 'open' | 'connecting' | 'close';
export type EvolutionMediaKind = 'image' | 'video' | 'document' | 'audio';
export type EvolutionPresence = 'composing' | 'recording' | 'paused';

export interface EvolutionQrCode {
  /** data:image/png;base64,… ready for an <img src>. */
  base64: string | null;
  /** Raw QR payload, for rendering the code ourselves. */
  code: string | null;
  /** 8-character code for "link with phone number", when requested. */
  pairingCode: string | null;
  count: number | null;
}

export type EvolutionConnectResult =
  { state: 'open' } | { state: 'connecting'; qr: EvolutionQrCode };

export interface EvolutionCreatedInstance {
  instanceName: string;
  instanceId: string | null;
  /** The instance's own API key; store it encrypted. */
  token: string;
  state: EvolutionConnectionState;
  qr: EvolutionQrCode | null;
}

export interface EvolutionInstanceInfo {
  state: EvolutionConnectionState;
  /** Linked phone number, digits only. */
  phoneNumber: string | null;
  profileName: string | null;
}

export interface EvolutionSendResult {
  messageId: string;
  remoteJid: string | null;
}

export interface EvolutionMedia {
  base64: string;
  mimetype: string | null;
  fileName: string | null;
}

export interface EvolutionWebhookTarget {
  url: string;
  secret: string;
  events?: readonly string[];
}

export class EvolutionConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EvolutionConfigError';
  }
}

/**
 * A failed Evolution API call. `endpoint` is the path without the base URL
 * or any key; `status` is 0 for network failures and timeouts.
 */
export class EvolutionApiError extends Error {
  readonly status: number;
  readonly endpoint: string;
  readonly timedOut: boolean;

  constructor(args: {
    message: string;
    status: number;
    endpoint: string;
    timedOut?: boolean;
  }) {
    super(args.message);
    this.name = 'EvolutionApiError';
    this.status = args.status;
    this.endpoint = args.endpoint;
    this.timedOut = args.timedOut ?? false;
  }
}

export interface EvolutionClientOptions {
  baseUrl: string;
  globalApiKey: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

type Auth = { kind: 'global' } | { kind: 'instance'; token: string };

interface RequestArgs {
  method: 'GET' | 'POST' | 'DELETE';
  path: string;
  auth: Auth;
  body?: unknown;
}

/** Digits of a phone number, or a full JID passed through unchanged. */
export function evolutionRecipient(to: string): string {
  if (to.includes('@')) return to;
  const digits = to.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 15) {
    throw new EvolutionConfigError('Invalid recipient phone number');
  }
  return digits;
}

function errorMessageFrom(body: unknown, fallback: string): string {
  if (!body || typeof body !== 'object') return fallback;
  const b = body as {
    message?: unknown;
    error?: unknown;
    response?: { message?: unknown };
  };
  const candidates = [b.response?.message, b.message, b.error];
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim()) return c;
    if (Array.isArray(c)) {
      const text = c
        .map((part) => (typeof part === 'string' ? part : JSON.stringify(part)))
        .join('; ');
      if (text.trim()) return text;
    }
  }
  return fallback;
}

function parseQr(raw: unknown): EvolutionQrCode | null {
  if (!raw || typeof raw !== 'object') return null;
  const q = raw as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
  const qr: EvolutionQrCode = {
    base64: str(q.base64),
    code: str(q.code),
    pairingCode: str(q.pairingCode),
    count: typeof q.count === 'number' ? q.count : null,
  };
  return qr.base64 || qr.code || qr.pairingCode ? qr : null;
}

function parseState(raw: unknown): EvolutionConnectionState {
  return raw === 'open' || raw === 'connecting' ? raw : 'close';
}

function parseSendResult(body: unknown): EvolutionSendResult {
  const key = (body as { key?: { id?: unknown; remoteJid?: unknown } })?.key;
  if (!key || typeof key.id !== 'string' || !key.id) {
    throw new EvolutionApiError({
      message: 'Evolution API returned no message id',
      status: 200,
      endpoint: 'send',
    });
  }
  return {
    messageId: key.id,
    remoteJid: typeof key.remoteJid === 'string' ? key.remoteJid : null,
  };
}

export class EvolutionClient {
  private readonly baseUrl: string;
  private readonly globalApiKey: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: EvolutionClientOptions) {
    let url: URL;
    try {
      url = new URL(options.baseUrl);
    } catch {
      throw new EvolutionConfigError('EVOLUTION_API_URL is not a valid URL');
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      throw new EvolutionConfigError('EVOLUTION_API_URL must be http(s)');
    }
    if (!options.globalApiKey) {
      throw new EvolutionConfigError('EVOLUTION_API_KEY is not set');
    }
    this.baseUrl = url.toString().replace(/\/+$/, '');
    this.globalApiKey = options.globalApiKey;
    this.timeoutMs = options.timeoutMs ?? EVOLUTION_DEFAULT_TIMEOUT_MS;
    this.fetchImpl = options.fetch ?? fetch;
  }

  // ── Instances ────────────────────────────────────────────────────

  /** Creates a Baileys instance and returns its key and first QR code. */
  async createInstance(args: {
    instanceName: string;
    /** Optional fixed key; Evolution generates one when omitted. */
    token?: string;
    webhook?: EvolutionWebhookTarget;
  }): Promise<EvolutionCreatedInstance> {
    const body: Record<string, unknown> = {
      instanceName: args.instanceName,
      integration: 'WHATSAPP-BAILEYS',
      qrcode: true,
      groupsIgnore: true,
      rejectCall: false,
      alwaysOnline: false,
      readMessages: false,
      syncFullHistory: false,
    };
    if (args.token) body.token = args.token;
    if (args.webhook) body.webhook = this.webhookBody(args.webhook);

    const res = (await this.request({
      method: 'POST',
      path: '/instance/create',
      auth: { kind: 'global' },
      body,
    })) as {
      instance?: {
        instanceName?: string;
        instanceId?: string;
        status?: string;
      };
      hash?: unknown;
      qrcode?: unknown;
    };

    const hash = res?.hash;
    const token =
      typeof hash === 'string'
        ? hash
        : typeof (hash as { apikey?: unknown })?.apikey === 'string'
          ? (hash as { apikey: string }).apikey
          : (args.token ?? '');
    if (!token) {
      throw new EvolutionApiError({
        message: 'Evolution API returned no instance key',
        status: 201,
        endpoint: '/instance/create',
      });
    }
    return {
      instanceName: res?.instance?.instanceName ?? args.instanceName,
      instanceId: res?.instance?.instanceId ?? null,
      token,
      state: parseState(res?.instance?.status),
      qr: parseQr(res?.qrcode),
    };
  }

  /**
   * Starts (or resumes) pairing. Returns the QR code while the phone is not
   * linked, or `open` when it already is.
   */
  async connect(
    instance: string,
    token: string,
    options: { phoneNumber?: string } = {}
  ): Promise<EvolutionConnectResult> {
    const query = options.phoneNumber
      ? `?number=${evolutionRecipient(options.phoneNumber)}`
      : '';
    const res = (await this.request({
      method: 'GET',
      path: `/instance/connect/${this.name(instance)}${query}`,
      auth: { kind: 'instance', token },
    })) as Record<string, unknown> & {
      instance?: { state?: string; status?: string };
    };
    const state = res?.instance?.state ?? res?.instance?.status;
    if (state === 'open') return { state: 'open' };
    const qr = parseQr(res?.qrcode ?? res);
    return {
      state: 'connecting',
      qr: qr ?? { base64: null, code: null, pairingCode: null, count: null },
    };
  }

  async connectionState(
    instance: string,
    token: string
  ): Promise<EvolutionConnectionState> {
    const res = (await this.request({
      method: 'GET',
      path: `/instance/connectionState/${this.name(instance)}`,
      auth: { kind: 'instance', token },
    })) as { instance?: { state?: string } };
    return parseState(res?.instance?.state);
  }

  /**
   * Instance details (state, linked number, profile name), read with the
   * global key. Returns null when the instance does not exist.
   */
  async fetchInstance(instance: string): Promise<EvolutionInstanceInfo | null> {
    let res: unknown;
    try {
      res = await this.request({
        method: 'GET',
        path: `/instance/fetchInstances?instanceName=${this.name(instance)}`,
        auth: { kind: 'global' },
      });
    } catch (err) {
      if (err instanceof EvolutionApiError && err.status === 404) return null;
      throw err;
    }
    const rows = Array.isArray(res) ? res : [res];
    const row = rows
      .map((r) =>
        r && typeof r === 'object' ? (r as Record<string, unknown>) : null
      )
      .find((r) => r?.name === instance);
    if (!row) return null;
    const ownerJid = typeof row.ownerJid === 'string' ? row.ownerJid : '';
    const digits = ownerJid.split('@')[0].split(':')[0].replace(/\D/g, '');
    return {
      state: parseState(row.connectionStatus),
      phoneNumber: digits || null,
      profileName:
        typeof row.profileName === 'string' && row.profileName
          ? row.profileName
          : null,
    };
  }

  /**
   * Drops and reopens the WhatsApp socket with the saved session: no new
   * QR code. Clears a session that shows "open" but stopped receiving.
   */
  async restart(instance: string, token: string): Promise<void> {
    await this.request({
      method: 'POST',
      path: `/instance/restart/${this.name(instance)}`,
      auth: { kind: 'instance', token },
    });
  }

  /** Unlinks the phone; the instance stays and can pair again. */
  async logout(instance: string, token: string): Promise<void> {
    await this.request({
      method: 'DELETE',
      path: `/instance/logout/${this.name(instance)}`,
      auth: { kind: 'instance', token },
    });
  }

  /** Removes the instance from the Evolution server. Idempotent. */
  async deleteInstance(instance: string): Promise<void> {
    try {
      await this.request({
        method: 'DELETE',
        path: `/instance/delete/${this.name(instance)}`,
        auth: { kind: 'global' },
      });
    } catch (err) {
      if (err instanceof EvolutionApiError && err.status === 404) return;
      throw err;
    }
  }

  async setWebhook(
    instance: string,
    token: string,
    target: EvolutionWebhookTarget
  ): Promise<void> {
    await this.request({
      method: 'POST',
      path: `/webhook/set/${this.name(instance)}`,
      auth: { kind: 'instance', token },
      body: { webhook: this.webhookBody(target) },
    });
  }

  // ── Messages ─────────────────────────────────────────────────────

  async sendText(
    instance: string,
    token: string,
    args: { to: string; text: string; quotedMessageId?: string }
  ): Promise<EvolutionSendResult> {
    const body: Record<string, unknown> = {
      number: evolutionRecipient(args.to),
      text: args.text,
      linkPreview: true,
    };
    if (args.quotedMessageId) {
      body.quoted = { key: { id: args.quotedMessageId } };
    }
    return parseSendResult(
      await this.request({
        method: 'POST',
        path: `/message/sendText/${this.name(instance)}`,
        auth: { kind: 'instance', token },
        body,
      })
    );
  }

  /**
   * Sends media from a public URL or base64. Audio goes out as a voice
   * note and, as on Meta, takes no caption or file name.
   */
  async sendMedia(
    instance: string,
    token: string,
    args: {
      to: string;
      kind: EvolutionMediaKind;
      media: string;
      mimetype?: string;
      caption?: string;
      fileName?: string;
      quotedMessageId?: string;
    }
  ): Promise<EvolutionSendResult> {
    const number = evolutionRecipient(args.to);
    const quoted = args.quotedMessageId
      ? { quoted: { key: { id: args.quotedMessageId } } }
      : {};

    if (args.kind === 'audio') {
      return parseSendResult(
        await this.request({
          method: 'POST',
          path: `/message/sendWhatsAppAudio/${this.name(instance)}`,
          auth: { kind: 'instance', token },
          body: { number, audio: args.media, ...quoted },
        })
      );
    }

    const body: Record<string, unknown> = {
      number,
      mediatype: args.kind,
      media: args.media,
      ...quoted,
    };
    if (args.mimetype) body.mimetype = args.mimetype;
    if (args.caption) body.caption = args.caption;
    if (args.kind === 'document' && args.fileName)
      body.fileName = args.fileName;

    return parseSendResult(
      await this.request({
        method: 'POST',
        path: `/message/sendMedia/${this.name(instance)}`,
        auth: { kind: 'instance', token },
        body,
      })
    );
  }

  /** Reacts to a message; an empty emoji removes the reaction. */
  async sendReaction(
    instance: string,
    token: string,
    args: {
      remoteJid: string;
      messageId: string;
      fromMe: boolean;
      emoji: string;
    }
  ): Promise<EvolutionSendResult> {
    return parseSendResult(
      await this.request({
        method: 'POST',
        path: `/message/sendReaction/${this.name(instance)}`,
        auth: { kind: 'instance', token },
        body: {
          key: {
            remoteJid: args.remoteJid,
            fromMe: args.fromMe,
            id: args.messageId,
          },
          reaction: args.emoji,
        },
      })
    );
  }

  /** Shows "typing…" / "recording…" to the contact for `delayMs`. */
  async sendPresence(
    instance: string,
    token: string,
    args: { to: string; presence: EvolutionPresence; delayMs: number }
  ): Promise<void> {
    await this.request({
      method: 'POST',
      path: `/chat/sendPresence/${this.name(instance)}`,
      auth: { kind: 'instance', token },
      body: {
        number: evolutionRecipient(args.to),
        presence: args.presence,
        delay: Math.max(0, Math.round(args.delayMs)),
      },
    });
  }

  /** Downloads an inbound message's media, decrypted, as base64. */
  async getMediaBase64(
    instance: string,
    token: string,
    args: { messageId: string; convertToMp4?: boolean }
  ): Promise<EvolutionMedia> {
    const res = (await this.request({
      method: 'POST',
      path: `/chat/getBase64FromMediaMessage/${this.name(instance)}`,
      auth: { kind: 'instance', token },
      body: {
        message: { key: { id: args.messageId } },
        convertToMp4: args.convertToMp4 ?? false,
      },
    })) as { base64?: unknown; mimetype?: unknown; fileName?: unknown };
    if (typeof res?.base64 !== 'string' || !res.base64) {
      throw new EvolutionApiError({
        message: 'Evolution API returned no media',
        status: 200,
        endpoint: '/chat/getBase64FromMediaMessage',
      });
    }
    return {
      base64: res.base64,
      mimetype: typeof res.mimetype === 'string' ? res.mimetype : null,
      fileName: typeof res.fileName === 'string' ? res.fileName : null,
    };
  }

  // ── Internals ────────────────────────────────────────────────────

  private webhookBody(target: EvolutionWebhookTarget) {
    return {
      enabled: true,
      url: target.url,
      byEvents: false,
      base64: false,
      headers: { [EVOLUTION_WEBHOOK_SECRET_HEADER]: target.secret },
      events: [...(target.events ?? EVOLUTION_WEBHOOK_EVENTS)],
    };
  }

  private name(instance: string): string {
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/.test(instance)) {
      throw new EvolutionConfigError('Invalid Evolution instance name');
    }
    return encodeURIComponent(instance);
  }

  private async request(args: RequestArgs): Promise<unknown> {
    const endpoint = args.path.split('?')[0];
    const key =
      args.auth.kind === 'global' ? this.globalApiKey : args.auth.token;
    if (!key) {
      throw new EvolutionConfigError('Missing Evolution instance key');
    }
    const headers: Record<string, string> = { apikey: key };
    if (args.body !== undefined) headers['Content-Type'] = 'application/json';

    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${args.path}`, {
        method: args.method,
        headers,
        body: args.body === undefined ? undefined : JSON.stringify(args.body),
        signal: AbortSignal.timeout(this.timeoutMs),
        cache: 'no-store',
      });
    } catch (err) {
      const timedOut =
        err instanceof Error &&
        (err.name === 'TimeoutError' || err.name === 'AbortError');
      throw new EvolutionApiError({
        message: timedOut
          ? `Evolution API timed out after ${this.timeoutMs} ms`
          : 'Could not reach the Evolution API',
        status: 0,
        endpoint,
        timedOut,
      });
    }

    const text = await response.text();
    let body: unknown = null;
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        body = null;
      }
    }

    const redact = (message: string) => message.split(key).join('[redacted]');
    if (!response.ok) {
      throw new EvolutionApiError({
        message: redact(
          errorMessageFrom(body, `Evolution API error: ${response.status}`)
        ),
        status: response.status,
        endpoint,
      });
    }
    // Some controllers answer 200/201 with { error: true, message }.
    if (
      body &&
      typeof body === 'object' &&
      (body as { error?: unknown }).error === true
    ) {
      throw new EvolutionApiError({
        message: redact(errorMessageFrom(body, 'Evolution API error')),
        status: response.status,
        endpoint,
      });
    }
    return body;
  }
}

/**
 * Client from EVOLUTION_API_URL / EVOLUTION_API_KEY, or null when this
 * deployment has no Evolution server configured.
 */
export function evolutionClientFromEnv(
  env: Record<string, string | undefined> = process.env
): EvolutionClient | null {
  const baseUrl = env.EVOLUTION_API_URL?.trim();
  const globalApiKey = env.EVOLUTION_API_KEY?.trim();
  if (!baseUrl || !globalApiKey) return null;
  const timeout = Number(env.EVOLUTION_API_TIMEOUT_MS);
  return new EvolutionClient({
    baseUrl,
    globalApiKey,
    timeoutMs: Number.isFinite(timeout) && timeout > 0 ? timeout : undefined,
  });
}
