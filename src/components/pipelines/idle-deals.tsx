'use client';

import { useEffect, useState } from 'react';
import { ChevronRight, Clock3 } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { formatCurrency } from '@/lib/currency';
import { createClient } from '@/lib/supabase/client';
import type { Deal, PipelineStage } from '@/types';

// Match the open-deal aging threshold in dashboard_overview (059).
const IDLE_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;
const PAGE_SIZE = 20;

interface IdleDealsProps {
  pipelineId: string;
  stages: PipelineStage[];
  onOpenDeal?: (deal: Deal) => void;
}

export function IdleDeals({ pipelineId, stages, onOpenDeal }: IdleDealsProps) {
  const t = useTranslations('Pipelines.idleDeals');
  const [open, setOpen] = useState(false);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="outline" />}>
        <Clock3 aria-hidden="true" />
        {t('title')}
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader className="pr-8">
          <DialogTitle>{t('title')}</DialogTitle>
          <DialogDescription>
            {t('description', { days: IDLE_DAYS })}
          </DialogDescription>
        </DialogHeader>
        {open && (
          <IdleDealsList
            pipelineId={pipelineId}
            stages={stages}
            onOpenDeal={
              onOpenDeal &&
              ((deal) => {
                setOpen(false);
                onOpenDeal(deal);
              })
            }
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

type Result =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; rows: Deal[] };

function IdleDealsList({ pipelineId, stages, onOpenDeal }: IdleDealsProps) {
  const t = useTranslations('Pipelines.idleDeals');
  const format = useFormatter();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Result>({ status: 'loading' });

  useEffect(() => {
    const request = new AbortController();
    const cutoff = new Date(Date.now() - IDLE_DAYS * DAY_MS).toISOString();

    async function load() {
      const { data, error } = await createClient()
        .from('deals')
        .select('*, contact:contacts(*)')
        .eq('pipeline_id', pipelineId)
        .eq('status', 'open')
        .lt('updated_at', cutoff)
        .order('updated_at')
        .order('id')
        .limit(PAGE_SIZE + 1)
        .abortSignal(request.signal);

      if (!request.signal.aborted) {
        setResult(
          error ? { status: 'error' } : { status: 'ready', rows: data ?? [] }
        );
      }
    }

    void load().catch(() => {
      if (!request.signal.aborted) setResult({ status: 'error' });
    });
    return () => request.abort();
  }, [pipelineId, attempt]);

  if (result.status === 'loading') {
    return (
      <p role="status" className="text-muted-foreground text-sm">
        {t('loading')}
      </p>
    );
  }
  if (result.status === 'error') {
    return (
      <div className="space-y-3">
        <p role="alert" className="text-muted-foreground text-sm">
          {t('error')}
        </p>
        <Button
          variant="outline"
          onClick={() => {
            setResult({ status: 'loading' });
            setAttempt((previous) => previous + 1);
          }}
        >
          {t('retry')}
        </Button>
      </div>
    );
  }
  if (!result.rows.length) {
    return (
      <p role="status" className="text-muted-foreground text-sm">
        {t('empty')}
      </p>
    );
  }

  const stageNames = new Map(stages.map(({ id, name }) => [id, name]));

  return (
    <div className="space-y-3">
      <ul
        tabIndex={onOpenDeal ? undefined : 0}
        className="divide-border border-border focus-visible:outline-ring max-h-[55dvh] divide-y overflow-y-auto rounded-lg border focus-visible:outline-2"
      >
        {result.rows.slice(0, PAGE_SIZE).map((deal) => {
          const stage = stageNames.get(deal.stage_id);
          const date = deal.updated_at ? new Date(deal.updated_at) : null;
          const summary = (
            <>
              <span className="text-foreground block font-medium break-words">
                {deal.title}
              </span>
              <span className="text-muted-foreground flex flex-wrap gap-x-2 text-xs">
                {stage && <span>{stage}</span>}
                <span>{formatCurrency(deal.value, deal.currency)}</span>
                {date && !Number.isNaN(date.valueOf()) && (
                  <time dateTime={deal.updated_at}>
                    {t('updated', {
                      date: format.dateTime(date, { dateStyle: 'medium' }),
                    })}
                  </time>
                )}
              </span>
            </>
          );
          return (
            <li key={deal.id}>
              {onOpenDeal ? (
                <button
                  type="button"
                  className="hover:bg-muted focus-visible:outline-ring grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-3 py-2.5 text-left focus-visible:rounded-md focus-visible:outline-2 focus-visible:-outline-offset-2"
                  onClick={() => onOpenDeal(deal)}
                >
                  <span className="space-y-1">{summary}</span>
                  <ChevronRight
                    aria-hidden="true"
                    className="text-muted-foreground size-4"
                  />
                </button>
              ) : (
                <div className="space-y-1 px-3 py-2.5">{summary}</div>
              )}
            </li>
          );
        })}
      </ul>
      {result.rows.length > PAGE_SIZE && (
        <p className="text-muted-foreground text-xs">
          {t('limit', { count: PAGE_SIZE })}
        </p>
      )}
    </div>
  );
}
