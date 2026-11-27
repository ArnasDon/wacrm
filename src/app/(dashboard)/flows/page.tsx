"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { FlowArrowIcon as Workflow, PlusIcon as Plus, TrashIcon as Trash2, CircleNotchIcon as Loader2, ChatIcon as MessageSquare, QuestionIcon as HelpCircle, UserPlusIcon as UserPlus, FileTextIcon as FileText } from "@phosphor-icons/react";

import { useTranslations } from "next-intl";
import { useCan } from "@/hooks/use-can";
import { Button } from "@/components/ui/button";
import { GatedButton } from "@/components/ui/gated-button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Callout, Chip, KeyValues, PageHeader as EfPageHeader, Panel, SearchPill, Segmented, Toolbar, type Tone } from "@/components/ef";
import { NodeIconChip, nodeColors, type NodeType } from "@/components/flows/shared";
import { formatDistanceToNowStrict } from "date-fns";
import { ArrowRightIcon, LightningIcon, PlayIcon, ClockIcon } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";

/**
 * Flows list page.
 *
 * Open to every authenticated user. Flows is in soft-GA — the "Beta"
 * chip in the header is the only remaining signal that the surface
 * is new. The previous per-account beta gate was removed in PR #134.
 */

interface FlowRow {
  id: string;
  name: string;
  description: string | null;
  status: "draft" | "active" | "archived";
  trigger_type: "keyword" | "first_inbound_message" | "manual";
  trigger_config: { keywords?: string[] } | Record<string, unknown>;
  execution_count: number;
  last_executed_at: string | null;
  created_at: string;
  updated_at: string;
  /** Step types in canvas order, for the gallery mini-map. */
  steps?: { type: string; key: string }[];
}

const STATUS_LABELS = (t: ReturnType<typeof useTranslations>): Record<FlowRow["status"], string> => ({
  draft: t("statusDraft"),
  active: t("statusActive"),
  archived: t("statusArchived"),
});

interface TemplateSummary {
  slug: string;
  name: string;
  description: string;
  icon: "MessageSquare" | "HelpCircle" | "UserPlus";
  trigger_type: string;
  node_count: number;
}

const TEMPLATE_ICONS = {
  MessageSquare,
  HelpCircle,
  UserPlus,
} as const;

export default function FlowsPage() {
  const router = useRouter();
  const canCreate = useCan("send-messages");
  const t = useTranslations("Flows.list");
  const tGate = useTranslations("GatedButton");
  const [flows, setFlows] = useState<FlowRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [creating, setCreating] = useState(false);
  const [view, setView] = useState<"all" | FlowRow["status"]>("all");
  const [q, setQ] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const tb = useTranslations("Flows.builder");
  const visible = flows.filter(
    (f) => (view === "all" || f.status === view) && (!q.trim() || f.name.toLowerCase().includes(q.trim().toLowerCase())),
  );
  const [templates, setTemplates] = useState<TemplateSummary[]>([]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [flowsRes, tmplRes] = await Promise.all([
          fetch("/api/flows"),
          fetch("/api/flows/templates"),
        ]);
        if (!flowsRes.ok) {
          throw new Error(`Failed to load flows: ${flowsRes.status}`);
        }
        const flowsJson = (await flowsRes.json()) as { flows: FlowRow[] };
        if (!cancelled) setFlows(flowsJson.flows ?? []);
        // Templates endpoint is forward-looking — if it 404s on an
        // older deployment, gracefully fall through.
        if (tmplRes.ok) {
          const tmplJson = (await tmplRes.json()) as {
            templates: TemplateSummary[];
          };
          if (!cancelled) setTemplates(tmplJson.templates ?? []);
        }
      } catch (err) {
        if (!cancelled) {
          console.error(err);
          toast.error(t("loadError"));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleCreate() {
    if (!newName.trim()) return;
    setCreating(true);
    try {
      const res = await fetch("/api/flows", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newName.trim(),
          trigger_type: "keyword",
          trigger_config: { keywords: [] },
        }),
      });
      if (!res.ok) throw new Error(`Create failed: ${res.status}`);
      const json = (await res.json()) as { flow: FlowRow };
      setCreateOpen(false);
      setNewName("");
      router.push(`/flows/${json.flow.id}`);
    } catch (err) {
      console.error(err);
      toast.error(t("createError"));
    } finally {
      setCreating(false);
    }
  }

  async function handleUseTemplate(slug: string) {
    setCreating(true);
    try {
      const res = await fetch("/api/flows", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ template_slug: slug }),
      });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        throw new Error(json.error ?? t("cloneFailedStatus", { status: res.status }));
      }
      const json = (await res.json()) as { flow: FlowRow };
      setCreateOpen(false);
      router.push(`/flows/${json.flow.id}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : t("cloneError");
      toast.error(msg);
    } finally {
      setCreating(false);
    }
  }

  async function handleDelete(flow: FlowRow) {
    const yes = window.confirm(t("deleteConfirm", { name: flow.name }));
    if (!yes) return;
    try {
      const res = await fetch(`/api/flows/${flow.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error(`Delete failed: ${res.status}`);
      setFlows((prev) => prev.filter((f) => f.id !== flow.id));
      toast.success(t("deleteSuccess"));
    } catch (err) {
      console.error(err);
      toast.error(t("deleteError"));
    }
  }

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const selected = visible.find((f) => f.id === selectedId) ?? visible[0] ?? null;

  return (
    <div className="mx-auto max-w-[1400px] space-y-6">
      <EfPageHeader
        title={t("title")}
        chips={<Chip tone="warn">{t("beta")}</Chip>}
        context={t("description")}
        actions={
          <>
            <SearchPill value={q} onChange={setQ} placeholder={t("searchPlaceholder")} className="w-56" />
            <GatedButton canAct={canCreate} gateReason={tGate("reasons.createFlows")} onClick={() => setCreateOpen(true)}>
              <Plus />
              {t("newFlow")}
            </GatedButton>
          </>
        }
      />

      {flows.length === 0 ? (
        <EmptyState onCreate={() => setCreateOpen(true)} canCreate={canCreate} t={t} />
      ) : (
        <>
          <Toolbar>
            <Segmented
              value={view}
              onChange={setView}
              label={t("title")}
              items={[
                { value: "all", label: t("viewAll"), count: flows.length },
                ...(["active", "draft", "archived"] as const).map((st) => ({
                  value: st,
                  label: STATUS_LABELS(t)[st],
                  count: flows.filter((f) => f.status === st).length,
                })),
              ]}
            />
          </Toolbar>

          <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
            {/* Gallery: each flow as a board with a mini-map of its steps */}
            <div className="grid gap-4 sm:grid-cols-2">
              {visible.map((flow) => {
                const on = flow.id === selected?.id;
                return (
                  <button
                    key={flow.id}
                    type="button"
                    onClick={() => setSelectedId(flow.id)}
                    onDoubleClick={() => router.push(`/flows/${flow.id}`)}
                    className={cn(
                      "overflow-hidden rounded-lg bg-card text-left ring-1 transition-shadow",
                      on ? "ring-2 ring-foreground" : "ring-line hover:shadow-md",
                    )}
                  >
                    <MiniMap steps={flow.steps ?? []} />
                    <div className="flex items-start justify-between gap-3 p-4">
                      <div className="min-w-0">
                        <p className="truncate text-base font-medium">{flow.name}</p>
                        <p className="mt-0.5 truncate text-sm text-muted-foreground">
                          {describeTrigger(flow, t)} · {formatDistanceToNowStrict(new Date(flow.updated_at), { addSuffix: true })}
                        </p>
                      </div>
                      <Chip tone={FLOW_TONE[flow.status]} dot>{STATUS_LABELS(t)[flow.status]}</Chip>
                    </div>
                  </button>
                );
              })}
              {visible.length === 0 && <p className="py-12 text-center text-sm text-muted-foreground sm:col-span-2">{t("viewEmpty")}</p>}
            </div>

            {/* Inspector */}
            {selected && (
              <div className="space-y-6 xl:sticky xl:top-0">
                <Panel
                  icon={Workflow}
                  title={selected.name}
                  action={<Chip tone={FLOW_TONE[selected.status]} dot>{STATUS_LABELS(t)[selected.status]}</Chip>}
                >
                  {selected.description && <p className="mb-4 text-sm text-muted-foreground">{selected.description}</p>}
                  <KeyValues
                    items={[
                      { icon: LightningIcon, label: t("colTrigger"), value: describeTrigger(selected, t) },
                      { icon: PlayIcon, label: t("colRuns"), value: selected.execution_count.toLocaleString() },
                      { icon: ClockIcon, label: t("colUpdated"), value: formatDistanceToNowStrict(new Date(selected.updated_at), { addSuffix: true }) },
                    ]}
                  />
                  <div className="mt-5 border-t border-line pt-4">
                    <p className="mb-3 text-sm font-medium">{t("stepsTitle", { count: selected.steps?.length ?? 0 })}</p>
                    <ol className="relative space-y-2">
                      {(selected.steps ?? []).slice(0, 8).map((st, i, arr) => (
                        <li key={st.key} className="relative flex items-center gap-3">
                          {i < arr.length - 1 && <span aria-hidden className="absolute top-8 left-4 h-2 w-px bg-line" />}
                          <NodeIconChip type={st.type as NodeType} size={32} iconSize={16} className="rounded-md" />
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium">{tb(`nodes.${st.type}.label`)}</p>
                            <p className="truncate font-mono text-xs text-muted-foreground">{st.key}</p>
                          </div>
                        </li>
                      ))}
                    </ol>
                    {(selected.steps?.length ?? 0) > 8 && (
                      <p className="mt-2 text-xs text-muted-foreground">{t("moreSteps", { count: (selected.steps?.length ?? 0) - 8 })}</p>
                    )}
                  </div>
                  <div className="mt-5 flex gap-2">
                    <Button className="flex-1" onClick={() => router.push(`/flows/${selected.id}`)}>
                      {t("openEditor")}
                      <ArrowRightIcon />
                    </Button>
                    <Button variant="outline" size="icon" onClick={() => handleDelete(selected)} aria-label={t("delete")} className="text-destructive">
                      <Trash2 />
                    </Button>
                  </div>
                </Panel>
                {selected.status === "draft" && (
                  <Callout tone="blue" icon={Workflow} title={t("draftTitle")} action={{ label: t("openEditor"), href: `/flows/${selected.id}` }}>
                    {t("draftHint")}
                  </Callout>
                )}
              </div>
            )}
          </div>
        </>
      )}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        {/* `sm:max-w-4xl` not `max-w-4xl` — shadcn's DialogContent has
            `sm:max-w-sm` baked into its default classes. Without the
            sm: prefix our override applies at base only and the
            sm-scoped 384px wins at every real desktop breakpoint. */}
        <DialogContent className="sm:max-w-4xl bg-popover text-popover-foreground">
          <DialogHeader>
            <DialogTitle>{t("createTitle")}</DialogTitle>
            <DialogDescription className="text-muted-foreground">
              {t("createDesc")}
            </DialogDescription>
          </DialogHeader>

          {templates.length > 0 && (
            <div className="space-y-3">
              <p className="text-xs uppercase tracking-wide text-muted-foreground">
                {t("startTemplate")}
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {templates.map((template) => {
                  const Icon = TEMPLATE_ICONS[template.icon] ?? FileText;
                  return (
                    <button
                      key={template.slug}
                      type="button"
                      onClick={() => handleUseTemplate(template.slug)}
                      disabled={creating}
                      className="flex flex-col gap-2.5 rounded-lg border border-border bg-background p-4 text-left transition-colors hover:border-primary/40 hover:bg-muted disabled:opacity-50"
                    >
                      <Icon className="h-5 w-5 text-primary" />
                      <span className="text-sm font-semibold text-popover-foreground">
                        {template.name}
                      </span>
                      <span className="text-xs leading-relaxed text-muted-foreground">
                        {template.description}
                      </span>
                      <span className="mt-auto border-t border-border pt-2 text-[11px] text-muted-foreground">
                        {t("nodeCount", { count: template.node_count })}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="space-y-2 border-t border-border pt-4">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">
              {t("startBlank")}
            </p>
            <Input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder={t("placeholderName")}
              className="bg-muted"
              onKeyDown={(e) => {
                if (e.key === "Enter") handleCreate();
              }}
            />
          </div>

          <DialogFooter>
            <Button
              variant="ghost"
              onClick={() => setCreateOpen(false)}
              disabled={creating}
            >
              {t("cancel")}
            </Button>
            <Button onClick={handleCreate} disabled={!newName.trim() || creating}>
              {creating && <Loader2 className="h-4 w-4 animate-spin" />}
              {t("createBlank")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

const FLOW_TONE: Record<FlowRow["status"], Tone> = { active: "good", draft: "neutral", archived: "neutral" };

/** Board thumbnail: the flow's steps as coloured blocks on a dotted canvas. */
function MiniMap({ steps }: { steps: { type: string; key: string }[] }) {
  const shown = steps.slice(0, 7);
  return (
    <div className="flex h-36 items-center gap-1.5 overflow-hidden border-b border-line bg-inset bg-[radial-gradient(var(--line)_1px,transparent_1px)] px-5 [background-size:12px_12px]">
      {shown.length === 0 ? (
        <span className="text-xs text-muted-foreground">—</span>
      ) : (
        shown.map((st, i) => (
          <span key={st.key} className="flex items-center gap-1.5">
            <span
              className="flex h-10 w-12 items-center justify-center rounded-md shadow-sm ring-1 ring-line"
              style={{ background: nodeColors(st.type as NodeType).soft }}
            >
              <NodeIconChip type={st.type as NodeType} size={22} iconSize={12} className="rounded" />
            </span>
            {i < shown.length - 1 && <span className="h-px w-2 bg-muted-foreground/40" />}
          </span>
        ))
      )}
    </div>
  );
}

function EmptyState({
  onCreate,
  canCreate,
  t,
}: {
  onCreate: () => void;
  canCreate: boolean;
  t: ReturnType<typeof useTranslations>;
}) {
  const tGate = useTranslations("GatedButton");
  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border bg-card/50 px-6 py-16 text-center">
      <div className="flex h-14 w-14 items-center justify-center rounded-full bg-muted">
        <Workflow className="h-6 w-6 text-muted-foreground" />
      </div>
      <h2 className="mt-4 text-base font-medium text-foreground">
        {t("emptyTitle")}
      </h2>
      <p className="mt-1 max-w-md text-sm text-muted-foreground">
        {t("emptyDesc")}
      </p>
      <GatedButton
        canAct={canCreate}
        gateReason={tGate("reasons.createFlows")}
        onClick={onCreate}
        className="mt-5"
      >
        <Plus className="h-4 w-4" />
        {t("createFirst")}
      </GatedButton>
    </div>
  );
}

function describeTrigger(flow: FlowRow, t: ReturnType<typeof useTranslations>): string {
  if (flow.trigger_type === "keyword") {
    const keywords = Array.isArray(flow.trigger_config.keywords)
      ? (flow.trigger_config.keywords as string[])
      : [];
    if (keywords.length === 0) return t("triggerKeywordNone");
    return t("triggerKeyword", { keywords: keywords.join(", ") });
  }
  if (flow.trigger_type === "first_inbound_message") {
    return t("triggerFirstInbound");
  }
  return t("triggerManual");
}
