import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
import { subscribeForAccount, type RealtimeMessage } from '@/lib/realtime/bus';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const HEARTBEAT_MS = 25_000;

function formatSseFrame(eventName: string, payload: unknown, id?: string): string {
  const lines: string[] = [];
  if (id) lines.push(`id: ${id}`);
  lines.push(`event: ${eventName}`);
  lines.push(`data: ${JSON.stringify(payload)}`);
  return `${lines.join('\n')}\n\n`;
}

export async function GET(request: Request) {
  let ctx: { accountId: string; userId: string };
  try {
    ctx = await getCurrentAccount();
  } catch (err) {
    return toErrorResponse(err);
  }

  const encoder = new TextEncoder();
  let cleanup: (() => void) | null = null;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;

      const send = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          closed = true;
          cleanup?.();
        }
      };

      // Hint browser EventSource reconnect delay (3 seconds).
      send('retry: 3000\n\n');
      send(
        formatSseFrame('ready', {
          account_id: ctx.accountId,
          timestamp: new Date().toISOString(),
        }),
      );

      const unsubscribe = subscribeForAccount(
        { accountId: ctx.accountId, userId: ctx.userId },
        (event: RealtimeMessage) => {
          send(
            formatSseFrame(
              'change',
              {
                table: event.table,
                eventType: event.eventType,
                new: event.new,
                old: event.old,
                timestamp: event.timestamp,
              },
              event.id,
            ),
          );
        },
      );

      const heartbeat = setInterval(() => {
        send(': heartbeat\n\n');
      }, HEARTBEAT_MS);

      const onAbort = () => {
        if (closed) return;
        closed = true;
        cleanup?.();
        try {
          controller.close();
        } catch {
          // already closed
        }
      };

      cleanup = () => {
        clearInterval(heartbeat);
        unsubscribe();
        request.signal.removeEventListener('abort', onAbort);
      };

      request.signal.addEventListener('abort', onAbort, { once: true });
    },
    cancel() {
      cleanup?.();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}
