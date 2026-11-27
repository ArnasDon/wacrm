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
import { Callout, Chip, PageHeader as EfPageHeader, SearchPill, Segmented, Toolbar, type Tone } from "@/components/ef";
import { formatDistanceToNowStrict } from "date-fns";
import { ArrowUpRightIcon, LightningIcon, DotsThreeIcon } from "@phosphor-icons/react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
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
                    <MiniMap steps={flow.steps ?? []} title={`${flow.name} · ${describeTrigger(flow, t)}`} phaseLabel={(ph) => t(`phase.${ph}`)} />
                    <div className="flex items-start justify-between gap-3 p-4">
                      <div className="min-w-0">
                        <p className="truncate text-lg font-medium tracking-tight">{flow.name}</p>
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
                <section className="overflow-hidden rounded-lg bg-card ring-1 ring-line">
                  <header className="flex items-start gap-3 border-b border-line px-5 py-4">
                    <div className="min-w-0 flex-1">
                      <Chip tone={FLOW_TONE[selected.status]} dot>{STATUS_LABELS(t)[selected.status]}</Chip>
                      <h2 className="mt-2 truncate text-xl font-normal tracking-tight">{selected.name}</h2>
                      {selected.description && <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{selected.description}</p>}
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <Button size="sm" onClick={() => router.push(`/flows/${selected.id}`)}>
                        {t("openEditor")}
                        <ArrowUpRightIcon />
                      </Button>
                      <DropdownMenu>
                        <DropdownMenuTrigger render={<Button variant="outline" size="icon-sm" aria-label={t("moreActions")} />}>
                          <DotsThreeIcon />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem variant="destructive" onClick={() => handleDelete(selected)}>
                            <Trash2 />
                            {t("delete")}
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </header>

                  <div className="grid grid-cols-3 divide-x divide-line border-b border-line">
                    {[
                      { k: t("colRuns"), v: selected.execution_count.toLocaleString() },
                      { k: t("stepsLabel"), v: String(selected.steps?.length ?? 0) },
                      { k: t("colUpdated"), v: formatDistanceToNowStrict(new Date(selected.updated_at)) },
                    ].map((x) => (
                      <div key={x.k} className="px-4 py-3.5">
                        <p className="text-xs text-muted-foreground">{x.k}</p>
                        <p className="mt-0.5 text-lg tabular-nums">{x.v}</p>
                      </div>
                    ))}
                  </div>

                  <div className="space-y-5 p-5">
                    <div className="flex items-start gap-3 rounded-md bg-inset p-3 ring-1 ring-line">
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-accent-blue text-white">
                        <LightningIcon className="size-4" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-xs text-muted-foreground">{t("colTrigger")}</p>
                        <p className="text-sm font-medium">{describeTrigger(selected, t)}</p>
                      </div>
                    </div>

                    {/* Steps by phase: label left, pastel stickies right (same language as the boards). */}
                    <div className="divide-y divide-line rounded-md ring-1 ring-line">
                      {(["start", "talk", "ask", "decide", "finish"] as Phase[]).map((ph) => {
                        const items = (selected.steps ?? []).filter((st) => PHASE_OF[st.type] === ph);
                        if (!items.length) return null;
                        return (
                          <div key={ph} className="flex items-start gap-3 px-3 py-2.5">
                            <p className="w-20 shrink-0 pt-1 text-xs text-muted-foreground">{t(`phase.${ph}`)}</p>
                            <div className="flex min-w-0 flex-wrap gap-1.5">
                              {items.map((st) => (
                                <span
                                  key={st.key}
                                  className={cn(
                                    "rounded-[4px] px-2 py-1 text-xs font-medium text-foreground/80",
                                    ph === "finish" ? "rounded-md bg-violet-300/90" : STICKY[ph],
                                  )}
                                >
                                  {prettyKey(st.key)}
                                </span>
                              ))}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </section>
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

type Phase = "start" | "talk" | "ask" | "decide" | "finish";
const PHASE_OF: Record<string, Phase> = {
  start: "start",
  send_message: "talk",
  send_buttons: "talk",
  send_list: "talk",
  send_media: "talk",
  collect_input: "ask",
  condition: "decide",
  set_tag: "decide",
  handoff: "finish",
  end: "finish",
};
// Saturated pastel sticky fills, one per phase (Whiteboards ref).
const STICKY: Record<Phase, string> = {
  start: "bg-emerald-300/90",
  talk: "bg-sky-300/90",
  ask: "bg-amber-200",
  decide: "bg-orange-300/90",
  finish: "bg-rose-300/90",
};

/** "ask_email" -> "Ask email". */
function prettyKey(key: string): string {
  const t = key.replace(/[_-]+/g, " ").trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : key;
}

/**
 * Board thumbnail modelled on the Whiteboards ref: a title, labelled group
 * boxes per phase holding pastel stickies with the step's words, and the
 * finish step as a milestone pill with an arrow in. Colour is the fill.
 */
function MiniMap({ steps, title, phaseLabel }: { steps: { type: string; key: string }[]; title: string; phaseLabel: (p: Phase) => string }) {
  const groups = (["start", "talk", "ask", "decide"] as Phase[])
    .map((ph) => ({ ph, items: steps.filter((st) => PHASE_OF[st.type] === ph).slice(0, 4) }))
    .filter((g) => g.items.length);
  const finish = steps.find((st) => PHASE_OF[st.type] === "finish");
  return (
    <div className="h-60 overflow-hidden border-b border-line bg-inset bg-[radial-gradient(var(--line)_1.2px,transparent_1.2px)] px-5 pt-4 [background-size:12px_12px]">
      <p className="truncate text-xs font-medium text-foreground/80">{title}</p>
      {steps.length === 0 ? (
        <p className="mt-16 text-center text-xs text-muted-foreground">—</p>
      ) : (
        <div className="mt-3 flex items-start gap-2.5">
          {groups.slice(0, 3).map((g) => (
            <div key={g.ph} className="min-w-0 flex-1">
              <p className="mb-1 text-[9px] text-muted-foreground">{phaseLabel(g.ph)}</p>
              <div className="grid grid-cols-2 gap-1 rounded-md bg-card/80 p-1.5 ring-1 ring-line">
                {g.items.map((st) => (
                  <span key={st.key} className={cn("h-11 rounded-[3px] p-1 text-[8.5px] leading-tight text-foreground/80", STICKY[g.ph])}>
                    {prettyKey(st.key)}
                  </span>
                ))}
              </div>
            </div>
          ))}
          {finish && (
            <div className="flex shrink-0 items-center gap-1 self-center pt-3">
              <span className="h-px w-3 bg-muted-foreground/50" />
              <span className="rounded-lg bg-violet-300/90 px-2.5 py-2 text-[9px] font-medium text-foreground/80">{prettyKey(finish.key)}</span>
            </div>
          )}
        </div>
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
