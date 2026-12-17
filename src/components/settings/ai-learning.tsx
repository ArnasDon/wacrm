'use client'

import { useEffect, useState, type FormEvent } from 'react'
import Link from 'next/link'
import { FilePenLine } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useRouteError } from '@/lib/i18n/use-route-error'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { useWorkspacePermissions } from '@/hooks/use-workspace-permissions'
import { useAuth } from '@/hooks/use-auth'

export function ProposeLearning({ conversationId }: { conversationId: string }) {
  const t = useTranslations('AiCommercial')
  const { can } = useWorkspacePermissions()
  const [open, setOpen] = useState(false)
  const routeError = useRouteError()
  const [busy, setBusy] = useState(false)
  if (!can('learning.propose')) return null

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setBusy(true)
    try {
      const response = await fetch('/api/ai/learning', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversationId, title: form.get('title'), content: form.get('content') }),
      })
      const result = await response.json().catch(() => null)
      if (!response.ok) {
        toast.error(routeError(response, result))
        return
      }
      toast.success(t('proposed'))
      setOpen(false)
    } catch {
      toast.error(t('failed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="icon-sm" variant="ghost" aria-label={t('propose')} title={t('propose')} />}>
        <FilePenLine className="size-4" />
      </DialogTrigger>
      <DialogContent>
        <DialogTitle>{t('propose')}</DialogTitle>
        <DialogDescription>{t('proposeHint')}</DialogDescription>
        <form onSubmit={submit} className="space-y-3">
          <Input name="title" aria-label={t('title')} placeholder={t('title')} maxLength={160} required />
          <Textarea name="content" aria-label={t('content')} placeholder={t('content')} maxLength={4000} rows={4} required />
          <Button type="submit" disabled={busy}>{t('submit')}</Button>
        </form>
      </DialogContent>
    </Dialog>
  )
}

interface Proposal {
  id: string
  conversation_id: string
  title: string
  content: string
}

export function ReviewLearning() {
  const t = useTranslations('AiCommercial')
  const { accountId } = useAuth()
  const { can } = useWorkspacePermissions()
  const allowed = can('learning.approve')
  const [loaded, setLoaded] = useState<{ account: string | null; proposals: Proposal[] | null }>()
  const [failed, setFailed] = useState(false)
  const proposals = loaded?.account === accountId ? loaded?.proposals : undefined
  useEffect(() => {
    if (!allowed || !accountId) return
    const controller = new AbortController()
    void fetch('/api/ai/learning', { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error()
        const { proposals } = await response.json()
        if (!controller.signal.aborted) {
          setFailed(false)
          setLoaded({ account: accountId, proposals })
        }
      }).catch(() => {
        if (!controller.signal.aborted) setFailed(true)
      })
    return () => controller.abort()
  }, [allowed, accountId])
  if (!allowed) return null
  return (
    <section className="space-y-3 rounded-lg border bg-card p-4">
      <h2 className="font-semibold">{t('reviews')}</h2>
      {failed ? <p role="alert">{t('failed')}</p> : !proposals ? <p>{t('loading')}</p> :
        proposals.length === 0 ? <p>{t('noProposals')}</p> : proposals.map((proposal) => (
          <ReviewProposal key={proposal.id} proposal={proposal} onComplete={() =>
            setLoaded((state) => state?.account === accountId ? {
              account: accountId, proposals: state.proposals?.filter(({ id }) => id !== proposal.id) ?? [],
            } : state)} />
        ))}
    </section>
  )
}

function ReviewProposal({ proposal, onComplete }: { proposal: Proposal; onComplete: () => void }) {
  const t = useTranslations('AiCommercial')
  const routeError = useRouteError()
  const [busy, setBusy] = useState(false)
  const [scrubbed, setScrubbed] = useState(false)
  async function review(action: 'approve' | 'reject', form?: FormData) {
    setBusy(true)
    try {
      const response = await fetch('/api/ai/learning', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: proposal.id, action, scrubbed, title: form?.get('title'), content: form?.get('content') }),
      })
      const result = await response.json().catch(() => null)
      if (!response.ok) {
        toast.error(routeError(response, result))
        return
      }
      onComplete()
      if (result.indexed === false) toast.warning(t('approvedNotIndexed'))
      else toast.success(t(action === 'approve' ? 'approved' : 'rejected'))
    } catch {
      toast.error(t('failed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="space-y-2 rounded-md border p-3" onSubmit={(event) => {
      event.preventDefault()
      void review('approve', new FormData(event.currentTarget))
    }}>
      <Link href={`/inbox/${proposal.conversation_id}`} className="text-sm text-primary underline">
        {t('openConversation')}
      </Link>
      <Input name="title" aria-label={t('title')} defaultValue={proposal.title} maxLength={160} required onChange={() => setScrubbed(false)} />
      <Textarea name="content" aria-label={t('content')} defaultValue={proposal.content} maxLength={4000} required onChange={() => setScrubbed(false)} />
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" checked={scrubbed} onChange={(event) => setScrubbed(event.target.checked)} />
        {t('scrubbed')}
      </label>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy || !scrubbed}>{t('approve')}</Button>
        <Button type="button" variant="outline" disabled={busy} onClick={() => void review('reject')}>{t('reject')}</Button>
      </div>
    </form>
  )
}
