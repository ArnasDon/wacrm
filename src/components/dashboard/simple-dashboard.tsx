'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { ArrowRight, Clock3, MessageCircle, MessagesSquare, Sparkles } from 'lucide-react'
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { createClient } from '@/lib/supabase/client'
import { useAuth } from '@/hooks/use-auth'
import { useRealtime } from '@/hooks/use-realtime'
import { loadLegacySimpleDashboard, type SimpleData } from '@/lib/dashboard/simple-fallback'
import { Button } from '@/components/ui/button'

export function SimpleDashboard() {
  const t = useTranslations('SimpleView')
  const { accountId, account } = useAuth()
  const [data, setData] = useState<SimpleData | null>(null)
  const [error, setError] = useState(false)
  const request = useRef(0)
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const refresh = useCallback(async () => {
    if (!accountId) return
    const current = ++request.current
    try {
      const db = createClient()
      let overview: SimpleData
      if (!account?.interfaceModeAvailable) {
        overview = await loadLegacySimpleDashboard(db, accountId)
      } else {
        const { data: result, error: err } = await db.rpc('simple_dashboard_overview')
        if (err?.code === 'PGRST202' || err?.code === '42883') {
          overview = await loadLegacySimpleDashboard(db, accountId)
        } else {
          if (err) throw err
          overview = result as SimpleData
        }
      }
      if (current !== request.current) return
      setData(overview); setError(false); setNow(Date.now())
    } catch (err) {
      if (current !== request.current) return
      console.error('[simple dashboard] load failed:', err)
      setError(true)
    }
  }, [accountId, account?.interfaceModeAvailable])
  useEffect(() => {
    setData(null)
    void refresh()
    const timer = window.setInterval(() => { if (!document.hidden) void refresh() }, 60000)
    return () => {
      window.clearInterval(timer)
      request.current++
      if (debounce.current) clearTimeout(debounce.current)
    }
  }, [refresh])
  const scheduleRefresh = useCallback(() => {
    if (debounce.current) clearTimeout(debounce.current)
    debounce.current = setTimeout(() => void refresh(), 1000)
  }, [refresh])
  useRealtime({ channelName: 'simple-dashboard', onMessageEvent: scheduleRefresh,
    onConversationEvent: scheduleRefresh })
  const minutes = data?.oldestWaitingSince ? Math.max(0, Math.floor((now - Date.parse(data.oldestWaitingSince)) / 60000)) : null
  const duration = minutes == null ? '' : minutes >= 60 ? Math.floor(minutes / 60) + 'h ' + minutes % 60 + 'm' : minutes + 'm'
  const days = data?.days.map(d => ({ ...d, label: new Intl.DateTimeFormat(undefined, { weekday: 'short', timeZone: 'UTC' })
    .format(new Date(d.day + 'T12:00:00Z')) })) ?? []
  const hours = data?.hours.map((count, hour) => ({ hour: String(hour).padStart(2, '0') + ':00', count })) ?? []
  const hasDays = days.some(d => d.messages > 0), hasHours = hours.some(h => h.count > 0)
  return <div className="simple-dashboard space-y-5">
    <header className="simple-heading">
      <p className="text-sm font-medium">{t('workspace')}</p>
      <h1 className="mt-1 text-3xl font-semibold tracking-tight sm:text-4xl">{t('title')}</h1>
      <p className="mt-2 text-sm opacity-80">{t('subtitle')}</p>
    </header>
    {error && !data ? <div role="alert" className="simple-panel">{t('loadError')} <Button variant="outline" onClick={() => void refresh()}>{t('retry')}</Button></div> :
    !data ? <div aria-busy="true" className="simple-panel">{t('loading')}</div> : <>
      <section aria-label={t('today')} className="grid gap-2.5 md:grid-cols-3">
        <Metric icon={Clock3} title={t('waiting')} value={data.waiting}
          detail={minutes === null ? t('waitingEmpty') : t('oldest', { duration })} />
        <Metric icon={MessagesSquare} title={t('handoffs')} value={data.handoffs}
          detail={data.handoffs === null ? t('handoffUnavailable') : data.handoffs ? t('handoffDetail') : t('handoffEmpty')} />
        <Metric icon={MessageCircle} title={t('today')} value={data.todayMessages}
          detail={t('botCount', { count: data.todayBot })} />
      </section>
      {(data.waiting > 0 || (data.handoffs ?? 0) > 0) && <Link href="/inbox" className="inline-flex items-center gap-2 text-sm font-semibold text-primary">
        {t('openInbox')} <ArrowRight size={16} /></Link>}
      <section className="grid gap-4 xl:grid-cols-[1.5fr_1fr]">
        <div className="simple-panel min-w-0">
          <h2 className="text-lg font-semibold">{t('daily')}</h2><p className="mt-1 text-sm text-muted-foreground">{t('lastWeek')}</p>
          {hasDays ? <div className="mt-5 h-56" role="img" aria-label={t('daily')}>
            <ResponsiveContainer width="100%" height="100%"><LineChart data={days} margin={{ left: 0, right: 12, top: 8, bottom: 0 }}>
              <CartesianGrid stroke="var(--simple-line)" strokeDasharray="3 4" vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 11 }} /><YAxis allowDecimals={false} width={34} tick={{ fontSize: 11 }} />
              <Tooltip /><Line type="monotone" dataKey="messages" name={t('messages')} stroke="var(--simple-accent)" strokeWidth={2.5} dot={false} isAnimationActive={false} />
              <Line type="monotone" dataKey="bot" name={t('bot')} stroke="var(--simple-secondary)" strokeWidth={2} dot={false} isAnimationActive={false} />
            </LineChart></ResponsiveContainer>
          </div> : <p className="simple-empty">{t('chartEmpty')}</p>}
          {hasDays && <div className="mt-3 flex gap-4 text-xs text-muted-foreground"><span><i className="simple-dot" /> {t('messages')}</span>
            <span><i className="simple-dot secondary" /> {t('bot')}</span></div>}
        </div>
        <div className="simple-panel min-w-0">
          <h2 className="text-lg font-semibold">{t('busiest')}</h2><p className="mt-1 text-sm text-muted-foreground">{t('hoursHint', { timezone: data.timezone })}</p>
          {hasHours ? <div className="mt-5 h-56" role="img" aria-label={t('busiest')}>
            <ResponsiveContainer width="100%" height="100%"><BarChart data={hours} margin={{ left: 0, right: 4 }}>
              <CartesianGrid stroke="var(--simple-line)" vertical={false} strokeDasharray="3 4" />
              <XAxis dataKey="hour" interval={5} tick={{ fontSize: 10 }} /><YAxis allowDecimals={false} width={30} tick={{ fontSize: 11 }} />
              <Tooltip /><Bar dataKey="count" name={t('customers')} fill="var(--simple-accent)" radius={[3,3,0,0]} isAnimationActive={false} />
            </BarChart></ResponsiveContainer>
          </div> : <p className="simple-empty">{t('chartEmpty')}</p>}
        </div>
      </section>
    </>}
  </div>
}
function Metric({ icon: Icon, title, value, detail }: {
  icon: typeof Sparkles; title: string; value: number | null; detail: string
}) {
  return <article className="simple-panel simple-metric">
    <div className="simple-metric-label"><Icon size={16} aria-hidden /> <span>{title}</span></div>
    <p className="simple-metric-value">{value === null ? '—' : value.toLocaleString()}</p>
    <p className="simple-metric-detail">{detail}</p>
  </article>
}
