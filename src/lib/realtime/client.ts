'use client';

export type ClientRealtimeTable =
  | 'messages'
  | 'conversations'
  | 'message_reactions'
  | 'notifications'
  | 'member_presence';

export type ClientRealtimeEventType = 'INSERT' | 'UPDATE' | 'DELETE';

export interface ClientRealtimePayload<T = Record<string, unknown>> {
  table: ClientRealtimeTable;
  eventType: ClientRealtimeEventType;
  new: T;
  old: Partial<T>;
  timestamp?: string;
}

type ChangeHandler = (payload: ClientRealtimePayload) => void;
type StatusHandler = (connected: boolean, isReconnect: boolean) => void;

interface Subscriber {
  tables: Set<ClientRealtimeTable>;
  onChange: ChangeHandler;
  onStatus?: StatusHandler;
}

/**
 * Single shared EventSource('/api/realtime/stream') multiplexed across
 * all hooks in a browser tab so we never exhaust the HTTP/1.1 per-origin
 * connection limit (6). Automatically tracks reconnects so consumers can
 * resync state after any transient disconnect.
 */
class SharedRealtimeClient {
  private source: EventSource | null = null;
  private subscribers = new Set<Subscriber>();
  private connected = false;
  private hasConnectedOnce = false;

  subscribe(sub: Subscriber): () => void {
    this.subscribers.add(sub);
    if (!this.source && typeof window !== 'undefined' && typeof EventSource !== 'undefined') {
      this.open();
    } else if (this.connected) {
      sub.onStatus?.(true, false);
    }

    return () => {
      this.subscribers.delete(sub);
      if (this.subscribers.size === 0) {
        this.close();
      }
    };
  }

  private open(): void {
    const es = new EventSource('/api/realtime/stream');
    this.source = es;

    const markConnected = () => {
      const wasReconnect = this.hasConnectedOnce;
      this.hasConnectedOnce = true;
      this.connected = true;
      for (const sub of this.subscribers) {
        sub.onStatus?.(true, wasReconnect);
      }
    };

    es.addEventListener('ready', markConnected);
    es.onopen = markConnected;

    es.addEventListener('change', (raw: Event) => {
      const message = raw as MessageEvent<string>;
      let payload: ClientRealtimePayload;
      try {
        payload = JSON.parse(message.data) as ClientRealtimePayload;
      } catch {
        return;
      }
      if (!payload?.table || !payload?.eventType) return;
      for (const sub of this.subscribers) {
        if (sub.tables.has(payload.table)) {
          sub.onChange(payload);
        }
      }
    });

    es.onerror = () => {
      if (this.connected) {
        this.connected = false;
        for (const sub of this.subscribers) {
          sub.onStatus?.(false, false);
        }
      }
      // Browser EventSource automatically reconnects with retry: 3000ms.
    };
  }

  private close(): void {
    if (this.source) {
      this.source.close();
      this.source = null;
    }
    this.connected = false;
    this.hasConnectedOnce = false;
  }
}

const sharedClient = new SharedRealtimeClient();

export function subscribeRealtimeTables(
  tables: ClientRealtimeTable[],
  onChange: ChangeHandler,
  onStatus?: StatusHandler,
): () => void {
  return sharedClient.subscribe({
    tables: new Set(tables),
    onChange,
    onStatus,
  });
}
