import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    if (!UUID_RE.test(id)) {
      return NextResponse.json({ error: 'Invalid message id.' }, { status: 400 });
    }

    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // Resolve caller's account_id via profiles
    const { data: profile } = await supabase
      .from('profiles')
      .select('account_id')
      .eq('user_id', user.id)
      .maybeSingle();

    const accountId = profile?.account_id as string | undefined;
    if (!accountId) {
      return NextResponse.json(
        { error: 'Your profile is not linked to an account.' },
        { status: 403 }
      );
    }

    // Verify message exists and belongs to a conversation in the caller's account
    const { data: message, error: lookupErr } = await supabase
      .from('messages')
      .select('id, conversation_id, conversations!inner(account_id)')
      .eq('id', id)
      .maybeSingle();

    if (lookupErr || !message) {
      return NextResponse.json({ error: 'Message not found.' }, { status: 404 });
    }

    // Ensure account matches
    const conversation = message.conversations as unknown as { account_id: string };
    if (conversation.account_id !== accountId) {
      return NextResponse.json({ error: 'Message not found.' }, { status: 404 });
    }

    // Delete message
    const { error: delErr } = await supabase
      .from('messages')
      .delete()
      .eq('id', id);

    if (delErr) {
      return NextResponse.json(
        { error: `Failed to delete message: ${delErr.message}` },
        { status: 500 }
      );
    }

    return new NextResponse(null, { status: 204 });
  } catch (error) {
    console.error('Error deleting message:', error);
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : 'Failed to delete message.',
      },
      { status: 500 }
    );
  }
}
