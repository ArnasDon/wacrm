// AG LABS: WhatsApp by QR code (Evolution API) for the caller's account.
//   GET    state, plus the QR code while pairing
//   POST   create the account's instance (or resume pairing)
//   PUT    reopen the current session, no new QR code
//   PATCH  unlink the current session and pair again
//   DELETE unlink the phone and remove the instance
// Owner and admin only, like the Meta connection.
import { NextResponse } from 'next/server';
import {
  ForbiddenError,
  UnauthorizedError,
  requireRole,
  toErrorResponse,
} from '@/lib/auth/account';
import { evolutionClientFromEnv } from '@/lib/whatsapp/evolution/client';
import {
  EvolutionConnectionError,
  disconnectEvolution,
  getEvolutionConnection,
  reconnectEvolution,
  restartEvolution,
  startEvolutionConnection,
} from '@/lib/whatsapp/evolution/connection';

const NO_STORE = { 'Cache-Control': 'no-store' };

function webhookBase(request: Request): string {
  const configured = process.env.EVOLUTION_WEBHOOK_BASE_URL?.trim();
  return (configured || new URL(request.url).origin).replace(/\/+$/, '');
}

function failure(err: unknown) {
  if (err instanceof EvolutionConnectionError) {
    const status = err.code === 'not_configured' ? 503 : 409;
    return NextResponse.json(
      { error: err.code },
      { status, headers: NO_STORE }
    );
  }
  if (err instanceof UnauthorizedError || err instanceof ForbiddenError) {
    return toErrorResponse(err);
  }
  console.error(
    '[evolution/connection]',
    err instanceof Error ? err.message : err
  );
  return NextResponse.json(
    { error: 'evolution_unavailable' },
    { status: 502, headers: NO_STORE }
  );
}

export async function GET() {
  try {
    const { supabase, accountId } = await requireRole('admin');
    const view = await getEvolutionConnection({
      db: supabase,
      client: evolutionClientFromEnv(),
      accountId,
    });
    return NextResponse.json(view, { headers: NO_STORE });
  } catch (err) {
    return failure(err);
  }
}

export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin');
    const base = webhookBase(request);
    const view = await startEvolutionConnection({
      db: supabase,
      client: evolutionClientFromEnv(),
      accountId,
      userId,
      webhookUrlFor: (instance) => `${base}/api/evolution/webhook/${instance}`,
    });
    return NextResponse.json(view, { headers: NO_STORE });
  } catch (err) {
    return failure(err);
  }
}

export async function PUT() {
  try {
    const { supabase, accountId } = await requireRole('admin');
    const view = await restartEvolution({
      db: supabase,
      client: evolutionClientFromEnv(),
      accountId,
    });
    return NextResponse.json(view, { headers: NO_STORE });
  } catch (err) {
    return failure(err);
  }
}

export async function PATCH() {
  try {
    const { supabase, accountId } = await requireRole('admin');
    const view = await reconnectEvolution({
      db: supabase,
      client: evolutionClientFromEnv(),
      accountId,
    });
    return NextResponse.json(view, { headers: NO_STORE });
  } catch (err) {
    return failure(err);
  }
}

export async function DELETE() {
  try {
    const { supabase, accountId } = await requireRole('admin');
    await disconnectEvolution({
      db: supabase,
      client: evolutionClientFromEnv(),
      accountId,
    });
    return NextResponse.json({ success: true }, { headers: NO_STORE });
  } catch (err) {
    return failure(err);
  }
}
