import {
  ForbiddenError,
  UnauthorizedError,
  requireRole,
  toErrorResponse,
} from '@/lib/auth/account';
import { evolutionClientFromEnv } from '@/lib/whatsapp/evolution/client';
import { hasEvolutionInboundSilence } from '@/lib/whatsapp/evolution/health';

const headers = { 'Cache-Control': 'no-store' };

export async function GET() {
  try {
    const { supabase, accountId } = await requireRole('admin');
    const inboundQuiet = evolutionClientFromEnv()
      ? await hasEvolutionInboundSilence(supabase, accountId)
      : false;
    return Response.json({ inboundQuiet }, { headers });
  } catch (err) {
    if (err instanceof UnauthorizedError || err instanceof ForbiddenError) {
      return toErrorResponse(err);
    }
    console.error('[evolution/health] Could not check message activity', err);
    return Response.json(
      { error: 'health_unavailable' },
      { status: 502, headers }
    );
  }
}
