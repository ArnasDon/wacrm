'use client'

import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Loader2, Plus, Play } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RequireRole } from '@/components/auth/require-role'
import { useAuth } from '@/hooks/use-auth'
import { SettingsPanelHead } from './settings-panel-head'

type Dest = {
  id: string
  name: string
  is_active: boolean
  create_url: string
  method: string
  auth_type: string
}

export function CrmDestinationsSettings() {
  const { canEditSettings } = useAuth()
  const [rows, setRows] = useState<Dest[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [name, setName] = useState('Local mock CRM')
  const [createUrl, setCreateUrl] = useState(
    'http://127.0.0.1:3000/api/mock-crm/leads',
  )

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/account/crm-destinations', {
        cache: 'no-store',
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(data.error || 'Failed to load CRM destinations')
        return
      }
      setRows(data.destinations ?? [])
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const create = async () => {
    setBusy(true)
    try {
      const res = await fetch('/api/account/crm-destinations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim() || 'CRM destination',
          createUrl: createUrl.trim(),
          method: 'POST',
          authType: 'none',
          responseIdPath: 'id',
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(data.error || 'Create failed')
        return
      }
      toast.success('CRM destination saved (generic REST)')
      await load()
    } finally {
      setBusy(false)
    }
  }

  const processOutbox = async () => {
    setBusy(true)
    try {
      const res = await fetch('/api/account/crm-outbox/process', {
        method: 'POST',
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(data.error || 'Process failed')
        return
      }
      toast.success(
        `Outbox: ${data.delivered ?? 0} delivered, ${data.failed ?? 0} failed (mock CRM unless URL is live)`,
      )
    } finally {
      setBusy(false)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading…
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <SettingsPanelHead
        title="CRM destinations"
        description="Generic REST connector for external CRMs. Local mock endpoint is not a live CRM integration."
      />

      <Card>
        <CardContent className="space-y-3 pt-6">
          <h3 className="text-sm font-semibold">Configured destinations</h3>
          {rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">None yet.</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {rows.map((d) => (
                <li key={d.id} className="rounded-md border px-3 py-2">
                  <div className="font-medium">{d.name}</div>
                  <div className="text-muted-foreground break-all">
                    {d.method} {d.create_url}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <RequireRole min="admin">
        <Card>
          <CardContent className="space-y-3 pt-6">
            <div>
              <Label>Name</Label>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={!canEditSettings || busy}
              />
            </div>
            <div>
              <Label>Create lead URL</Label>
              <Input
                value={createUrl}
                onChange={(e) => setCreateUrl(e.target.value)}
                disabled={!canEditSettings || busy}
              />
              <p className="mt-1 text-xs text-muted-foreground">
                Use https in production. http://127.0.0.1 is allowed for the
                built-in mock CRM only.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                onClick={() => void create()}
                disabled={!canEditSettings || busy}
              >
                <Plus className="mr-1 h-4 w-4" /> Add destination
              </Button>
              <Button
                variant="outline"
                onClick={() => void processOutbox()}
                disabled={!canEditSettings || busy}
              >
                <Play className="mr-1 h-4 w-4" /> Process outbox
              </Button>
            </div>
          </CardContent>
        </Card>
      </RequireRole>
    </div>
  )
}
