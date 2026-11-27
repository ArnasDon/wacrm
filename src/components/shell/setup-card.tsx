'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { RocketLaunchIcon } from '@phosphor-icons/react'
import { useTranslations } from 'next-intl'

import { buttonVariants } from '@/components/ui/button'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { createClient } from '@/lib/supabase/client'
import { setupSteps, type OverviewSetup } from '@/lib/dashboard/overview'
import { cn } from '@/lib/utils'

const DISMISS_KEY = 'efchat:setup-card-dismissed'

/** Four head-only counts; RLS scopes each to the signed-in account. */
async function loadSetup(): Promise<OverviewSetup | null> {
  const supabase = createClient()
  const [wa, contacts, templates, members] = await Promise.all([
    supabase.from('whatsapp_config').select('status').maybeSingle(),
    supabase.from('contacts').select('id', { count: 'exact', head: true }),
    supabase.from('message_templates').select('id', { count: 'exact', head: true }).eq('status', 'APPROVED'),
    supabase.from('profiles').select('id', { count: 'exact', head: true }),
  ])
  const err = wa.error ?? contacts.error ?? templates.error ?? members.error
  if (err) {
    console.error('[setup-card] load failed', { message: err.message, code: err.code })
    return null
  }
  return {
    whatsappConnected: wa.data?.status === 'connected',
    hasContacts: (contacts.count ?? 0) > 0,
    hasApprovedTemplate: (templates.count ?? 0) > 0,
    memberCount: members.count ?? 0,
    hasConversations: true,
  }
}

/** "Finish setup 3 of 4" card in the sidebar footer (refs: Mise, Fixora). */
export function SetupCard() {
  const t = useTranslations('Dashboard.overview.setup')
  const [setup, setSetup] = useState<OverviewSetup | null>(null)
  const [dismissed, setDismissed] = useState(true)

  useEffect(() => {
    let off = false
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setDismissed(localStorage.getItem(DISMISS_KEY) === '1')
    } catch {
      setDismissed(false)
    }
    loadSetup().then((s) => !off && setSetup(s))
    return () => {
      off = true
    }
  }, [])

  if (dismissed || !setup) return null
  const steps = setupSteps(setup)
  const done = steps.filter((s) => s.done).length
  const next = steps.find((s) => !s.done)
  if (!next) return null

  const skip = () => {
    setDismissed(true)
    try {
      localStorage.setItem(DISMISS_KEY, '1')
    } catch {
      // storage blocked: hidden for this visit only
    }
  }

  return (
    <div className="mx-2 mb-1 rounded-lg bg-card p-3 text-xs ring-1 ring-foreground/10 group-data-[collapsible=icon]:hidden [@media(max-height:820px)]:hidden">
      <span className="inline-flex size-7 items-center justify-center rounded-md bg-orange-400/15 text-orange-500">
        <RocketLaunchIcon className="size-4" />
      </span>
      <p className="mt-2 text-sm font-medium text-foreground">{t(`steps.${next.id}.title`)}</p>
      <p className="mt-0.5 text-muted-foreground">{t(`steps.${next.id}.description`)}</p>
      <Progress value={(done / steps.length) * 100} className="mt-3" aria-label={t('progress', { done, total: steps.length })} />
      <div className="mt-2 flex items-center gap-1">
        <span className="text-muted-foreground tabular-nums">{t('progress', { done, total: steps.length })}</span>
        <Button variant="ghost" size="xs" className="ml-auto" onClick={skip}>
          {t('skip')}
        </Button>
        <Link href={next.href} className={cn(buttonVariants({ variant: 'outline', size: 'xs' }))}>
          {t(`steps.${next.id}.action`)}
        </Link>
      </div>
    </div>
  )
}
