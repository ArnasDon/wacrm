'use client'
import { useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useAuth } from '@/hooks/use-auth'
import { Button } from '@/components/ui/button'
import { toast } from 'sonner'

export function HandoffBanner({ id, assignee, claimedAt, summary, onClaim }: {
  id: string; assignee?: string | null; claimedAt?: string | null; summary?: string | null;
  onClaim: (id: string) => void
}) {
  const { user, accountRole } = useAuth()
  const [busy, setBusy] = useState(false)
  async function claim() {
    setBusy(true)
    try {
      const db = createClient()
      const { data, error } = await db.rpc('claim_handoff', { p_conversation: id })
      if (error || !data?.[0]) throw new Error('Could not claim this chat')
      const result = data[0] as { won: boolean; assignee: string | null; claimed_at: string | null }
      if (result.won && user) { onClaim(user.id); toast.success('Chat claimed'); return }
      let name = 'Another team member'
      if (result.assignee) {
        const { data: p } = await db.from('profiles').select('full_name').eq('user_id', result.assignee).maybeSingle()
        if (p?.full_name) name = p.full_name
      }
      toast.error(name + ' claimed this chat' + (result.claimed_at ? ' at ' + new Date(result.claimed_at).toLocaleString() : ''))
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Could not claim chat') }
    finally { setBusy(false) }
  }
  return <div className="border-b bg-amber-500/10 px-4 py-3 text-sm">
    <div className="flex items-center justify-between gap-2">
      <strong>{assignee ? 'Human handoff · Claimed' : 'Human handoff · Unclaimed'}</strong>
      {!assignee && accountRole !== 'viewer' && <Button size="sm" disabled={busy} onClick={() => void claim()}>Claim chat</Button>}
    </div>
    {summary && <p className="mt-1 whitespace-pre-wrap">{summary}</p>}
    {assignee && claimedAt && <p className="text-xs text-muted-foreground">Claimed {new Date(claimedAt).toLocaleString()}</p>}
  </div>
}

