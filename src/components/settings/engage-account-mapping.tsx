'use client'

import { useCallback, useEffect, useState } from 'react'
import { Loader2, Plus, RefreshCw, ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'

type Mapping = {
  provider_org_id: string
  phone_number_id: string
  created_at: string
  updated_at: string
}

export function EngageAccountMapping() {
  const [providerOrgId, setProviderOrgId] = useState('')
  const [phoneNumberId, setPhoneNumberId] = useState('')
  const [mappings, setMappings] = useState<Mapping[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const response = await fetch('/api/engage/account-mapping', { cache: 'no-store' })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Could not load mappings')
      setMappings(Array.isArray(data.mappings) ? data.mappings : [])
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not load WhatsApp routing')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  async function save() {
    if (!providerOrgId.trim() || !phoneNumberId.trim()) {
      toast.error('Enter both IDs to connect this number')
      return
    }
    setSaving(true)
    try {
      const response = await fetch('/api/engage/account-mapping', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider_org_id: providerOrgId.trim(),
          phone_number_id: phoneNumberId.trim(),
        }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Could not save mapping')
      setPhoneNumberId('')
      toast.success('WhatsApp number linked to this CSC')
      await load()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save mapping')
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="mt-6 rounded-xl border border-border bg-card p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-primary" />
            <h2 className="text-base font-semibold text-foreground">JANSEVA Engage routing</h2>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Link each Engage WhatsApp number to this CSC account. Messages from unlinked numbers are ignored.
          </p>
        </div>
        <button type="button" onClick={() => void load()} disabled={loading} className="rounded-md p-2 text-muted-foreground hover:bg-muted" aria-label="Refresh mappings">
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
        </button>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="text-sm font-medium text-foreground">
          Engage organisation ID
          <input value={providerOrgId} onChange={(e) => setProviderOrgId(e.target.value)} placeholder="Organisation ID from Engage" className="mt-1 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm font-normal outline-none focus:ring-2 focus:ring-ring" />
        </label>
        <label className="text-sm font-medium text-foreground">
          WhatsApp phone number ID
          <input value={phoneNumberId} onChange={(e) => setPhoneNumberId(e.target.value)} placeholder="Phone number ID from Engage" className="mt-1 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm font-normal outline-none focus:ring-2 focus:ring-ring" />
        </label>
      </div>
      <button type="button" onClick={() => void save()} disabled={saving || loading} className="mt-3 inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-60">
        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
        Link WhatsApp number
      </button>

      <div className="mt-5 border-t border-border pt-4">
        <h3 className="text-sm font-semibold text-foreground">Linked numbers</h3>
        {loading ? (
          <p className="mt-2 text-sm text-muted-foreground">Loading…</p>
        ) : mappings.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">No Engage numbers are linked to this CSC yet.</p>
        ) : (
          <ul className="mt-2 space-y-2">
            {mappings.map((mapping) => (
              <li key={mapping.phone_number_id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/50 px-3 py-2 text-sm">
                <span className="font-mono text-foreground">{mapping.phone_number_id}</span>
                <span className="text-xs text-muted-foreground">Org {mapping.provider_org_id}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}
