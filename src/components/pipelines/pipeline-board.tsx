"use client";

import { useMemo, useState } from "react";
import {
  DndContext,
  DragOverlay,
  KeyboardCode,
  KeyboardSensor,
  MouseSensor,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  useDroppable,
  useDraggable,
  closestCorners,
  type DragEndEvent,
  type DragStartEvent,
  type KeyboardCoordinateGetter,
} from "@dnd-kit/core";
import type { Deal, PipelineStage } from "@/types";
import { DealCard } from "./deal-card";
import { Button } from "@/components/ui/button";
import { GripVertical, Plus } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { formatTotals } from "@/lib/currency";
import { countDeals, type DealGroup } from "./summary";
import { useTranslations } from "next-intl";

/**
 * The handle drags at once with a finger. Anywhere else on the card a finger
 * scrolls the column, unless it stays still first (TouchSensor).
 */
class HandleSensor extends PointerSensor {
  static activators: typeof PointerSensor.activators = [
    {
      eventName: "onPointerDown",
      handler: ({ nativeEvent: event }) =>
        event.isPrimary &&
        event.pointerType !== "mouse" &&
        event.target instanceof Element &&
        event.target.closest("[data-drag-handle]") !== null,
    },
  ];
}

/** One arrow key, one column: to the corner of the next one that way. */
const nextColumn: KeyboardCoordinateGetter = (event, { context }) => {
  const step = event.code === KeyboardCode.Right ? 1 : event.code === KeyboardCode.Left ? -1 : 0;
  if (!step) return;
  event.preventDefault();
  const columns = [...context.droppableRects].sort(([, a], [, b]) => a.left - b.left);
  const target = columns[columns.findIndex(([id]) => id === context.over?.id) + step];
  return target && context.over ? { x: target[1].left, y: target[1].top } : undefined;
};

interface PipelineBoardProps {
  stages: PipelineStage[];
  /** The cards loaded so far, newest first. */
  deals: Deal[];
  /** Every deal of these columns, for their counts and totals. */
  groups: DealGroup[];
  onLoadMore: (stageId: string) => void;
  /** The column whose next cards are on their way. */
  loadingStage?: string | null;
  onDealMoved: (dealId: string, newStageId: string) => void;
  onAddDeal: (stageId: string) => void;
  onEditDeal: (deal: Deal) => void;
}

export function PipelineBoard({
  stages,
  deals,
  groups,
  onLoadMore,
  loadingStage,
  onDealMoved,
  onAddDeal,
  onEditDeal,
}: PipelineBoardProps) {
  const t = useTranslations("Pipelines.board");
  const { defaultCurrency } = useAuth();
  const [activeDealId, setActiveDealId] = useState<string | null>(null);

  const sortedStages = useMemo(
    () => [...stages].sort((a, b) => a.position - b.position),
    [stages],
  );

  const dealsByStage = useMemo(() => {
    const map = new Map<string, Deal[]>();
    for (const stage of sortedStages) map.set(stage.id, []);
    for (const deal of deals) {
      const bucket = map.get(deal.stage_id);
      if (bucket) bucket.push(deal);
    }
    return map;
  }, [sortedStages, deals]);

  const sensors = useSensors(
    // 5px activation distance avoids clicks being interpreted as drags.
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
    useSensor(HandleSensor, { activationConstraint: { distance: 3 } }),
    // Keyboard drag support on the handle: Space to pick up, arrows to change
    // column, Space to drop, Escape to cancel.
    useSensor(KeyboardSensor, { coordinateGetter: nextColumn }),
  );

  const titleOf = (id: string | number) => deals.find((deal) => deal.id === id)?.title ?? "";
  const stageOf = (id: string | number | undefined) => sortedStages.find((stage) => stage.id === id)?.name ?? "";
  const announcePicked = ({ active }: Pick<DragStartEvent, "active">) => {
    const deal = deals.find((d) => d.id === active.id);
    return t("dragPicked", { title: deal?.title ?? "", stage: stageOf(deal?.stage_id) });
  };
  const accessibility = {
    screenReaderInstructions: { draggable: t("dragInstructions") },
    announcements: {
      onDragStart: announcePicked,
      onDragOver: ({ active, over }: Pick<DragEndEvent, "active" | "over">) => {
        if (!over) return undefined;
        // Its own column is also the first one it is over, right after the start.
        return deals.find((d) => d.id === active.id)?.stage_id === over.id
          ? announcePicked({ active })
          : t("dragOver", { stage: stageOf(over.id) });
      },
      onDragEnd: ({ active, over }: Pick<DragEndEvent, "active" | "over">) =>
        over
          ? t("dragDropped", { title: titleOf(active.id), stage: stageOf(over.id) })
          : t("dragCancelled", { title: titleOf(active.id) }),
      onDragCancel: ({ active }: Pick<DragStartEvent, "active">) =>
        t("dragCancelled", { title: titleOf(active.id) }),
    },
  };

  const activeDeal = activeDealId
    ? deals.find((d) => d.id === activeDealId) ?? null
    : null;

  function handleDragStart(event: DragStartEvent) {
    setActiveDealId(String(event.active.id));
  }

  function handleDragEnd(event: DragEndEvent) {
    setActiveDealId(null);
    const { active, over } = event;
    if (!over) return;
    const dealId = String(active.id);
    const targetStageId = String(over.id);

    const deal = deals.find((d) => d.id === dealId);
    if (!deal || deal.stage_id === targetStageId) return;
    if (!sortedStages.some((s) => s.id === targetStageId)) return;

    onDealMoved(dealId, targetStageId);
  }

  function handleDragCancel() {
    setActiveDealId(null);
  }

  return (
    <DndContext
      sensors={sensors}
      accessibility={accessibility}
      collisionDetection={closestCorners}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragCancel={handleDragCancel}
    >
      {/* snap-x + snap-mandatory on mobile so swipes land the next
          stage cleanly at the viewport edge instead of mid-column.
          Disabled on lg+ where snapping would interfere with the
          natural layout. The board can still overflow horizontally on
          lg+ once a pipeline has many stages (columns keep a 260px
          min-width), so a thin scrollbar stays visible on desktop. */}
      <div className="pipeline-scroll flex snap-x snap-mandatory gap-3 overflow-x-auto pb-4 lg:snap-none">
        {sortedStages.map((stage) => {
          const stageDeals = dealsByStage.get(stage.id) ?? [];
          const stageGroups = groups.filter((group) => group.stage_id === stage.id);
          return (
            <StageColumn
              key={stage.id}
              stage={stage}
              deals={stageDeals}
              count={countDeals(stageGroups)}
              total={formatTotals(stageGroups, defaultCurrency)}
              onLoadMore={onLoadMore}
              loading={loadingStage === stage.id}
              onAddDeal={onAddDeal}
              onEditDeal={onEditDeal}
            />
          );
        })}
      </div>

      <DragOverlay
        dropAnimation={{
          duration: 200,
          easing: "cubic-bezier(0.2, 0, 0, 1)",
        }}
      >
        {activeDeal ? (
          <div className="opacity-90">
            <DealCard
              deal={activeDeal}
              stage={
                sortedStages.find((s) => s.id === activeDeal.stage_id) ?? null
              }
              onEdit={() => {}}
              isOverlay
            />
          </div>
        ) : null}
      </DragOverlay>

      <style jsx>{`
        .pipeline-scroll {
          scroll-behavior: smooth;
        }
        /* On touch devices the peek/snap layout already signals there's
           more to swipe, so the scrollbar is hidden for a clean look.
           On desktop (mouse) the board can overflow with many stages
           and there is no peek hint, so keep a thin, themed scrollbar
           visible to make the overflow discoverable and usable. */
        @media (hover: none), (pointer: coarse) {
          .pipeline-scroll::-webkit-scrollbar {
            height: 0;
            display: none;
          }
          .pipeline-scroll {
            scrollbar-width: none;
          }
        }
        @media (hover: hover) and (pointer: fine) {
          .pipeline-scroll {
            scrollbar-width: thin;
            scrollbar-color: var(--border) transparent;
          }
          .pipeline-scroll::-webkit-scrollbar {
            height: 8px;
          }
          .pipeline-scroll::-webkit-scrollbar-track {
            background: transparent;
          }
          .pipeline-scroll::-webkit-scrollbar-thumb {
            background-color: var(--border);
            border-radius: 9999px;
          }
          .pipeline-scroll::-webkit-scrollbar-thumb:hover {
            background-color: var(--muted-foreground);
          }
        }
      `}</style>
    </DndContext>
  );
}

function StageColumn({
  stage,
  deals,
  count,
  total,
  onLoadMore,
  loading,
  onAddDeal,
  onEditDeal,
}: {
  stage: PipelineStage;
  deals: Deal[];
  count: number;
  total: string;
  onLoadMore: (stageId: string) => void;
  loading: boolean;
  onAddDeal: (stageId: string) => void;
  onEditDeal: (deal: Deal) => void;
}) {
  const t = useTranslations("Pipelines.board");
  const { setNodeRef, isOver } = useDroppable({ id: stage.id });

  return (
    // On mobile each column is `w-[85vw]` (with a reasonable min/max)
    // so the next column's edge peeks in — a "there's more here" hint.
    // snap-start lands each column cleanly when swiping. On lg+ we
    // restore the flex-1 share-the-row behavior. The droppable ref is
    // on the inner messages region below — intentionally NOT here, so
    // a drag over the column header doesn't highlight the whole column.
    <div className="flex w-[85vw] min-w-[260px] max-w-[320px] shrink-0 snap-start flex-col rounded-xl border border-border bg-card/60 p-4 lg:w-auto lg:max-w-none lg:flex-1 lg:basis-[260px] lg:shrink lg:snap-none">
      {/* 3px colored top border — sits above the column's padding */}
      <div
        className="-mx-4 -mt-4 h-[3px] rounded-t-xl"
        style={{ backgroundColor: stage.color }}
      />
      <div className="flex items-center justify-between pt-3">
        <h3 className="min-w-0 truncate text-sm font-semibold text-foreground" title={stage.name}>
          {stage.name}
        </h3>
        <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
          {count}
        </span>
      </div>
      <p className="text-xs text-muted-foreground">
        {total}
      </p>

      <div
        ref={setNodeRef}
        className={`mt-3 flex flex-1 flex-col gap-2 rounded-lg transition-all ${
          isOver
            ? "bg-primary/5 outline outline-2 outline-dashed outline-primary outline-offset-2"
            : ""
        }`}
      >
        {deals.length === 0 ? (
          <div className="flex flex-1 items-center justify-center rounded-lg border-2 border-dashed border-border py-10 text-xs text-muted-foreground">
            {t("dropDealHere")}
          </div>
        ) : (
          deals.map((deal) => (
            <DraggableDealCard
              key={deal.id}
              deal={deal}
              stage={stage}
              onEdit={onEditDeal}
            />
          ))
        )}
        {count > deals.length && (
          <Button
            variant="ghost"
            size="sm"
            disabled={loading}
            onClick={() => onLoadMore(stage.id)}
            className="w-full text-xs text-muted-foreground"
          >
            {t("showMore", { shown: deals.length, total: count })}
          </Button>
        )}
      </div>

      <Button
        variant="ghost"
        size="sm"
        onClick={() => onAddDeal(stage.id)}
        className="mt-3 w-full justify-start border border-dashed border-border bg-transparent text-muted-foreground hover:border-border hover:bg-muted hover:text-foreground"
      >
        <Plus className="mr-1 h-3 w-3" />
        {t("addDeal")}
      </Button>
    </div>
  );
}

function DraggableDealCard({
  deal,
  stage,
  onEdit,
}: {
  deal: Deal;
  stage: PipelineStage;
  onEdit: (deal: Deal) => void;
}) {
  const t = useTranslations("Pipelines.board");
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, isDragging } = useDraggable({
    id: deal.id,
  });

  return (
    <div
      ref={setNodeRef}
      {...listeners}
      className="select-none [-webkit-touch-callout:none]"
      style={{ opacity: isDragging ? 0.3 : 1, touchAction: "manipulation" }}
    >
      <DealCard
        deal={deal}
        stage={stage}
        onEdit={onEdit}
        handle={
          <button
            type="button"
            ref={setActivatorNodeRef}
            data-drag-handle
            aria-describedby={attributes["aria-describedby"]}
            aria-label={t("dragHandle", { title: deal.title })}
            title={t("dragHandle", { title: deal.title })}
            className="relative z-10 -my-0.5 -mr-1.5 grid size-6 shrink-0 cursor-grab touch-none place-items-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring active:cursor-grabbing pointer-coarse:-my-2 pointer-coarse:size-11"
          >
            <GripVertical aria-hidden className="size-4" />
          </button>
        }
      />
    </div>
  );
}
