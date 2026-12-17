'use client'

import { useEffect, useState } from 'react'
import { useFormatter, useTranslations } from 'next-intl'
import { useRouteError } from '@/lib/i18n/use-route-error'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { memoryKinds, type MemoryKind } from '@/lib/ai/commercial-memory'

interface Fact {
  kind: MemoryKind
  value: string
  expires_at: string
}

export function CommercialMemory({ contactId }: { contactId: string }) {
  const t = useTranslations('AiCommercial')
  const routeError = useRouteError()
  const format = useFormatter()
  const [open, setOpen] = useState(false)
  const [facts, setFacts] = useState<Fact[]>()
  const [canWrite, setCanWrite] = useState(false)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState<MemoryKind>()
  const [reload, setReload] = useState(0)
  const url = `/api/ai/memory/${contactId}`
  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    void fetch(url, { cache: 'no-store', signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw new Error()
      const data = await response.json()
      if (!controller.signal.aborted) {
        setFacts(data.memories)
        setCanWrite(data.canWrite)
        setFailed(false)
      }
    }).catch(() => {
      if (!controller.signal.aborted) setFailed(true)
    })
    return () => controller.abort()
  }, [open, reload, url])

  async function save(kind: MemoryKind, value: string | null) {
    setBusy(kind)
    try {
      const response = await fetch(url, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, value }),
      })
      if (!response.ok) {
        toast.error(routeError(response, await response.json().catch(() => null)))
        return
      }
      setReload((count) => count + 1)
      toast.success(t('memorySaved'))
    } catch {
      toast.error(t('failed'))
    } finally {
      setBusy(undefined)
    }
  }

  return (
    <section className="space-y-2 rounded-lg border bg-card p-2 text-xs">
      <Button type="button" variant="ghost" size="sm" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        {t('memory')}
      </Button>
      {open && (failed ? <p role="alert">{t('failed')}</p> : !facts ? <p>{t('loading')}</p> :
        <div className="space-y-3 px-2 pb-2">
          {!canWrite && facts.length === 0 && <p>{t('noMemory')}</p>}
          {memoryKinds.map((kind) => {
            const fact = facts.find((item) => item.kind === kind)
            if (!canWrite && !fact) return null
            return (
              <form key={`${kind}:${fact?.value ?? ''}`} className="space-y-1" onSubmit={(event) => {
                event.preventDefault()
                const value = new FormData(event.currentTarget).get('value')
                if (typeof value === 'string') void save(kind, value)
              }}>
                <label className="grid gap-1">
                  {t(kind)}
                  {canWrite ? <Input name="value" defaultValue={fact?.value} maxLength={120} required /> : fact?.value}
                </label>
                {fact && <p className="text-muted-foreground">{t('expires', {
                  date: format.dateTime(new Date(fact.expires_at), { dateStyle: 'short' }),
                })}</p>}
                {canWrite && <div className="flex flex-wrap gap-1">
                  <Button size="xs" type="submit" disabled={!!busy}>{t('save')}</Button>
                  {fact && <Button size="xs" variant="outline" type="button" disabled={!!busy}
                    onClick={() => void save(kind, null)}>{t('remove')}</Button>}
                </div>}
              </form>
            )
          })}
        </div>)}
    </section>
  )
}
