'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { ChevronRight, Layers, ListFilter, Pencil } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { PipelineAnalytics } from '@/components/pipelines/pipeline-analytics';
import { countDeals, pipelineStats, type DealGroup } from '@/components/pipelines/summary';
import { Button } from '@/components/ui/button';
import { ActionSheet, SheetOptions } from '@/components/layout/mobile-sheet';
import { useAuth } from '@/hooks/use-auth';
import { useContactConversations } from '@/hooks/use-contact-conversations';
import { formatCurrency, formatTotals } from '@/lib/currency';
import type { Deal, PipelineStage } from '@/types';

interface MobileDealsProps {
  stages: PipelineStage[];
  /** The cards loaded so far, newest first. */
  deals: Deal[];
  groups: DealGroup[];
  teamGroups: DealGroup[];
  names: ReadonlyMap<string, string>;
  /** Null: the next cards of every stage. */
  onLoadMore: (stageId: string | null) => void;
  loadingMore: boolean;
  canMove: boolean;
  canOpenChat: boolean;
  onMove: (dealId: string, stageId: string) => void;
  onEdit: (deal: Deal) => void;
}

const ALL = 'all';

/** Phone version of the board: one column, with the stage chosen from a sheet instead of dragged. */
export function MobileDeals({ stages, deals, groups, teamGroups, names, onLoadMore, loadingMore, canMove, canOpenChat, onMove, onEdit }: MobileDealsProps) {
  const t = useTranslations('Mobile');
  const card = useTranslations('Pipelines.card');
  const board = useTranslations('Pipelines.board');
  const { defaultCurrency } = useAuth();
  const [stageFilter, setStageFilter] = useState(ALL);
  const sorted = useMemo(() => [...stages].sort((a, b) => a.position - b.position), [stages]);
  const byId = useMemo(() => new Map(sorted.map((stage) => [stage.id, stage])), [sorted]);
  const conversations = useContactConversations(deals.flatMap((deal) => deal.contact_id ?? []), canOpenChat);

  const stats = useMemo(() => pipelineStats(groups, stages, defaultCurrency), [groups, stages, defaultCurrency]);
  const inStage = (id: string) => countDeals(groups.filter((group) => group.stage_id === id));
  // Another pipeline has other stages, so an unknown filter means "all".
  const filter = byId.has(stageFilter) ? stageFilter : ALL;
  const visible = filter === ALL ? deals : deals.filter((deal) => deal.stage_id === filter);
  const total = filter === ALL ? countDeals(groups) : inStage(filter);

  return (
    <div className="space-y-3">
      <section className="bg-muted rounded-[10px] p-3.5">
        <h2 className="text-muted-foreground text-xs">{t('pipelineValue')}</h2>
        <p className="mt-2 text-2xl font-bold tabular-nums">{formatTotals(stats.totals, defaultCurrency)}</p>
        <p className="text-muted-foreground mt-1 text-xs">{t('openDeals', { count: stats.openCount })} · {t('weighted', { value: formatTotals(stats.weighted, defaultCurrency) })}</p>
      </section>
      <details className="group">
        <summary className="text-primary flex min-h-9 cursor-pointer list-none items-center gap-1 text-xs font-semibold [&::-webkit-details-marker]:hidden">
          {t('moreMetrics')} <ChevronRight className="size-3.5 transition-transform group-open:rotate-90" />
        </summary>
        <PipelineAnalytics stages={stages} groups={groups} teamGroups={teamGroups} names={names} />
      </details>
      <ActionSheet
        title={t('dealStage')}
        triggerProps={{ className: 'flex min-h-12 w-full items-center gap-3 border-b text-left text-sm' }}
        trigger={<>
          <ListFilter className="text-muted-foreground size-5" /> {t('dealStage')}
          <span className="text-muted-foreground ml-auto truncate text-xs">{byId.get(filter)?.name ?? t('allStages')}</span>
        </>}
      >
        <SheetOptions value={filter} onSelect={setStageFilter} options={[
          { value: ALL, label: t('allStages'), icon: Layers, detail: <Count value={countDeals(groups)} /> },
          ...sorted.map((stage) => ({ value: stage.id, label: stage.name, icon: Layers, detail: <Count value={inStage(stage.id)} /> })),
        ]} />
      </ActionSheet>
      {visible.length === 0 && <p className="text-muted-foreground py-10 text-center text-sm">{t('noDealsInView')}</p>}
      {visible.map((deal) => {
        const stage = byId.get(deal.stage_id);
        const conversationId = deal.contact_id ? conversations.get(deal.contact_id) : undefined;
        return (
          <article key={deal.id} className="bg-muted rounded-[10px] p-3.5">
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <h3 className="text-[15px] font-semibold wrap-anywhere">{deal.title}</h3>
                <p className="text-muted-foreground mt-1 truncate text-xs">
                  {[deal.contact?.name || deal.contact?.phone || card(deal.contact ? 'noPhone' : 'noContact'), stage?.name, deal.status === 'won' ? card('won') : deal.status === 'lost' ? card('lost') : null].filter(Boolean).join(' · ')}
                </p>
              </div>
              {canMove && (
                <button type="button" aria-label={t('editDeal', { name: deal.title })} onClick={() => onEdit(deal)} className="text-muted-foreground -mt-2 -mr-2 grid size-11 shrink-0 place-items-center">
                  <Pencil className="size-4" />
                </button>
              )}
            </div>
            <p className="mt-1.5 text-2xl font-bold tabular-nums">{formatCurrency(deal.value, deal.currency)}</p>
            {(conversationId || canMove) && (
              <div className="mt-3 flex flex-wrap gap-2">
                {conversationId && <Link href={`/inbox/${conversationId}`} className="bg-primary text-primary-foreground inline-flex min-h-11 items-center rounded-lg px-3 text-[13px] font-semibold">{t('openConversation')}</Link>}
                {canMove && (
                  <ActionSheet
                    title={t('changeStage')}
                    trigger={t('moveStage')}
                    triggerProps={{ className: 'border-border inline-flex min-h-11 items-center rounded-lg border px-3 text-[13px] font-semibold' }}
                  >
                    <SheetOptions value={deal.stage_id} onSelect={(stageId) => { if (stageId !== deal.stage_id) onMove(deal.id, stageId); }}
                      options={sorted.map((item) => ({ value: item.id, label: item.name, icon: Layers }))} />
                  </ActionSheet>
                )}
              </div>
            )}
          </article>
        );
      })}
      {total > visible.length && (
        <Button variant="outline" disabled={loadingMore} onClick={() => onLoadMore(filter === ALL ? null : filter)} className="min-h-11 w-full">
          {board('showMore', { shown: visible.length, total })}
        </Button>
      )}
    </div>
  );
}

function Count({ value }: { value: number }) {
  return <span className="text-muted-foreground text-xs tabular-nums">{value}</span>;
}
