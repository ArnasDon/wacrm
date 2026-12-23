import { EventEmitter } from 'node:events';

export type RealtimeTable =
  | 'messages'
  | 'conversations'
  | 'message_reactions'
  | 'notifications'
  | 'member_presence';

export type RealtimeEventType = 'INSERT' | 'UPDATE' | 'DELETE';

export interface RealtimeMessage<T = Record<string, unknown>> {
  id: string;
  accountId: string;
  /** Required for per-user tables (e.g. `notifications`). */
  userId?: string;
  table: RealtimeTable;
  eventType: RealtimeEventType;
  new: T;
  old: Partial<T>;
  timestamp: string;
}

export type RealtimeListener = (event: RealtimeMessage) => void;

/**
 * Pluggable transport seam for single-instance (in-memory EventEmitter)
 * vs multi-instance (Redis pub/sub when REDIS_URL is configured).
 */
export interface RealtimeTransport {
  publish(event: RealtimeMessage): void;
  subscribe(listener: RealtimeListener): () => void;
}

const CHANNEL_EVENT = 'realtime';

function createInMemoryTransport(): RealtimeTransport {
  const emitter = new EventEmitter();
  emitter.setMaxListeners(0);
  return {
    publish(event) {
      emitter.emit(CHANNEL_EVENT, event);
    },
    subscribe(listener) {
      emitter.on(CHANNEL_EVENT, listener);
      return () => {
        emitter.off(CHANNEL_EVENT, listener);
      };
    },
  };
}

const globalForRealtime = globalThis as unknown as {
  __wacrmRealtimeTransport?: RealtimeTransport;
  __wacrmRealtimeSeq?: number;
};

function getTransport(): RealtimeTransport {
  if (!globalForRealtime.__wacrmRealtimeTransport) {
    globalForRealtime.__wacrmRealtimeTransport = createInMemoryTransport();
  }
  return globalForRealtime.__wacrmRealtimeTransport;
}

export function setRealtimeTransport(transport: RealtimeTransport): void {
  globalForRealtime.__wacrmRealtimeTransport = transport;
}

export function resetRealtimeTransportForTests(): void {
  globalForRealtime.__wacrmRealtimeTransport = createInMemoryTransport();
  globalForRealtime.__wacrmRealtimeSeq = 0;
}

function nextEventId(): string {
  globalForRealtime.__wacrmRealtimeSeq = (globalForRealtime.__wacrmRealtimeSeq ?? 0) + 1;
  return `${Date.now()}-${globalForRealtime.__wacrmRealtimeSeq}`;
}

/**
 * Returns true iff the given subscriber (verified accountId + userId)
 * is authorized to receive the event.
 */
export function canDeliverRealtimeEvent(
  event: RealtimeMessage,
  subscriber: { accountId: string; userId: string },
): boolean {
  if (!event.accountId || event.accountId !== subscriber.accountId) return false;
  if (event.table === 'notifications') {
    return Boolean(event.userId && event.userId === subscriber.userId);
  }
  return true;
}

/**
 * Publish a realtime event strictly AFTER the database write commits.
 * Never throws into request handlers.
 */
export function publishRealtimeEvent<T = Record<string, unknown>>(input: {
  accountId: string;
  userId?: string;
  table: RealtimeTable;
  eventType: RealtimeEventType;
  new?: T;
  old?: Partial<T>;
}): RealtimeMessage<T> {
  const message: RealtimeMessage<T> = {
    id: nextEventId(),
    accountId: input.accountId,
    ...(input.userId ? { userId: input.userId } : {}),
    table: input.table,
    eventType: input.eventType,
    new: (input.new ?? {}) as T,
    old: (input.old ?? {}) as Partial<T>,
    timestamp: new Date().toISOString(),
  };
  try {
    getTransport().publish(message as RealtimeMessage);
  } catch (err) {
    console.error('[realtime/bus] publish failed:', err instanceof Error ? err.message : err);
  }
  return message;
}

/**
 * Subscribe to realtime events filtered strictly to one verified
 * `(accountId, userId)` tuple.
 */
export function subscribeForAccount(
  subscriber: { accountId: string; userId: string },
  listener: RealtimeListener,
): () => void {
  return getTransport().subscribe((event) => {
    if (canDeliverRealtimeEvent(event, subscriber)) {
      listener(event);
    }
  });
}
