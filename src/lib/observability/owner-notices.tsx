'use client'

import { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { TriangleAlert, X } from 'lucide-react'
import type { Notice } from '@/app/api/health/notices/route'
import { IconButton } from '@/components/ui/icon-button'
import { useAuth } from '@/hooks/use-auth'

/** Notices of /api/health/notices. Only for the owner; asked once per visit. */
export function OwnerNotices() {
  const { accountRole } = useAuth()
  const t = useTranslations('Ui.operations')
  const pathname = usePathname()
  const [notices, setNotices] = useState<Notice[]>([])
  const isOwner = accountRole === 'owner'

  useEffect(() => {
    if (!isOwner) return
    const stop = new AbortController()
    // After the screen itself has loaded.
    const timer = setTimeout(() => {
      fetch('/api/health/notices', { signal: stop.signal })
        .then((response) => (response.ok ? response.json() : { notices: [] }))
        .then((body: { notices: Notice[] }) => setNotices(body.notices))
        .catch(() => {})
    }, 3_000)
    return () => {
      clearTimeout(timer)
      stop.abort()
    }
  }, [isOwner])

  // Stale figures matter where they are read.
  const shown = isOwner
    ? notices.filter(({ code }) => code !== 'ads_sync_stale' || pathname.startsWith('/campaigns'))
    : []
  if (shown.length === 0) return null
  return (
    <div role="status" className="border-border bg-card divide-border divide-y border-b">
      {shown.map(({ code, detail }) => (
        <div key={code} className="flex items-start gap-2 px-4 py-2 text-sm">
          <TriangleAlert aria-hidden className="text-muted-foreground mt-2 size-4 shrink-0" />
          <p className="min-w-0 flex-1 py-1.5 break-words">{t(code, { detail: detail ?? '' })}</p>
          <IconButton
            label={t('dismiss')}
            onClick={() => setNotices((current) => current.filter((notice) => notice.code !== code))}
          >
            <X aria-hidden className="size-4" />
          </IconButton>
        </div>
      ))}
    </div>
  )
}
