"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { LightningIcon as Zap, PlusIcon as Plus, DotsThreeVerticalIcon as MoreVertical, CopyIcon as Copy, PencilIcon as Pencil, TrashIcon as Trash2, FileTextIcon as FileText, ChatCircleIcon as MessageCircle, ClockIcon as Clock, UsersIcon as Users, PhoneCallIcon as PhoneCall, CircleNotchIcon as Loader2, PlayIcon } from "@phosphor-icons/react";
import { IconTile, PageHeader, StatStrip, ViewTabs } from "@/components/page/parts"
import { SelectCells, SelectHead, TABLE_CARD, useRowSelection, type RowSelection } from "@/components/page/table-bits"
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

  return (
    <div className="space-y-6">
      <PageHeader
        icon={Zap}
        title={t("title")}
        description={t("subtitle")}
        actions={
          <GatedButton
            canAct={canCreate}
            gateReason={tGate("reasons.createAutomations")}
            onClick={() => router.push("/automations/new")}
          >
            <Plus />
            {t("create")}
          </GatedButton>
        }
      />

      {automations.length > 0 && (
        <StatStrip
          items={[
            { icon: Zap, tone: "green", label: t("statActive"), value: activeCount, aside: t("statOf", { total: automations.length }) },
            { icon: PlayIcon, tone: "blue", label: t("statRuns"), value: totalRuns.toLocaleString() },
            { icon: Clock, tone: "outline", label: t("statLastRun"), value: lastRun ? formatRelative(lastRun, tRelative) : "—" },
          ]}
        />
      )}

      {showTemplates && (
        <section>
          <h2 className="mb-3 text-sm font-semibold text-muted-foreground">{t("templatesTitle")}</h2>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
            {TEMPLATE_ORDER.map((slug) => {
              const t = AUTOMATION_TEMPLATES[slug]
              const Icon = TEMPLATE_ICON[slug]
              return (
                <button
                  key={slug}
                  onClick={() => startFromTemplate(slug)}
                  className="group flex flex-col items-start rounded-xl border border-border bg-card p-4 text-left transition-colors hover:border-primary/50 hover:bg-card/80"
                >
                  <div className="mb-3 flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary group-hover:bg-primary/15">
                    <Icon className="h-5 w-5" />
                  </div>
                  <div className="text-sm font-semibold text-foreground">{t.name}</div>
                  <p className="mt-1 text-xs text-muted-foreground">{t.description}</p>
                </button>
              )
            })}
          </div>
        </section>
      )}

      {automations.length === 0 ? (
        <div className="flex h-48 flex-col items-center justify-center rounded-xl border border-dashed border-border bg-card/40">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10">
            <Zap className="h-6 w-6 text-primary" />
          </div>
          <p className="mt-3 text-sm font-medium text-foreground">{t("emptyTitle")}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {t("emptyDesc")}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
        <ViewTabs
          value={view}
          onChange={setView}
          items={[
            { value: "all", label: t("viewAll"), count: automations.length },
            { value: "active", label: t("viewActive"), count: activeCount },
            { value: "paused", label: t("viewPaused"), count: automations.length - activeCount },
          ]}
        />
        <div className={TABLE_CARD}>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <SelectHead sel={sel} />
                  <TableHead className="text-muted-foreground">{t("colName")}</TableHead>
                  <TableHead className="text-muted-foreground">{t("when")}</TableHead>
                  <TableHead className="hidden text-right text-muted-foreground md:table-cell">{t("statRuns")}</TableHead>
                  <TableHead className="hidden text-muted-foreground lg:table-cell">{t("statLastRun")}</TableHead>
                  <TableHead className="text-muted-foreground">{t("colStatus")}</TableHead>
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
        </div>
        </div>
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
  onToggle: (next: boolean) => void
  onEdit: () => void
  onDuplicate: () => void
  onLogs: () => void
  onDelete: () => void
  t: ReturnType<typeof useTranslations>
}) {
  const tTriggers = useTranslations("Automations.builder.triggers")
  const tRelative = useTranslations("Automations.relative")
  const meta = triggerMeta(automation.trigger_type)
  const triggerLabel = isKnownTrigger(automation.trigger_type)
    ? tTriggers(`${automation.trigger_type}.label`)
    : automation.trigger_type
  return (
    <TableRow data-state={sel.selected.has(automation.id) ? "selected" : undefined} className="cursor-pointer" onClick={onEdit}>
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
      <TableCell className="hidden text-muted-foreground lg:table-cell">{formatRelative(automation.last_executed_at, tRelative)}</TableCell>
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
