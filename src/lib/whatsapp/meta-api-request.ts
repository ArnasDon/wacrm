/**
 * How every request to Meta goes out: with a time limit that covers the
 * answer's body too, and with errors a caller can tell apart.
 */

export const LIMIT_SECONDS = {
  /** Reads. */
  query: 8,
  /** Messages and reactions. */
  send: 15,
  /** Registration, subscriptions and templates. */
  manage: 30,
  /** File uploads. Downloads have their own limit, below. */
  upload: 60,
} as const;

export type MetaCallKind = keyof typeof LIMIT_SECONDS;

/** Longest wait for the next piece of a file. A slow transfer is fine; a stuck one is not. */
const DOWNLOAD_STALL_SECONDS = 30;

/** The largest file WhatsApp delivers (documents). */
const DOWNLOAD_MAX_BYTES = 100 * 1024 * 1024;

/** Meta did not answer in time. */
export class MetaTimeoutError extends Error {
  /**
   * The request may have taken effect (a message may have been sent), so
   * it must not be repeated automatically.
   */
  readonly outcomeUnknown: boolean;

  constructor(kind: MetaCallKind | 'download', seconds: number) {
    const outcomeUnknown = kind === 'send' || kind === 'manage';
    super(
      `Meta did not answer within ${seconds} seconds. ` +
        (outcomeUnknown
          ? 'The request may have gone through: check before trying again.'
          : 'Try again in a moment.'),
    );
    this.name = 'MetaTimeoutError';
    this.outcomeUnknown = outcomeUnknown;
  }
}

/** Meta answered with an error. The codes are the ones in its envelope. */
export class MetaApiError extends Error {
  readonly code?: number;
  readonly error_subcode?: number;

  constructor(message: string, codes: { code?: number; error_subcode?: number } = {}) {
    super(message);
    this.name = 'MetaApiError';
    this.code = codes.code;
    this.error_subcode = codes.error_subcode;
  }
}

/** The file is over the size WhatsApp allows. */
export class MediaTooLargeError extends Error {
  constructor() {
    super('The file is larger than 100 MB.');
    this.name = 'MediaTooLargeError';
  }
}

/** `fetch` to Meta with the limit of its kind. A signal of the caller still applies. */
export function metaFetch(
  kind: MetaCallKind,
  url: string,
  init: RequestInit = {},
): Promise<Response> {
  const seconds = LIMIT_SECONDS[kind];
  const limit = new AbortController();
  setTimeout(() => limit.abort(new MetaTimeoutError(kind, seconds)), seconds * 1000).unref();
  const signal = init.signal ? AbortSignal.any([init.signal, limit.signal]) : limit.signal;
  return fetch(url, { ...init, signal });
}

export interface MetaDownload {
  body: ReadableStream<Uint8Array>;
  contentType: string;
  /** Declared size, when Meta sends it. */
  size: number | null;
}

/**
 * Download without holding the file in memory: each piece is requested
 * when the reader asks for it, and the transfer stops at the size limit.
 */
export async function metaDownload(url: string, headers: HeadersInit): Promise<MetaDownload> {
  const abort = new AbortController();
  /** Run one step of the transfer, ending it if nothing arrives in time. */
  const onTime = async <T>(step: Promise<T>): Promise<T> => {
    const timer = setTimeout(
      () => abort.abort(new MetaTimeoutError('download', DOWNLOAD_STALL_SECONDS)),
      DOWNLOAD_STALL_SECONDS * 1000,
    );
    try {
      return await step;
    } finally {
      clearTimeout(timer);
    }
  };

  const response = await onTime(fetch(url, { headers, signal: abort.signal }));
  if (!response.ok || !response.body) {
    abort.abort();
    throw new Error(`Media download failed: ${response.status}`);
  }

  // A compressed answer declares its compressed size, not the file's.
  const declared = response.headers.has('content-encoding')
    ? null
    : response.headers.get('content-length');
  const size = declared === null ? null : Number(declared);
  if (size !== null && size > DOWNLOAD_MAX_BYTES) {
    abort.abort();
    throw new MediaTooLargeError();
  }

  const reader = response.body.getReader();
  let received = 0;
  const body = new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        const { done, value } = await onTime(reader.read());
        if (done) return controller.close();
        received += value.byteLength;
        if (received > DOWNLOAD_MAX_BYTES) {
          abort.abort();
          throw new MediaTooLargeError();
        }
        controller.enqueue(value);
      },
      cancel: (reason) => reader.cancel(reason),
    },
    { highWaterMark: 0 },
  );

  return {
    body,
    contentType: response.headers.get('content-type') || 'application/octet-stream',
    size,
  };
}
