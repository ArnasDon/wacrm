"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { LightningIcon as Zap, PlusIcon as Plus, DotsThreeVerticalIcon as MoreVertical, CopyIcon as Copy, PencilIcon as Pencil, TrashIcon as Trash2, FileTextIcon as FileText, ChatCircleIcon as MessageCircle, ClockIcon as Clock, UsersIcon as Users, PhoneCallIcon as PhoneCall, CircleNotchIcon as Loader2, PlayIcon } from "@phosphor-icons/react";
import { IconTile } from "@/components/page/parts"
import { Callout, EmptyPanel, HeadLabel, IconTile as EfIconTile, KeyValues, PageHeader, Panel, Segmented, SHEET, StatRow, Toolbar } from "@/components/ef"
import { SelectCells, SelectHead, useRowSelection, type RowSelection } from "@/components/page/table-bits"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"

import { createClient } from "@/lib/supabase/client"
import { useCan } from "@/hooks/use-can"
import { useTranslations } from "next-intl"
import type { Automation } from "@/types"
import { Button } from "@/components/ui/button"
import { GatedButton } from "@/components/ui/gated-button"
import { Switch } from "@/components/ui/switch"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { AUTOMATION_TEMPLATES, type TemplateSlug } from "@/lib/automations/templates"
import { triggerMeta, formatRelative, isKnownTrigger } from "@/lib/automations/trigger-meta"
import { cn } from "@/lib/utils"

const TEMPLATE_ORDER: TemplateSlug[] = [
  "welcome_message",
  "out_of_office",
  "lead_qualifier",
  "follow_up_reminder",
]

const TEMPLATE_ICON: Record<TemplateSlug, typeof Zap> = {
  welcome_message: MessageCircle,
  out_of_office: Clock,
  lead_qualifier: Users,
  follow_up_reminder: PhoneCall,
}

export default function AutomationsPage() {
  const router = useRouter()
  const canCreate = useCan("send-messages")
  const t = useTranslations("Automations.list")
  const tGate = useTranslations("GatedButton")
  const [automations, setAutomations] = useState<Automation[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pendingDelete, setPendingDelete] = useState<Automation | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [view, setView] = useState<"all" | "active" | "paused">("all")
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const tRelative = useTranslations("Automations.relative")
  const sel = useRowSelection(
    (automations ?? [])
      .filter((a) => (view === "all" ? true : view === "active" ? a.is_active : !a.is_active))
      .map((a) => a.id),
  )

  async function load() {
    try {
      const supabase = createClient()
      const { data, error: fetchErr } = await supabase
        .from("automations")
        .select("*")
        .order("created_at", { ascending: false })
      if (fetchErr) throw fetchErr
      setAutomations((data ?? []) as Automation[])
    } catch (err) {
      setError(err instanceof Error ? err.message : t("loadFailed"))
    }
  }

  useEffect(() => {
    load()
  }, [])

  async function toggleActive(a: Automation, next: boolean) {
    // Optimistic flip so the switch feels instant.
    setAutomations((prev) =>
      prev?.map((x) => (x.id === a.id ? { ...x, is_active: next } : x)) ?? prev,
    )
    const res = await fetch(`/api/automations/${a.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ is_active: next }),
    })
    if (!res.ok) {
      // Roll back on error.
      setAutomations((prev) =>
        prev?.map((x) => (x.id === a.id ? { ...x, is_active: !next } : x)) ?? prev,
      )
      const body = await res.json().catch(() => ({}))
      toast.error(body?.error ?? t("toasts.updateError"))
      return
    }
    toast.success(next ? t("toasts.activated") : t("toasts.paused"))
  }

  async function duplicate(a: Automation) {
    const res = await fetch(`/api/automations/${a.id}/duplicate`, { method: "POST" })
    if (!res.ok) {
      const body = await res.json().catch(() => ({}))
      toast.error(body?.error ?? t("toasts.duplicateError"))
      return
    }
    toast.success(t("toasts.duplicated"))
    load()
  }

  async function confirmDelete() {
    if (!pendingDelete) return
    setDeleting(true)
    const res = await fetch(`/api/automations/${pendingDelete.id}`, { method: "DELETE" })
    setDeleting(false)
    if (!res.ok) {
      const body = await res.json().catch(() => ({}))
      toast.error(body?.error ?? t("toasts.deleteError"))
      return
    }
    toast.success(t("toasts.deleted"))
    setPendingDelete(null)
    load()
  }

  async function startFromTemplate(slug: TemplateSlug) {
    router.push(`/automations/new?template=${slug}`)
  }

  if (error) {
    return (
      <div className="flex h-64 flex-col items-center justify-center gap-2">
        <p className="text-sm text-status-critical">{error}</p>
        <Button variant="outline" onClick={() => window.location.reload()}>
          {t("retry")}
        </Button>
      </div>
    )
  }

  if (automations === null) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    )
  }

  const showTemplates = automations.length < 3

  const activeCount = automations.filter((a) => a.is_active).length
  const totalRuns = automations.reduce((n, a) => n + (a.execution_count ?? 0), 0)
  const lastRun = automations.reduce<string | null>(
    (m, a) => (a.last_executed_at && (!m || a.last_executed_at > m) ? a.last_executed_at : m),
    null,
  )
  const shown = automations.filter((a) => (view === "all" ? true : view === "active" ? a.is_active : !a.is_active))

  const selected = shown.find((a) => a.id === selectedId) ?? shown[0] ?? null
  function openRow(id: string) {
    if (window.matchMedia("(min-width: 80rem)").matches) setSelectedId(id)
    else router.push(`/automations/${id}/edit`)
  }

  return (
    <div className="mx-auto max-w-[1400px] space-y-6">
      <PageHeader
        title={t("title")}
        context={t("subtitle")}
        actions={
          <GatedButton canAct={canCreate} gateReason={tGate("reasons.createAutomations")} onClick={() => router.push("/automations/new")}>
            <Plus />
            {t("create")}
          </GatedButton>
        }
      />

      {automations.length > 0 && (
        <StatRow
          items={[
            { label: t("statActive"), value: activeCount, pill: t("statOf", { total: automations.length }) },
            { label: t("statRuns"), value: totalRuns.toLocaleString() },
            { label: t("statLastRun"), value: lastRun ? formatRelative(lastRun, tRelative) : "—" },
          ]}
        />
      )}

      {showTemplates && (
        <Panel icon={Zap} title={t("templatesTitle")}>
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
            {TEMPLATE_ORDER.map((slug) => {
              const tpl = AUTOMATION_TEMPLATES[slug]
              const Icon = TEMPLATE_ICON[slug]
              return (
                <button
                  key={slug}
                  type="button"
                  onClick={() => startFromTemplate(slug)}
                  className="flex items-start gap-3 rounded-md bg-inset p-3 text-left ring-1 ring-line transition-colors hover:bg-muted"
                >
                  <EfIconTile icon={Icon} size="sm" />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium">{tpl.name}</span>
                    <span className="mt-0.5 line-clamp-2 block text-xs text-muted-foreground">{tpl.description}</span>
                  </span>
                </button>
              )
            })}
          </div>
        </Panel>
      )}

      {automations.length === 0 ? (
        <Panel>
          <EmptyPanel icon={Zap} title={t("emptyTitle")} hint={t("emptyDesc")} />
        </Panel>
      ) : (
        <>
          <Toolbar>
            <Segmented
              value={view}
              onChange={setView}
              label={t("title")}
              items={[
                { value: "all", label: t("viewAll"), count: automations.length },
                { value: "active", label: t("viewActive"), count: activeCount },
                { value: "paused", label: t("viewPaused"), count: automations.length - activeCount },
              ]}
            />
          </Toolbar>
          <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
            <Panel flush>
              <div className="overflow-x-auto">
                <Table className={SHEET.table}>
                  <TableHeader>
                    <TableRow className={SHEET.headRow}>
                      <SelectHead sel={sel} />
                      <TableHead><HeadLabel icon={Zap}>{t("colName")}</HeadLabel></TableHead>
                      <TableHead><HeadLabel icon={PlayIcon}>{t("when")}</HeadLabel></TableHead>
                      <TableHead className="hidden text-right md:table-cell">{t("statRuns")}</TableHead>
                      <TableHead>{t("colStatus")}</TableHead>
                      <TableHead className="w-10" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {shown.map((a, i) => (
                      <AutomationRow
                        key={a.id}
                        index={i}
                        sel={sel}
                        automation={a}
                        selected={a.id === selected?.id}
                        onRowClick={() => openRow(a.id)}
                        onToggle={(next) => toggleActive(a, next)}
                        onEdit={() => router.push(`/automations/${a.id}/edit`)}
                        onDuplicate={() => duplicate(a)}
                        onLogs={() => router.push(`/automations/${a.id}/logs`)}
                        onDelete={() => setPendingDelete(a)}
                        t={t}
                      />
                    ))}
                  </TableBody>
                </Table>
              </div>
              {shown.length === 0 && <p className="px-4 py-10 text-center text-sm text-muted-foreground">{t("viewEmpty")}</p>}
            </Panel>

            {selected && (
              <AutomationInspector
                automation={selected}
                onToggle={(next) => toggleActive(selected, next)}
                onEdit={() => router.push(`/automations/${selected.id}/edit`)}
                onLogs={() => router.push(`/automations/${selected.id}/logs`)}
                t={t}
              />
            )}
          </div>
        </>
      )}

      <Dialog open={!!pendingDelete} onOpenChange={(v) => !v && setPendingDelete(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("deleteTitle")}</DialogTitle>
            <DialogDescription>
              {t("deleteDesc", { name: pendingDelete?.name ?? "" })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="ghost"
              onClick={() => setPendingDelete(null)}
              disabled={deleting}
            >
              {t("cancel")}
            </Button>
            <Button
              variant="destructive"
              onClick={confirmDelete}
              disabled={deleting}
            >
              {deleting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
              {t("delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function AutomationRow({
  automation,
  index,
  sel,
  selected,
  onRowClick,
  onToggle,
  onEdit,
  onDuplicate,
  onLogs,
  onDelete,
  t,
}: {
  automation: Automation
  index: number
  sel: RowSelection
  selected: boolean
  onRowClick: () => void
  onToggle: (next: boolean) => void
  onEdit: () => void
  onDuplicate: () => void
  onLogs: () => void
  onDelete: () => void
  t: ReturnType<typeof useTranslations>
}) {
  const tTriggers = useTranslations("Automations.builder.triggers")
  const meta = triggerMeta(automation.trigger_type)
  const triggerLabel = isKnownTrigger(automation.trigger_type)
    ? tTriggers(`${automation.trigger_type}.label`)
    : automation.trigger_type
  return (
    <TableRow data-state={selected || sel.selected.has(automation.id) ? "selected" : undefined} className={cn(SHEET.row, "cursor-pointer")} onClick={onRowClick}>
      <SelectCells sel={sel} id={automation.id} index={index} label={automation.name} />
      <TableCell>
        <div className="flex items-center gap-3">
          <IconTile icon={Zap} />
          <div className="min-w-0">
            <p className="truncate font-medium text-foreground">{automation.name}</p>
            <p className="max-w-xs truncate text-xs text-muted-foreground">{automation.description || t("noDescription")}</p>
          </div>
        </div>
      </TableCell>
      <TableCell>
        <span className={cn("inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium", meta.pillClass)}>{triggerLabel}</span>
      </TableCell>
      <TableCell className="hidden text-right tabular-nums md:table-cell">{automation.execution_count.toLocaleString()}</TableCell>
      <TableCell onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2">
          <Switch
            checked={automation.is_active}
            onCheckedChange={(v) => onToggle(!!v)}
            aria-label={automation.is_active ? t("deactivate") : t("activate")}
          />
          <span className={cn("text-xs", automation.is_active ? "text-status-good" : "text-muted-foreground")}>
            {automation.is_active ? t("on") : t("off")}
          </span>
        </div>
      </TableCell>
      <TableCell onClick={(e) => e.stopPropagation()}>
        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label={t("openMenu")}
            className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <MoreVertical className="size-4" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={onEdit}>
              <Pencil />
              {t("edit")}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onDuplicate}>
              <Copy />
              {t("duplicate")}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onLogs}>
              <FileText />
              {t("viewLogs")}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onClick={onDelete}>
              <Trash2 />
              {t("delete")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </TableCell>
    </TableRow>
  )
}

/** Right-hand inspector: the automation as one sentence, its numbers and controls. */
function AutomationInspector({
  automation: a,
  onToggle,
  onEdit,
  onLogs,
  t,
}: {
  automation: Automation
  onToggle: (next: boolean) => void
  onEdit: () => void
  onLogs: () => void
  t: ReturnType<typeof useTranslations>
}) {
  const tTriggers = useTranslations("Automations.builder.triggers")
  const tRelative = useTranslations("Automations.relative")
  const trigger = isKnownTrigger(a.trigger_type) ? tTriggers(`${a.trigger_type}.label`) : a.trigger_type
  return (
    <div className="space-y-6 xl:sticky xl:top-0">
      <Panel
        icon={Zap}
        iconTone={a.is_active ? "good" : "neutral"}
        title={a.name}
        action={
          <span className="flex items-center gap-2 text-sm text-muted-foreground">
            {a.is_active ? t("on") : t("off")}
            <Switch checked={a.is_active} onCheckedChange={(v) => onToggle(!!v)} aria-label={a.is_active ? t("deactivate") : t("activate")} />
          </span>
        }
      >
        <div className="rounded-md bg-inset p-3.5 ring-1 ring-line">
          <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{t("when")}</p>
          <p className="mt-1 text-[15px] font-medium">{trigger}</p>
          <p className="mt-2 text-sm text-muted-foreground">{a.description || t("noDescription")}</p>
        </div>
        <div className="mt-5">
          <KeyValues
            items={[
              { icon: PlayIcon, label: t("statRuns"), value: a.execution_count.toLocaleString() },
              { icon: Clock, label: t("statLastRun"), value: formatRelative(a.last_executed_at, tRelative) },
            ]}
          />
        </div>
        <div className="mt-5 flex gap-2">
          <Button className="flex-1" onClick={onEdit}>
            <Pencil />
            {t("edit")}
          </Button>
          <Button variant="outline" onClick={onLogs}>
            <FileText />
            {t("viewLogs")}
          </Button>
        </div>
      </Panel>
      {!a.is_active && (
        <Callout tone="warn" icon={Zap} title={t("pausedTitle")} action={{ label: t("activate"), onClick: () => onToggle(true) }}>
          {t("pausedHint")}
        </Callout>
      )}
    </div>
  )
}
