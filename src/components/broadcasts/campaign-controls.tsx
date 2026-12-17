'use client';

import { useState } from 'react';
import { Loader2, Pause, Pencil, Play, Square } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  isPaused,
  isUnderWay,
  known,
  PAUSE_REASONS,
  type Campaign,
} from './campaign-status';

type Action = 'pause' | 'resume' | 'cancel';

/** What can be done with a campaign that has not ended, and why it stopped. */
export function CampaignControls({
  campaign,
  canManage,
  onChanged,
}: {
  campaign: Campaign;
  canManage: boolean;
  onChanged: () => void;
}) {
  const t = useTranslations('Broadcasts.controls');
  const router = useRouter();
  const [busy, setBusy] = useState<Action | null>(null);
  const [confirming, setConfirming] = useState(false);

  const paused = isPaused(campaign);
  const draft = campaign.status === 'draft';
  // One a browser was sending: whoever it was cannot be taken over safely.
  const fromBrowser = campaign.delivery_mode !== 'server';
  if (!paused && !isUnderWay(campaign) && !draft) return null;

  async function run(action: Action) {
    setBusy(action);
    setConfirming(false);
    try {
      const response = await fetch(`/api/whatsapp/broadcast/campaigns/${campaign.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      if (response.ok) toast.success(t(`done.${action}`));
      else toast.error(t(response.status === 409 ? 'changed' : 'failed'));
    } catch {
      toast.error(t('failed'));
    } finally {
      setBusy(null);
      onChanged();
    }
  }

  const reason = known(PAUSE_REASONS, campaign.pause_reason);
  const message = draft
    ? t('draft')
    : fromBrowser
      ? t('fromBrowser')
      : paused
        ? t(`reason.${reason ?? 'user'}`)
        : t('sending');
  const canResume = paused && campaign.pause_reason !== 'creating';

  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4"
    >
      <p className="min-w-0 flex-1 basis-64 text-sm text-foreground">{message}</p>
      {canManage && (
        <div className="flex flex-wrap items-center gap-2">
          {draft && (
            <Button size="sm" onClick={() => router.push(`/broadcasts/new?draft=${campaign.id}`)}>
              <Pencil className="h-3.5 w-3.5" />
              {t('continueDraft')}
            </Button>
          )}
          {isUnderWay(campaign) && !fromBrowser && (
            <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => run('pause')}>
              {busy === 'pause' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Pause className="h-3.5 w-3.5" />}
              {t('pause')}
            </Button>
          )}
          {canResume && (
            <Button size="sm" disabled={busy !== null} onClick={() => run('resume')}>
              {busy === 'resume' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
              {t('resume')}
            </Button>
          )}
          {!draft &&
            (confirming ? (
              <>
                <span className="text-sm text-destructive">{t('cancelPrompt')}</span>
                <Button variant="outline" size="sm" onClick={() => setConfirming(false)}>
                  {t('keep')}
                </Button>
                <Button
                  size="sm"
                  onClick={() => run('cancel')}
                  className="bg-destructive text-destructive-foreground hover:bg-destructive-hover"
                >
                  {t('cancelConfirm')}
                </Button>
              </>
            ) : (
              <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => setConfirming(true)}>
                <Square className="h-3.5 w-3.5" />
                {t('cancel')}
              </Button>
            ))}
        </div>
      )}
    </div>
  );
}
