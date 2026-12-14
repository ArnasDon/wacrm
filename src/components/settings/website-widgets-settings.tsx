'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Copy, Loader2, Plus, Save } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { RequireRole } from '@/components/auth/require-role'
import { useAuth } from '@/hooks/use-auth'
import { SettingsPanelHead } from './settings-panel-head'
import type { WebsiteSite, WebsiteWidget, WidgetReplyMode } from '@/lib/widget/types'

type EditDraft = {
  name: string
  brandName: string
  brandColor: string
  logoUrl: string
  welcomeMessage: string
  allowedOrigins: string
  replyMode: WidgetReplyMode
  suggestedQuestions: string
  continueWhatsappEnabled: boolean
  offlineMessage: string
  contactFields: string
  flowId: string
  businessHoursNote: string
}

function draftFromWidget(w: WebsiteWidget): EditDraft {
  return {
    name: w.name,
    brandName: w.brand_name ?? '',
    brandColor: w.brand_color || '#6d28d9',
    logoUrl: w.logo_url ?? '',
    welcomeMessage: w.welcome_message || 'Hi! How can we help?',
    allowedOrigins: (w.allowed_origins || []).join('\n'),
    replyMode:
      w.reply_mode ?? (w.ai_enabled ? 'hybrid' : 'human_only'),
    suggestedQuestions: (w.suggested_questions || []).join('\n'),
    continueWhatsappEnabled: w.continue_whatsapp_enabled !== false,
    offlineMessage: w.offline_message ?? '',
    contactFields: (Array.isArray(w.contact_fields) ? w.contact_fields : ['name', 'email', 'phone']).join(', '),
    flowId: w.flow_id ?? '',
    businessHoursNote:
      w.business_hours && typeof w.business_hours === 'object'
        ? JSON.stringify(w.business_hours)
        : '',
  }
}

export function WebsiteWidgetsSettings() {
  const { canEditSettings } = useAuth()
  const [sites, setSites] = useState<WebsiteSite[]>([])
  const [widgets, setWidgets] = useState<WebsiteWidget[]>([])
  const [loading, setLoading] = useState(true)
  const [siteName, setSiteName] = useState('')
  const [widgetName, setWidgetName] = useState('Website chat')
  const [selectedSiteId, setSelectedSiteId] = useState<string>('')
  const [origins, setOrigins] = useState(
    'http://localhost:3000\nhttp://127.0.0.1:4173\nhttp://localhost:4173',
  )
  const [welcome, setWelcome] = useState('Hi! How can we help?')
  const [replyMode, setReplyMode] = useState<WidgetReplyMode>('hybrid')
  const [suggested, setSuggested] = useState(
    'What services do you offer?\nHow can I get a quote?\nSpeak to a human',
  )
  const [busy, setBusy] = useState(false)
  const [edits, setEdits] = useState<Record<string, EditDraft>>({})
  const [savingId, setSavingId] = useState<string | null>(null)

  const origin =
    typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000'

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/account/website-widgets', { cache: 'no-store' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(data.error || 'Failed to load widgets')
        return
      }
      const nextWidgets = (data.widgets ?? []) as WebsiteWidget[]
      setSites(data.sites ?? [])
      setWidgets(nextWidgets)
      setEdits(
        Object.fromEntries(nextWidgets.map((w) => [w.id, draftFromWidget(w)])),
      )
      if (!selectedSiteId && data.sites?.[0]?.id) {
        setSelectedSiteId(data.sites[0].id)
      }
    } catch {
      toast.error('Network error')
    } finally {
      setLoading(false)
    }
  }, [selectedSiteId])

  useEffect(() => {
    void load()
  }, [load])

  const installSnippet = useMemo(() => {
    const w = widgets[0]
    if (!w) return ''
    return `<script src="${origin}/daniconnect-widget.js" data-widget="${w.public_id}" data-base="${origin}" async></script>`
  }, [widgets, origin])

  const createSite = async () => {
    if (!siteName.trim()) return
    setBusy(true)
    try {
      const res = await fetch('/api/account/website-widgets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'create_site', name: siteName.trim() }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(data.error || 'Failed to create site')
        return
      }
      setSiteName('')
      toast.success('Site created')
      await load()
      setSelectedSiteId(data.site.id)
    } finally {
      setBusy(false)
    }
  }

  const createWidget = async () => {
    if (!selectedSiteId) {
      toast.error('Create a site first')
      return
    }
    setBusy(true)
    try {
      const res = await fetch('/api/account/website-widgets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create_widget',
          siteId: selectedSiteId,
          name: widgetName.trim() || 'Website chat',
          allowedOrigins: origins
            .split(/[\n,]/)
            .map((s) => s.trim())
            .filter(Boolean),
          welcomeMessage: welcome,
          replyMode,
          suggestedQuestions: suggested
            .split('\n')
            .map((s) => s.trim())
            .filter(Boolean),
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(data.error || 'Failed to create widget')
        return
      }
      toast.success('Widget created')
      await load()
    } finally {
      setBusy(false)
    }
  }

  const saveWidget = async (id: string) => {
    const draft = edits[id]
    if (!draft) return
    setSavingId(id)
    try {
      const res = await fetch('/api/account/website-widgets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_widget',
          widgetId: id,
          name: draft.name.trim(),
          brandName: draft.brandName.trim() || null,
          brandColor: draft.brandColor.trim() || '#6d28d9',
          logoUrl: draft.logoUrl.trim() || null,
          welcomeMessage: draft.welcomeMessage,
          allowedOrigins: draft.allowedOrigins
            .split(/[\n,]/)
            .map((s) => s.trim())
            .filter(Boolean),
          replyMode: draft.replyMode,
          suggestedQuestions: draft.suggestedQuestions
            .split('\n')
            .map((s) => s.trim())
            .filter(Boolean),
          continueWhatsappEnabled: draft.continueWhatsappEnabled,
          offlineMessage: draft.offlineMessage,
          contactFields: draft.contactFields
            .split(/[,\n]/)
            .map((s) => s.trim())
            .filter(Boolean),
          flowId: draft.flowId.trim() || '',
          businessHours: draft.businessHoursNote.trim()
            ? (() => {
                try {
                  return JSON.parse(draft.businessHoursNote)
                } catch {
                  return { note: draft.businessHoursNote.trim() }
                }
              })()
            : null,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(data.error || 'Failed to save widget')
        return
      }
      toast.success('Widget saved')
      await load()
    } finally {
      setSavingId(null)
    }
  }

  const copy = async (text: string) => {
    await navigator.clipboard.writeText(text)
    toast.success('Copied')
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
        title="Website chat"
        description="Configure embeddable live-chat widgets for your websites. Visitors can chat in the browser without WhatsApp."
      />

      <Card>
        <CardContent className="space-y-4 pt-6">
          <h3 className="text-sm font-semibold">Sites / projects</h3>
          {sites.length === 0 ? (
            <p className="text-sm text-muted-foreground">No sites yet.</p>
          ) : (
            <ul className="space-y-1 text-sm">
              {sites.map((s) => (
                <li
                  key={s.id}
                  className="flex items-center justify-between rounded-md border px-3 py-2"
                >
                  <span>{s.name}</span>
                  <Button
                    size="sm"
                    variant={selectedSiteId === s.id ? 'default' : 'outline'}
                    onClick={() => setSelectedSiteId(s.id)}
                  >
                    Select
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <RequireRole min="admin">
            <div className="flex gap-2">
              <Input
                placeholder="Site / project name"
                value={siteName}
                onChange={(e) => setSiteName(e.target.value)}
                disabled={!canEditSettings || busy}
              />
              <Button
                onClick={() => void createSite()}
                disabled={!canEditSettings || busy}
              >
                <Plus className="mr-1 h-4 w-4" /> Add site
              </Button>
            </div>
          </RequireRole>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-4 pt-6">
          <h3 className="text-sm font-semibold">Widgets</h3>
          {widgets.length === 0 ? (
            <p className="text-sm text-muted-foreground">No widgets yet.</p>
          ) : (
            <ul className="space-y-4">
              {widgets.map((w) => {
                const draft = edits[w.id] ?? draftFromWidget(w)
                return (
                  <li key={w.id} className="rounded-md border p-4 text-sm space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-medium">{w.name}</div>
                        <div className="mt-1 text-muted-foreground">
                          Public id: <code>{w.public_id}</code>
                        </div>
                        <div className="mt-1 text-muted-foreground">
                          Mode: {draft.replyMode}
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            void copy(`${origin}/widget/${w.public_id}/embed`)
                          }
                        >
                          <Copy className="mr-1 h-3.5 w-3.5" /> Preview URL
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            window.open(
                              `/demo/chat?w=${encodeURIComponent(w.public_id)}`,
                              '_blank',
                            )
                          }
                        >
                          Same-origin demo
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            window.open(
                              `http://127.0.0.1:4173/?w=${encodeURIComponent(w.public_id)}&base=${encodeURIComponent(origin)}`,
                              '_blank',
                            )
                          }
                        >
                          Cross-origin demo
                        </Button>
                      </div>
                    </div>

                    <RequireRole min="admin">
                      <div className="grid gap-3 border-t pt-3 md:grid-cols-2">
                        <div>
                          <Label>Widget name</Label>
                          <Input
                            value={draft.name}
                            onChange={(e) =>
                              setEdits((prev) => ({
                                ...prev,
                                [w.id]: { ...draft, name: e.target.value },
                              }))
                            }
                            disabled={!canEditSettings}
                          />
                        </div>
                        <div>
                          <Label>Company / brand name</Label>
                          <Input
                            value={draft.brandName}
                            onChange={(e) =>
                              setEdits((prev) => ({
                                ...prev,
                                [w.id]: { ...draft, brandName: e.target.value },
                              }))
                            }
                            disabled={!canEditSettings}
                          />
                        </div>
                        <div>
                          <Label>Brand color</Label>
                          <Input
                            type="color"
                            value={draft.brandColor}
                            onChange={(e) =>
                              setEdits((prev) => ({
                                ...prev,
                                [w.id]: {
                                  ...draft,
                                  brandColor: e.target.value,
                                },
                              }))
                            }
                            disabled={!canEditSettings}
                          />
                        </div>
                        <div>
                          <Label>Logo URL</Label>
                          <Input
                            value={draft.logoUrl}
                            onChange={(e) =>
                              setEdits((prev) => ({
                                ...prev,
                                [w.id]: { ...draft, logoUrl: e.target.value },
                              }))
                            }
                            disabled={!canEditSettings}
                            placeholder="https://…"
                          />
                        </div>
                        <div className="md:col-span-2">
                          <Label>Welcome message</Label>
                          <Textarea
                            value={draft.welcomeMessage}
                            onChange={(e) =>
                              setEdits((prev) => ({
                                ...prev,
                                [w.id]: {
                                  ...draft,
                                  welcomeMessage: e.target.value,
                                },
                              }))
                            }
                            disabled={!canEditSettings}
                            rows={2}
                          />
                        </div>
                        <div className="md:col-span-2">
                          <Label>Allowed origins (one per line)</Label>
                          <Textarea
                            value={draft.allowedOrigins}
                            onChange={(e) =>
                              setEdits((prev) => ({
                                ...prev,
                                [w.id]: {
                                  ...draft,
                                  allowedOrigins: e.target.value,
                                },
                              }))
                            }
                            disabled={!canEditSettings}
                            rows={3}
                          />
                        </div>
                        <div>
                          <Label>Reply mode</Label>
                          <select
                            className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm"
                            value={draft.replyMode}
                            onChange={(e) =>
                              setEdits((prev) => ({
                                ...prev,
                                [w.id]: {
                                  ...draft,
                                  replyMode: e.target.value as WidgetReplyMode,
                                },
                              }))
                            }
                            disabled={!canEditSettings}
                          >
                            <option value="hybrid">Hybrid AI + human</option>
                            <option value="ai_only">AI only</option>
                            <option value="human_only">Human only</option>
                          </select>
                        </div>
                        <div className="flex items-end gap-2 pb-1">
                          <label className="flex items-center gap-2 text-sm">
                            <input
                              type="checkbox"
                              checked={draft.continueWhatsappEnabled}
                              onChange={(e) =>
                                setEdits((prev) => ({
                                  ...prev,
                                  [w.id]: {
                                    ...draft,
                                    continueWhatsappEnabled: e.target.checked,
                                  },
                                }))
                              }
                              disabled={!canEditSettings}
                            />
                            WhatsApp continuation
                          </label>
                        </div>
                        <div className="md:col-span-2">
                          <Label>Suggested questions (one per line)</Label>
                          <Textarea
                            value={draft.suggestedQuestions}
                            onChange={(e) =>
                              setEdits((prev) => ({
                                ...prev,
                                [w.id]: {
                                  ...draft,
                                  suggestedQuestions: e.target.value,
                                },
                              }))
                            }
                            disabled={!canEditSettings}
                            rows={3}
                          />
                        </div>
                        <div className="md:col-span-2">
                          <Label>Offline message</Label>
                          <Input
                            value={draft.offlineMessage}
                            onChange={(e) =>
                              setEdits((prev) => ({
                                ...prev,
                                [w.id]: {
                                  ...draft,
                                  offlineMessage: e.target.value,
                                },
                              }))
                            }
                            disabled={!canEditSettings}
                          />
                        </div>
                        <div>
                          <Label>Contact fields (comma-separated)</Label>
                          <Input
                            value={draft.contactFields}
                            onChange={(e) =>
                              setEdits((prev) => ({
                                ...prev,
                                [w.id]: {
                                  ...draft,
                                  contactFields: e.target.value,
                                },
                              }))
                            }
                            disabled={!canEditSettings}
                            placeholder="name, email, phone"
                          />
                        </div>
                        <div>
                          <Label>Flow ID (optional)</Label>
                          <Input
                            value={draft.flowId}
                            onChange={(e) =>
                              setEdits((prev) => ({
                                ...prev,
                                [w.id]: { ...draft, flowId: e.target.value },
                              }))
                            }
                            disabled={!canEditSettings}
                            placeholder="UUID from Flows"
                          />
                        </div>
                        <div className="md:col-span-2">
                          <Label>Business hours (JSON or note)</Label>
                          <Textarea
                            value={draft.businessHoursNote}
                            onChange={(e) =>
                              setEdits((prev) => ({
                                ...prev,
                                [w.id]: {
                                  ...draft,
                                  businessHoursNote: e.target.value,
                                },
                              }))
                            }
                            disabled={!canEditSettings}
                            rows={2}
                            placeholder='{"timezone":"Asia/Kolkata","mon":"09:00-18:00"}'
                          />
                        </div>
                        <p className="md:col-span-2 text-xs text-muted-foreground">
                          AI replies reuse the account AI agent + knowledge base
                          from Settings → AI (when configured). Without provider
                          keys, hybrid mode uses the built-in qualification
                          rule-bot.
                        </p>
                        <div className="md:col-span-2">
                          <Button
                            onClick={() => void saveWidget(w.id)}
                            disabled={!canEditSettings || savingId === w.id}
                          >
                            {savingId === w.id ? (
                              <Loader2 className="mr-1 h-4 w-4 animate-spin" />
                            ) : (
                              <Save className="mr-1 h-4 w-4" />
                            )}
                            Save widget
                          </Button>
                        </div>
                      </div>
                    </RequireRole>
                  </li>
                )
              })}
            </ul>
          )}

          <RequireRole min="admin">
            <div className="grid gap-3 border-t pt-4">
              <h4 className="text-sm font-medium">Create widget</h4>
              <div>
                <Label htmlFor="wname">Widget name</Label>
                <Input
                  id="wname"
                  value={widgetName}
                  onChange={(e) => setWidgetName(e.target.value)}
                  disabled={!canEditSettings || busy}
                />
              </div>
              <div>
                <Label htmlFor="origins">Allowed origins (one per line)</Label>
                <Textarea
                  id="origins"
                  value={origins}
                  onChange={(e) => setOrigins(e.target.value)}
                  disabled={!canEditSettings || busy}
                  rows={3}
                />
              </div>
              <div>
                <Label htmlFor="welcome">Welcome message</Label>
                <Textarea
                  id="welcome"
                  value={welcome}
                  onChange={(e) => setWelcome(e.target.value)}
                  disabled={!canEditSettings || busy}
                  rows={2}
                />
              </div>
              <div>
                <Label htmlFor="replyMode">Reply mode</Label>
                <select
                  id="replyMode"
                  className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm"
                  value={replyMode}
                  onChange={(e) =>
                    setReplyMode(e.target.value as WidgetReplyMode)
                  }
                  disabled={!canEditSettings || busy}
                >
                  <option value="hybrid">Hybrid AI + human</option>
                  <option value="ai_only">AI only</option>
                  <option value="human_only">Human only</option>
                </select>
              </div>
              <div>
                <Label htmlFor="suggested">Suggested questions</Label>
                <Textarea
                  id="suggested"
                  value={suggested}
                  onChange={(e) => setSuggested(e.target.value)}
                  disabled={!canEditSettings || busy}
                  rows={3}
                />
              </div>
              <Button
                onClick={() => void createWidget()}
                disabled={!canEditSettings || busy}
              >
                <Plus className="mr-1 h-4 w-4" /> Create widget
              </Button>
            </div>
          </RequireRole>
        </CardContent>
      </Card>

      {installSnippet ? (
        <Card>
          <CardContent className="space-y-3 pt-6">
            <h3 className="text-sm font-semibold">Install snippet</h3>
            <pre className="overflow-x-auto rounded-md bg-muted p-3 text-xs">
              {installSnippet}
            </pre>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void copy(installSnippet)}
            >
              <Copy className="mr-1 h-3.5 w-3.5" /> Copy
            </Button>
            <p className="text-xs text-muted-foreground">
              Cross-origin demo: run{' '}
              <code>node scripts/demo-external-site.mjs</code> then open
              http://127.0.0.1:4173
            </p>
          </CardContent>
        </Card>
      ) : null}
    </div>
  )
}
