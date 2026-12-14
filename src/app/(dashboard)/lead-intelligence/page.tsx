'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import { Download, Loader2, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'

type Metrics = {
  websiteConversations: number
  whatsappConversations: number
  uniqueContacts: number
  newIdentifiableLeads: number
  returningLeads: number
  totalEnquiries: number
  qualifiedEnquiries: number
  unqualifiedEnquiries: number
  pendingQualification: number
  aiHandledConversations: number
  humanHandledConversations: number
  humanHandoverCount: number
  crmDeliverySuccesses: number
  crmDeliveryFailures: number
}

type ReturningRow = {
  contactId: string
  name?: string | null
  phone?: string | null
  email?: string | null
  firstEnquiryAt?: string
  latestInteractionAt?: string
  returnTouches: number
  originalSource?: string | null
  latestSource?: string | null
  campaignHistory: string[]
  qualificationStatus?: string | null
  channels: string[]
  crmStatus?: string | null
}

const PRESETS = [
  { id: 'today', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: 'last_7_days', label: 'Last 7 days' },
  { id: 'last_30_days', label: 'Last 30 days' },
  { id: 'custom', label: 'Custom' },
]

function MetricCard({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl border bg-card p-4 shadow-sm">
      <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {label}
      </div>
      <div className="mt-2 text-2xl font-semibold tabular-nums">{value}</div>
    </div>
  )
}

export default function LeadIntelligencePage() {
  const [preset, setPreset] = useState('last_7_days')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [loading, setLoading] = useState(true)
  const [metrics, setMetrics] = useState<Metrics | null>(null)
  const [attribution, setAttribution] = useState<Record<string, unknown>>({})
  const [returning, setReturning] = useState<ReturningRow[]>([])
  const [rangeLabel, setRangeLabel] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams({
        preset,
        timezone: 'Asia/Kolkata',
      })
      if (preset === 'custom') {
        if (from) params.set('from', from)
        if (to) params.set('to', to)
      }
      const res = await fetch(`/api/account/lead-intelligence?${params}`, {
        cache: 'no-store',
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(data.error || 'Failed to load Lead Intelligence')
        return
      }
      setMetrics(data.metrics)
      setAttribution(data.attribution || {})
      setReturning(data.returningLeads || [])
      setRangeLabel(
        `${data.range?.timezone || 'Asia/Kolkata'} · ${data.range?.fromIso?.slice(0, 10)} → ${data.range?.toIso?.slice(0, 10)}`,
      )
    } finally {
      setLoading(false)
    }
  }, [preset, from, to])

  useEffect(() => {
    void load()
  }, [load])

  const platform = (attribution.firstTouchByPlatform || {}) as Record<
    string,
    number
  >

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Lead Intelligence</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Visitor engagement, enquiries, returning leads and marketing
            attribution — not ad-platform reporting.
          </p>
          {rangeLabel ? (
            <p className="mt-1 text-xs text-muted-foreground">{rangeLabel}</p>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => void load()}>
            <RefreshCw className="mr-1 h-3.5 w-3.5" /> Refresh
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              const params = new URLSearchParams({ preset, timezone: 'Asia/Kolkata' })
              if (preset === 'custom') {
                if (from) params.set('from', from)
                if (to) params.set('to', to)
              }
              window.location.href = `/api/account/lead-intelligence/export?${params}`
            }}
          >
            <Download className="mr-1 h-3.5 w-3.5" /> CSV
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm">
          <span className="mb-1 block text-muted-foreground">Range</span>
          <select
            className="h-9 rounded-md border bg-background px-3 text-sm"
            value={preset}
            onChange={(e) => setPreset(e.target.value)}
          >
            {PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
        {preset === 'custom' ? (
          <>
            <label className="text-sm">
              <span className="mb-1 block text-muted-foreground">From</span>
              <input
                type="date"
                className="h-9 rounded-md border bg-background px-3 text-sm"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
              />
            </label>
            <label className="text-sm">
              <span className="mb-1 block text-muted-foreground">To</span>
              <input
                type="date"
                className="h-9 rounded-md border bg-background px-3 text-sm"
                value={to}
                onChange={(e) => setTo(e.target.value)}
              />
            </label>
          </>
        ) : null}
      </div>

      {loading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </div>
      ) : metrics ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            <MetricCard label="Website conversations" value={metrics.websiteConversations} />
            <MetricCard label="WhatsApp conversations" value={metrics.whatsappConversations} />
            <MetricCard label="Unique contacts" value={metrics.uniqueContacts} />
            <MetricCard label="New identifiable leads" value={metrics.newIdentifiableLeads} />
            <MetricCard label="Returning leads" value={metrics.returningLeads} />
            <MetricCard label="Total enquiries" value={metrics.totalEnquiries} />
            <MetricCard label="Qualified" value={metrics.qualifiedEnquiries} />
            <MetricCard label="Unqualified" value={metrics.unqualifiedEnquiries} />
            <MetricCard label="Pending qualification" value={metrics.pendingQualification} />
            <MetricCard label="AI-handled" value={metrics.aiHandledConversations} />
            <MetricCard label="Human-handled" value={metrics.humanHandledConversations} />
            <MetricCard label="Human handovers" value={metrics.humanHandoverCount} />
            <MetricCard label="CRM successes" value={metrics.crmDeliverySuccesses} />
            <MetricCard label="CRM failures" value={metrics.crmDeliveryFailures} />
          </div>

          <section className="rounded-xl border p-4">
            <h2 className="text-sm font-semibold">First-touch marketing (attribution events)</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Only first-touch events in range. Missing campaign fields are not invented.
            </p>
            <div className="mt-3 grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
              {Object.entries(platform).map(([k, v]) => (
                <div key={k} className="rounded-lg bg-muted/40 px-3 py-2 text-sm">
                  <div className="text-xs text-muted-foreground">{k}</div>
                  <div className="font-semibold tabular-nums">{v}</div>
                </div>
              ))}
            </div>
          </section>

          <section className="space-y-3">
            <h2 className="text-sm font-semibold">Returning leads</h2>
            <div className="overflow-x-auto rounded-xl border">
              <table className="min-w-full text-left text-sm">
                <thead className="border-b bg-muted/40 text-xs uppercase text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2">Contact</th>
                    <th className="px-3 py-2">First enquiry</th>
                    <th className="px-3 py-2">Latest</th>
                    <th className="px-3 py-2">Returns</th>
                    <th className="px-3 py-2">Sources</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2">CRM</th>
                  </tr>
                </thead>
                <tbody>
                  {returning.length === 0 ? (
                    <tr>
                      <td className="px-3 py-6 text-muted-foreground" colSpan={7}>
                        No returning leads in this range.
                      </td>
                    </tr>
                  ) : (
                    returning.map((r) => (
                      <tr key={r.contactId} className="border-b last:border-0">
                        <td className="px-3 py-2">
                          <Link
                            href={`/contacts?q=${encodeURIComponent(r.phone || r.email || r.name || '')}`}
                            className="font-medium text-primary hover:underline"
                          >
                            {r.name || 'Unknown'}
                          </Link>
                          <div className="text-xs text-muted-foreground">
                            {[r.phone, r.email].filter(Boolean).join(' · ')}
                          </div>
                        </td>
                        <td className="px-3 py-2 text-xs">
                          {r.firstEnquiryAt
                            ? new Date(r.firstEnquiryAt).toLocaleString()
                            : '—'}
                        </td>
                        <td className="px-3 py-2 text-xs">
                          {r.latestInteractionAt
                            ? new Date(r.latestInteractionAt).toLocaleString()
                            : '—'}
                        </td>
                        <td className="px-3 py-2 tabular-nums">{r.returnTouches}</td>
                        <td className="px-3 py-2 text-xs">
                          <div>First: {r.originalSource || '—'}</div>
                          <div>Latest: {r.latestSource || '—'}</div>
                          {r.campaignHistory?.length ? (
                            <div className="text-muted-foreground">
                              {r.campaignHistory.join(', ')}
                            </div>
                          ) : null}
                        </td>
                        <td className="px-3 py-2 text-xs">
                          {r.qualificationStatus || '—'}
                          <div className="text-muted-foreground">
                            {(r.channels || []).join(', ')}
                          </div>
                        </td>
                        <td className="px-3 py-2 text-xs">{r.crmStatus || '—'}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : null}
    </div>
  )
}
