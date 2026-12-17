'use client'

import { useEffect } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import { reportClientError } from './client-errors'

/** What `error.tsx` shows: the menu stays, and the screen can be tried again. */
export function ScreenError({ error, retry }: { error: unknown; retry: () => void }) {
  const t = useTranslations('Ui.problem')
  useEffect(() => reportClientError('screen', error), [error])
  const digest = error && typeof error === 'object' && 'digest' in error ? String(error.digest) : null

  return (
    <div role="alert" className="flex min-h-full flex-col items-center justify-center gap-4 p-6 text-center">
      <div className="max-w-md space-y-2">
        <h1 className="text-foreground text-lg font-semibold">{t('screenTitle')}</h1>
        <p className="text-muted-foreground text-sm">{t('screenText')}</p>
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        <Button onClick={() => retry()}>{t('retry')}</Button>
        <Button variant="outline" onClick={() => window.location.reload()}>{t('reload')}</Button>
      </div>
      {digest && <p className="text-muted-foreground text-xs">{t('reference', { digest })}</p>}
    </div>
  )
}
