"use client";

import { useRememberedState } from "@/hooks/use-remembered-state";
import { RequireWorkspacePermission } from '@/components/auth/require-workspace-permission';
import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { createClient } from "@/lib/supabase/client";
import type { Pipeline, PipelineStage, Deal, Profile } from "@/types";
import { PipelineBoard } from "@/components/pipelines/pipeline-board";
import { PipelineSettings } from "@/components/pipelines/pipeline-settings";
import { DealForm } from "@/components/pipelines/deal-form";
import { PipelineAnalytics } from "@/components/pipelines/pipeline-analytics";
import { isFinalStage, isOpenDeal } from "@/components/pipelines/stages";
import { moveInSummary, type DealGroup } from "@/components/pipelines/summary";
import { WonPrompt } from "@/components/pipelines/won-prompt";
import { LoadError } from "@/components/dashboard/load-error";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { GitBranch, Plus, ChevronDown, Settings } from "lucide-react";
import { toast } from "sonner";
import { useCan } from "@/hooks/use-can";
import { useWorkspacePermissions } from '@/hooks/use-workspace-permissions';
import { useAuth } from "@/hooks/use-auth";
import { GatedButton } from "@/components/ui/gated-button";
import { useTranslations } from "next-intl";
import { useMediaQuery } from "@/hooks/use-media-query";
import { MobileDeals } from "./mobile-deals";

// Pipeline creation is admin-class (settings-tier write under
// the new RLS); deal creation is operational and only requires
// agent+. The two CTAs gate on different `useCan` capabilities,
// not on different copy.

// Spec-defined seed — name (in `defaultStages`) and color per the product spec.
const SPEC_DEFAULT_STAGES = [
  { name: "lead", color: "#3b82f6", position: 0 }, // blue
  { name: "qualified", color: "#eab308", position: 1 }, // yellow
  { name: "proposal", color: "#f97316", position: 2 }, // orange
  { name: "negotiation", color: "#8b5cf6", position: 3 }, // purple
  { name: "won", color: "#22c55e", position: 4 }, // green
] as const;

/** Cards per column on opening, and each time more are asked for. */
const PAGE = 50;
/** The API never hands out more rows at once. */
const MAX_ROWS = 1000;
const DEAL_SELECT = "*, contact:contacts(*), assignee:profiles!deals_assigned_to_fkey(*)";

const newestFirst = (a: Deal, b: Deal) =>
  Date.parse(b.created_at) - Date.parse(a.created_at) || (a.id < b.id ? 1 : -1);

export default function PipelinesPage() {
  return (
    <RequireWorkspacePermission permission="pipeline.read">
      <PipelinesContent />
    </RequireWorkspacePermission>
  );
}

function PipelinesContent() {
  const t = useTranslations("Pipelines.page");
  const supabase = createClient();
  const { can } = useWorkspacePermissions();
  const canCreateDeals = can("pipeline.write");
  const isMobile = useMediaQuery("(max-width: 63.99rem)");
  const canEditSettings = useCan("edit-settings") && canCreateDeals;
  const { accountId, profile } = useAuth();

  const [pipelines, setPipelines, known] = useRememberedState<Pipeline[]>("pipelines.list", []);
  const [selectedPipelineId, setSelectedPipelineId] = useRememberedState<string>("pipelines.selected", "");
  const [stages, setStages] = useRememberedState<PipelineStage[]>("pipelines.stages", []);
  const [deals, setDeals] = useRememberedState<Deal[]>("pipelines.deals", []);
  // The figures are of every deal; the cards, only of the ones on screen.
  const [summary, setSummary] = useRememberedState<DealGroup[]>("pipelines.summary", []);
  const [loadingStage, setLoadingStage] = useState<string | null>(null);
  const [loading, setLoading] = useState(!known);
  // A failed read is told apart from an empty one: first the list, then the
  // board of one pipeline. `attempt` goes up to try both again.
  const [failed, setFailed] = useState(false);
  const [board, setBoard] = useState<{ pipelineId: string; ok: boolean } | null>(null);
  const [attempt, setAttempt] = useState(0);

  // Vendor filter for the board — 'all', 'mine' (assigned_to === my own
  // profile id), or a specific teammate's profile id. Team roster is
  // loaded once; unrelated to which pipeline is selected.
  const [teamProfiles, setTeamProfiles] = useRememberedState<Profile[]>("pipelines.team", []);
  const [assigneeFilter, setAssigneeFilter] = useRememberedState<string>("pipelines.assignee", "all");

  // Dialog / sheet state
  const [newPipelineOpen, setNewPipelineOpen] = useState(false);
  const [newPipelineName, setNewPipelineName] = useState("");
  const [creating, setCreating] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Deal form state is lifted here so both the top-bar "Add Deal" and
  // the per-column "+" trigger the same Sheet.
  const [dealFormOpen, setDealFormOpen] = useState(false);
  const [editingDeal, setEditingDeal] = useState<Deal | null>(null);
  const [defaultStageId, setDefaultStageId] = useState<string>("");

  // Guard against double-seeding (React StrictMode double-effect in dev).
  const seedAttempted = useRef(false);

  const loadPipelines = useCallback(async () => {
    const { data, error } = await supabase
      .from("pipelines")
      .select("*")
      .order("created_at");
    if (error) {
      console.error("Failed to load pipelines:", error.message);
      return null;
    }
    return data ?? [];
  }, [supabase]);

  const loadStages = useCallback(
    async (pipelineId: string) => {
      const { data, error } = await supabase
        .from("pipeline_stages")
        .select("*")
        .eq("pipeline_id", pipelineId)
        .order("position");
      return error ? null : (data as PipelineStage[]);
    },
    [supabase],
  );

  const assignee = assigneeFilter === "all" ? null : assigneeFilter === "mine" ? profile?.id ?? null : assigneeFilter;

  const loadSummary = useCallback(
    async (pipelineId: string) => {
      const { data, error } = await supabase.rpc("pipeline_summary", { p_pipeline_id: pipelineId });
      return error ? null : (data as DealGroup[]);
    },
    [supabase],
  );

  const loadDeals = useCallback(
    async (pipelineId: string, perStage = PAGE) => {
      const { data, error } = await supabase
        .rpc("pipeline_board", { p_pipeline_id: pipelineId, p_assigned_to: assignee, p_per_stage: perStage })
        .select(DEAL_SELECT);
      return error ? null : (data as unknown as Deal[]).sort(newestFirst);
    },
    [supabase, assignee],
  );

  const seedDefaultPipeline = useCallback(async (): Promise<Pipeline | null> => {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const user = session?.user;
    if (!user) return null;
    // pipelines.account_id is NOT NULL post-017 with no DB default.
    if (!accountId) return null;

    const { data: pipeline, error } = await supabase
      .from("pipelines")
      .insert({ user_id: user.id, account_id: accountId, name: t("defaultPipelineName") })
      .select()
      .single();

    if (error || !pipeline) {
      console.error("Failed to seed pipeline:", error?.message);
      return null;
    }

    const stagesPayload = SPEC_DEFAULT_STAGES.map((s) => ({
      pipeline_id: pipeline.id,
      name: t(`defaultStages.${s.name}`),
      color: s.color,
      position: s.position,
    }));
    await supabase.from("pipeline_stages").insert(stagesPayload);

    return pipeline as Pipeline;
  }, [supabase, accountId, t]);

  // Initial load + seed-if-empty
  useEffect(() => {
    let cancelled = false;
    (async () => {
      let list = await loadPipelines();

      // A failed read is not an empty account: seed nothing, keep the board.
      if (list?.length === 0 && !seedAttempted.current) {
        seedAttempted.current = true;
        const seeded = await seedDefaultPipeline();
        if (seeded) list = await loadPipelines();
      }

      if (cancelled) return;
      setFailed(!list);
      if (!list) {
        setLoading(false);
        return;
      }
      setPipelines(list);
      if (list.length > 0) {
        setSelectedPipelineId((prev) =>
          prev && list.some((p) => p.id === prev) ? prev : list[0].id,
        );
      } else {
        setSelectedPipelineId("");
      }
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [loadPipelines, seedDefaultPipeline, setPipelines, setSelectedPipelineId, attempt]);

  // Which pipeline the figures on screen are of.
  const summaryOf = useRef(selectedPipelineId);
  // A card dropped in a column may be older than the ones not loaded yet: it
  // does not say how far down that column has been read.
  const moved = useRef(new Set<string>());

  // Load stages + deals whenever selected pipeline changes.
  // Clearing on no-selection is a legitimate sync with URL/prop
  // state; the load completion uses async setters inside promise
  // callbacks (not synchronous in the effect body).
  useEffect(() => {
    if (!selectedPipelineId) {
      setStages([]);
      setDeals([]);
      setSummary([]);
      return;
    }
    let cancelled = false;
    (async () => {
      const [s, d, g] = await Promise.all([
        loadStages(selectedPipelineId),
        loadDeals(selectedPipelineId),
        loadSummary(selectedPipelineId),
      ]);
      if (cancelled) return;
      // On failure keep what belongs to this pipeline, never another's.
      // Without its figures a board would show zeros: that counts as failed.
      const figures = g ?? (summaryOf.current === selectedPipelineId ? "kept" : null);
      setStages((prev) => (figures && s) || prev.filter((x) => x.pipeline_id === selectedPipelineId && figures));
      if (d) moved.current.clear();
      setDeals((prev) => d ?? prev.filter((x) => x.pipeline_id === selectedPipelineId));
      if (g) {
        setSummary(g);
        summaryOf.current = selectedPipelineId;
      }
      setBoard({ pipelineId: selectedPipelineId, ok: Boolean(s && d && g) });
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedPipelineId, loadStages, loadDeals, loadSummary, setDeals, setStages, setSummary, attempt]);

  // Team roster for the vendor filter — loaded once, independent of
  // the selected pipeline. Same bare `profiles` query deal-form.tsx
  // already uses to populate its "assigned to" picker.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data } = await supabase.from("profiles").select("*").order("full_name");
      if (!cancelled) setTeamProfiles((data ?? []) as Profile[]);
    })();
    return () => {
      cancelled = true;
    };
  }, [supabase, setTeamProfiles]);

  const groups = useMemo(
    () => (assignee ? summary.filter((group) => group.assigned_to === assignee) : summary),
    [summary, assignee],
  );
  // Right away, while the server brings more of this person's.
  const cards = useMemo(
    () => (assignee ? deals.filter((deal) => deal.assigned_to === assignee) : deals),
    [deals, assignee],
  );
  const names = useMemo(
    () => new Map(teamProfiles.map((p) => [p.id, p.full_name])),
    [teamProfiles],
  );

  const refreshPipelines = useCallback(async () => {
    const list = await loadPipelines();
    if (!list) return;
    setPipelines(list);
    if (list.length === 0) setSelectedPipelineId("");
    else if (!list.some((p) => p.id === selectedPipelineId))
      setSelectedPipelineId(list[0].id);
  }, [loadPipelines, selectedPipelineId, setPipelines, setSelectedPipelineId]);

  const refreshStages = useCallback(async () => {
    if (!selectedPipelineId) return;
    const next = await loadStages(selectedPipelineId);
    if (next) setStages(next);
  }, [loadStages, selectedPipelineId, setStages]);

  const refreshSummary = useCallback(async () => {
    if (!selectedPipelineId) return;
    const next = await loadSummary(selectedPipelineId);
    if (next) setSummary(next);
  }, [loadSummary, selectedPipelineId, setSummary]);

  const refreshDeals = useCallback(async () => {
    if (!selectedPipelineId) return;
    // As many as were open, so that saving a deal does not close the rest.
    const open = stages.map((stage) => deals.filter((deal) => deal.stage_id === stage.id).length);
    const perStage = Math.min(Math.max(PAGE, ...open), Math.floor(MAX_ROWS / Math.max(stages.length, 1)));
    const [next] = await Promise.all([loadDeals(selectedPipelineId, perStage), refreshSummary()]);
    if (!next) return;
    moved.current.clear();
    setDeals(next);
  }, [loadDeals, refreshSummary, selectedPipelineId, setDeals, stages, deals]);

  /** The next cards of a column, or of all of them. */
  const loadMore = useCallback(
    async (stageId: string | null) => {
      setLoadingStage(stageId ?? "all");
      const results = await Promise.all(
        stages.filter((stage) => !stageId || stage.id === stageId).map(({ id }) => {
          const last = deals.filter((deal) => deal.stage_id === id && !moved.current.has(deal.id)).at(-1);
          let query = supabase.from("deals").select(DEAL_SELECT).eq("stage_id", id);
          if (assignee) query = query.eq("assigned_to", assignee);
          if (last) query = query.or(`created_at.lt.${last.created_at},and(created_at.eq.${last.created_at},id.lt.${last.id})`);
          return query.order("created_at", { ascending: false }).order("id", { ascending: false }).limit(PAGE);
        }),
      );
      setLoadingStage(null);
      if (results.some(({ error }) => error)) toast.error(t("boardFailed"));
      const rows = results.flatMap(({ data }) => (data ?? []) as unknown as Deal[]);
      setDeals((prev) => {
        const known = new Set(prev.map((deal) => deal.id));
        return [...prev, ...rows.filter((deal) => !known.has(deal.id))].sort(newestFirst);
      });
    },
    [supabase, stages, deals, assignee, setDeals, t],
  );
  /** A deal just moved to the last stage, still open. */
  const [undecided, setUndecided] = useState<Deal | null>(null);

  const handleDealMoved = useCallback(
    async (dealId: string, newStageId: string) => {
      const deal = deals.find((d) => d.id === dealId);
      moved.current.add(dealId);
      // Optimistic update — board already animated; just persist.
      if (deal) setSummary((prev) => moveInSummary(prev, deal, newStageId));
      setDeals((prev) =>
        prev.map((d) => (d.id === dealId ? { ...d, stage_id: newStageId } : d)),
      );
      // Read the row back: a write blocked by RLS is not an error, it just
      // matches nothing.
      const { data, error } = await supabase
        .from("deals")
        .update({ stage_id: newStageId })
        .eq("id", dealId)
        .select("id")
        .maybeSingle();
      if (error || !data) {
        toast.error(t("toastFailedMoveDeal"));
        refreshDeals();
        return;
      }
      void refreshSummary();
      if (deal && isOpenDeal(deal) && isFinalStage(newStageId, stages)) setUndecided(deal);
    },
    [supabase, refreshDeals, refreshSummary, t, setDeals, setSummary, deals, stages],
  );

  const handleAddDeal = useCallback(
    (stageId?: string) => {
      setEditingDeal(null);
      setDefaultStageId(stageId ?? stages[0]?.id ?? "");
      setDealFormOpen(true);
    },
    [stages],
  );

  const handleEditDeal = useCallback((deal: Deal) => {
    setEditingDeal(deal);
    setDefaultStageId(deal.stage_id);
    setDealFormOpen(true);
  }, []);

  async function handleCreatePipeline() {
    const name = newPipelineName.trim();
    if (!name) return;
    setCreating(true);

    const {
      data: { session },
    } = await supabase.auth.getSession();
    const user = session?.user;
    if (!user) {
      setCreating(false);
      return;
    }
    // pipelines.account_id is NOT NULL post-017 with no DB default.
    if (!accountId) {
      toast.error(t("toastNotLinkedToAccount"));
      setCreating(false);
      return;
    }

    const { data: pipeline, error } = await supabase
      .from("pipelines")
      .insert({ user_id: user.id, account_id: accountId, name })
      .select()
      .single();

    if (error || !pipeline) {
      toast.error(t("toastFailedCreatePipeline"));
      setCreating(false);
      return;
    }

    const stagesPayload = SPEC_DEFAULT_STAGES.map((s) => ({
      pipeline_id: pipeline.id,
      name: t(`defaultStages.${s.name}`),
      color: s.color,
      position: s.position,
    }));
    await supabase.from("pipeline_stages").insert(stagesPayload);

    setNewPipelineName("");
    setNewPipelineOpen(false);
    setSelectedPipelineId(pipeline.id);
    await refreshPipelines();
    setCreating(false);
    toast.success(t("toastPipelineCreated"));
  }

  const selectedPipeline = pipelines.find((p) => p.id === selectedPipelineId);
  const boardAnswer = board?.pipelineId === selectedPipelineId ? board : null;
  // What is already known of this pipeline stays on screen while it refreshes.
  const boardKnown = stages.some((stage) => stage.pipeline_id === selectedPipelineId);
  const boardFailed = boardAnswer?.ok === false;

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div className="h-8 w-48 animate-pulse rounded bg-muted" />
          <div className="h-9 w-28 animate-pulse rounded-lg bg-muted" />
        </div>
        <BoardSkeleton />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          {/* Pipeline selector dropdown */}
          <DropdownMenu>
            <DropdownMenuTrigger
              className="inline-flex min-w-0 items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground hover:bg-muted transition-colors data-[popup-open]:bg-muted pointer-coarse:min-h-11"
            >
              <GitBranch className="h-4 w-4 shrink-0 text-primary" />
              <span className="truncate font-semibold">
                {selectedPipeline?.name ?? t("selectPipeline")}
              </span>
              <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              className="w-64 border-border bg-popover text-popover-foreground"
            >
              {pipelines.length === 0 && (
                <DropdownMenuItem disabled className="text-muted-foreground">
                  {t("noPipelinesYet")}
                </DropdownMenuItem>
              )}
              {pipelines.map((p) => (
                <DropdownMenuItem
                  key={p.id}
                  onClick={() => setSelectedPipelineId(p.id)}
                  className={
                    p.id === selectedPipelineId
                      ? "text-primary"
                      : "text-popover-foreground"
                  }
                >
                  <GitBranch className="mr-2 h-3.5 w-3.5" />
                  {p.name}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator className="bg-border" />
              {selectedPipeline && (
                <DropdownMenuItem
                  onClick={() => setSettingsOpen(true)}
                  className="text-popover-foreground"
                >
                  <Settings className="mr-2 h-3.5 w-3.5" />
                  {t("managePipelines")}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <GatedButton
            variant="outline"
            canAct={canEditSettings}
            gateReason="create pipelines"
            onClick={() => setNewPipelineOpen(true)}
            className="border-border bg-card text-foreground hover:bg-muted"
          >
            <Plus className="mr-1 h-4 w-4" />
            {t("addPipeline")}
          </GatedButton>
          <GatedButton
            canAct={canCreateDeals}
            gateReason="create deals"
            disabled={!selectedPipelineId || stages.length === 0}
            onClick={() => handleAddDeal()}
            className="bg-primary text-primary-foreground hover:bg-primary/90"
          >
            <Plus className="mr-1 h-4 w-4" />
            {t("addDeal")}
          </GatedButton>
        </div>
      </div>

      {pipelines.length > 0 && teamProfiles.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <label htmlFor="pipeline-vendor" className="text-xs font-medium text-muted-foreground">{t("filterByVendor")}</label>
          <select
            id="pipeline-vendor"
            value={assigneeFilter}
            onChange={(e) => setAssigneeFilter(e.target.value)}
            className="h-8 min-w-0 max-w-full rounded-lg border border-input bg-muted px-2.5 text-xs text-foreground outline-none focus:border-ring focus:ring-3 focus:ring-ring/50 pointer-coarse:min-h-11"
          >
            <option value="all">{t("allVendors")}</option>
            {profile && <option value="mine">{t("onlyMine")}</option>}
            {teamProfiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.full_name}
              </option>
            ))}
          </select>
        </div>
      )}

      {(failed || boardFailed) && (
        <LoadError
          message={t(failed ? "loadFailed" : "boardFailed")}
          retry={t("retry")}
          onRetry={() => setAttempt((n) => n + 1)}
        />
      )}

      {/* Board */}
      {pipelines.length === 0 && failed ? null : pipelines.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border py-20">
          <GitBranch className="h-12 w-12 text-muted-foreground" />
          <h3 className="mt-4 text-lg font-medium text-foreground">
            {t("noPipelinesYet")}
          </h3>
          <p className="mt-2 text-sm text-muted-foreground">
            {t("createToStartTracking")}
          </p>
          <GatedButton
            canAct={canEditSettings}
            gateReason="create pipelines"
            onClick={() => setNewPipelineOpen(true)}
            className="mt-4 bg-primary text-primary-foreground hover:bg-primary/90"
          >
            <Plus className="mr-1 h-4 w-4" />
            {t("createPipeline")}
          </GatedButton>
        </div>
      ) : !boardKnown && boardFailed ? null : !boardKnown && !boardAnswer ? (
        <BoardSkeleton />
      ) : isMobile ? (
        <MobileDeals
          stages={stages}
          deals={cards}
          groups={groups}
          teamGroups={summary}
          names={names}
          onLoadMore={loadMore}
          loadingMore={loadingStage !== null}
          canMove={canCreateDeals}
          canOpenChat={can("conversations.read")}
          onMove={handleDealMoved}
          onEdit={handleEditDeal}
        />
      ) : (
        <>
          <PipelineAnalytics stages={stages} groups={groups} teamGroups={summary} names={names} />
          <PipelineBoard
            stages={stages}
            deals={cards}
            groups={groups}
            onLoadMore={loadMore}
            loadingStage={loadingStage}
            onDealMoved={handleDealMoved}
            onAddDeal={handleAddDeal}
            onEditDeal={handleEditDeal}
          />
        </>
      )}

      {/* New Pipeline Dialog */}
      <Dialog open={newPipelineOpen} onOpenChange={setNewPipelineOpen}>
        <DialogContent className="sm:max-w-sm bg-popover border-border">
          <DialogHeader>
            <DialogTitle className="text-popover-foreground">{t("newPipeline")}</DialogTitle>
          </DialogHeader>
          <Field
            label={t("pipelineName")}
            labelClassName="text-muted-foreground"
            hint={t("defaultStagesDesc")}
            className="py-2"
          >
            {(control) => (
              <Input
                {...control}
                value={newPipelineName}
                onChange={(e) => setNewPipelineName(e.target.value)}
                placeholder={t("pipelineNamePlaceholder")}
                className="bg-muted text-foreground"
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleCreatePipeline();
                }}
              />
            )}
          </Field>
          <DialogFooter className="bg-popover/50 border-border">
            <Button
              variant="outline"
              onClick={() => setNewPipelineOpen(false)}
              className="border-border text-muted-foreground hover:bg-muted"
            >
              {t("cancel")}
            </Button>
            <Button
              onClick={handleCreatePipeline}
              disabled={creating || !newPipelineName.trim()}
              className="bg-primary text-primary-foreground hover:bg-primary/90"
            >
              {creating ? t("creating") : t("createPipelineBtn")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Pipeline Settings */}
      {selectedPipeline && (
        <PipelineSettings
          open={settingsOpen}
          onOpenChange={setSettingsOpen}
          pipeline={selectedPipeline}
          stages={stages}
          onPipelinesChanged={refreshPipelines}
          onStagesChanged={refreshStages}
          onCreateNewPipeline={() => {
            setSettingsOpen(false);
            setNewPipelineOpen(true);
          }}
        />
      )}

      {/* Deal Form (Sheet) */}
      <DealForm
        open={dealFormOpen}
        onOpenChange={setDealFormOpen}
        deal={editingDeal}
        pipelineId={selectedPipelineId}
        stages={stages}
        defaultStageId={defaultStageId}
        onSaved={refreshDeals}
      />
      <WonPrompt deal={undecided} onClose={() => setUndecided(null)} onWon={refreshDeals} />
    </div>
  );
}

function BoardSkeleton() {
  return (
    <div data-testid="board-skeleton" aria-hidden className="flex gap-3 overflow-hidden">
      {[1, 2, 3, 4, 5].map((i) => (
        <div key={i} className="h-96 w-72 shrink-0 animate-pulse rounded-xl bg-muted/50" />
      ))}
    </div>
  );
}
