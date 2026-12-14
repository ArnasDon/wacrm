'use client'

import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Download, Loader2, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

interface EnquiryRow {
  id: string
  enquiry_number: string
  name?: string | null
  email?: string | null
  phone?: string | null
  channel: string
  qualification_status: string
  requirement?: string | null
  created_at: string
  attribution?: { utm_campaign?: string | null; utm_source?: string | null; is_first_touch?: boolean }[]
}

export default function EnquiriesPage() {
  const [rows, setRows] = useState<EnquiryRow[]>([])
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('')
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (q.trim()) params.set('q', q.trim())
      if (status) params.set('status', status)
      const res = await fetch(`/api/account/enquiries?${params}`, {
        cache: 'no-store',
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(data.error || 'Failed to load enquiries')
        return
      }
      setRows(data.enquiries ?? [])
    } finally {
      setLoading(false)
    }
  }, [q, status])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Enquiries</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Website and WhatsApp leads with attribution. Saved as soon as
            contact details are available.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => void load()}>
            <RefreshCw className="mr-1 h-3.5 w-3.5" /> Refresh
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              window.location.href = `/api/account/enquiries/export${status ? `?status=${status}` : ''}`
            }}
          >
            <Download className="mr-1 h-3.5 w-3.5" /> CSV
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={async () => {
              const res = await fetch('/api/account/crm-outbox/process', {
                method: 'POST',
              })
              const data = await res.json().catch(() => ({}))
              if (!res.ok) {
                toast.error(data.error || 'CRM outbox failed')
                return
              }
              toast.success(
                `CRM outbox: ${data.delivered ?? 0} delivered, ${data.failed ?? 0} failed (mock unless live URL)`,
              )
            }}
          >
            Deliver to CRM
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              window.location.href = '/settings?tab=crm'
            }}
          >
            CRM settings
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <Input
          placeholder="Search name, email, phone, ID…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="max-w-sm"
        />
        <select
          className="h-9 rounded-md border bg-background px-3 text-sm"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="">All statuses</option>
          <option value="new">New</option>
          <option value="contacted">Contacted</option>
          <option value="qualified">Qualified</option>
          <option value="unqualified">Unqualified</option>
          <option value="won">Won</option>
          <option value="lost">Lost</option>
        </select>
      </div>

      {loading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </div>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No enquiries yet.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-left text-sm">
            <thead className="bg-muted/50 text-xs uppercase text-muted-foreground">
              <tr>
                <th className="px-3 py-2">ID</th>
                <th className="px-3 py-2">Contact</th>
                <th className="px-3 py-2">Channel</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2">Requirement</th>
                <th className="px-3 py-2">First touch</th>
                <th className="px-3 py-2">Created</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const first = (r.attribution || []).find((a) => a.is_first_touch)
                return (
                  <tr key={r.id} className="border-t">
                    <td className="px-3 py-2 font-mono text-xs">
                      {r.enquiry_number}
                    </td>
                    <td className="px-3 py-2">
                      <div>{r.name || '—'}</div>
                      <div className="text-xs text-muted-foreground">
                        {[r.email, r.phone].filter(Boolean).join(' · ') || '—'}
                      </div>
                    </td>
                    <td className="px-3 py-2 capitalize">{r.channel}</td>
                    <td className="px-3 py-2">{r.qualification_status}</td>
                    <td className="max-w-[240px] truncate px-3 py-2">
                      {r.requirement || '—'}
                    </td>
                    <td className="px-3 py-2 text-xs text-muted-foreground">
                      {first
                        ? [first.utm_source, first.utm_campaign]
                            .filter(Boolean)
                            .join(' / ') || '—'
                        : '—'}
                    </td>
                    <td className="px-3 py-2 text-xs text-muted-foreground">
                      {new Date(r.created_at).toLocaleString()}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
