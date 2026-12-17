import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { loginAs } from './support/auth';
import { userByKey } from './support/fixtures';
import { inboxFixture, signedClient } from './support/inbox';

test('el supervisor gestiona conversaciones sin recibir las transcripciones', async ({
  page,
}) => {
  const fixture = await inboxFixture();
  const { admin, accountId } = fixture;
  const callId = `wacid.${randomUUID()}`;
  const role = (value: string) =>
    admin
      .from('profiles')
      .update({ account_role: value })
      .eq('email', userByKey('acmeAgentTwo').email);
  try {
    const { data: agent } = await admin
      .from('profiles')
      .select('user_id')
      .eq('email', userByKey('acmeAgent').email)
      .single();
    await admin
      .from('conversations')
      .update({ assigned_agent_id: agent!.user_id })
      .eq('id', fixture.id);
    const { data: call, error } = await admin
      .from('call_sessions')
      .insert({
        account_id: accountId,
        conversation_id: fixture.id,
        contact_id: fixture.contactId,
        wa_call_id: callId,
        phone_number_id: 'e2e',
        offer_sdp: '',
        status: 'ended',
        outcome: 'accepted',
        answered_by: agent!.user_id,
        ended_at: new Date().toISOString(),
      })
      .select('id')
      .single();
    expect(error).toBeNull();
    const { data: consent } = await admin
      .from('call_transcription_consents')
      .insert({
        account_id: accountId,
        contact_id: fixture.contactId,
        granted: true,
        evidence_source: 'e2e',
        evidence_reference: 'e2e',
        purpose: 'e2e',
      })
      .select('id')
      .single();
    await admin
      .from('call_transcripts')
      .insert({
        call_session_id: call!.id,
        account_id: accountId,
        consent_id: consent!.id,
        state: 'available',
        transcript_text: 'Texto de prueba',
      });
    const url = `/api/export/transcripts?conversation=${fixture.id}`;

    // Solo el propietario recibe los archivos de su empresa.
    await loginAs(page, 'acmeAgentTwo');
    expect((await page.request.get(url)).status()).toBe(403);

    expect((await role('supervisor')).error).toBeNull();
    expect((await page.request.get(url)).status()).toBe(403);
    expect((await page.request.get('/api/export/full')).status()).toBe(403);
    expect(
      (
        await page.request.delete(`/api/calls/transcript?id=${call!.id}`)
      ).status()
    ).toBe(403);

    await page.goto('/settings?tab=calls');
    await expect(
      page.getByRole('heading', { name: /^(Calls|Llamadas)$/ }).first()
    ).toBeVisible();

    // Withdrawn while the session is open: API and direct access change at once.
    const revoke = (permission: string) =>
      admin
        .from('workspace_role_permissions')
        .insert({
          account_id: accountId,
          role: 'supervisor',
          permission,
          allowed: false,
        });
    expect((await revoke('transcripts.export')).error).toBeNull();
    expect((await page.request.get(`${url}&export=1`)).status()).toBe(403);
    expect((await page.request.get(url)).status()).toBe(403);
    const { client } = await signedClient('acmeAgentTwo');
    expect(
      (await client.from('conversations').select('id').eq('id', fixture.id))
        .data
    ).toHaveLength(1);
    expect((await revoke('conversations.read')).error).toBeNull();
    expect(
      (await client.from('conversations').select('id').eq('id', fixture.id))
        .data
    ).toEqual([]);

    // Never another company.
    const other = await signedClient('globexOwner');
    expect(
      (await other.client.from('call_sessions').select('id').eq('id', call!.id))
        .data
    ).toEqual([]);
  } finally {
    await admin
      .from('workspace_role_permissions')
      .delete()
      .eq('account_id', accountId)
      .eq('role', 'supervisor');
    await role('agent');
    await admin
      .from('call_transcript_archive')
      .delete()
      .eq('account_id', accountId)
      .eq('conversation_id', fixture.id);
    await admin.from('call_sessions').delete().eq('wa_call_id', callId);
    await fixture.cleanup();
  }
});
