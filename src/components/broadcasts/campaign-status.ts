import {
  getBroadcastStatus,
  getRecipientStatus,
  type StatusDisplay,
} from '@/lib/broadcast-status';
import type { Broadcast, BroadcastRecipient } from '@/types';

/** A campaign the server sends (migration 079). */
export type Campaign = Broadcast & {
  delivery_mode?: 'browser' | 'server';
  pause_reason?: string | null;
  header_media_url?: string | null;
};
export type CampaignRecipient = BroadcastRecipient & { outcome_code?: string | null };

const quiet = 'bg-muted-foreground/10 text-muted-foreground border-muted-foreground/20';
const attention = 'bg-warning/10 text-warning border-warning/20';

const CAMPAIGN: Record<string, StatusDisplay> = {
  paused: { label: 'paused', classes: attention },
  cancelled: { label: 'cancelled', classes: quiet },
};
const RECIPIENT: Record<string, StatusDisplay> = {
  sending: { label: 'sending', classes: attention },
  unconfirmed: { label: 'unconfirmed', classes: attention },
  skipped: { label: 'skipped', classes: quiet },
};

export const campaignStatus = (status: string) => CAMPAIGN[status] ?? getBroadcastStatus(status);
export const campaignRecipientStatus = (status: string) =>
  RECIPIENT[status] ?? getRecipientStatus(status);

/** Nobody can have received it yet, or it ended: safe to delete. */
export const isUnderWay = (campaign: Campaign) => campaign.status === 'sending';
export const isPaused = (campaign: Campaign) => (campaign.status as string) === 'paused';

/** Why a campaign paused or someone got nothing, as a key of the texts. */
export const PAUSE_REASONS = ['user', 'creating', 'not_configured', 'template', 'meta_blocked', 'error'] as const;
export const OUTCOMES = ['no_answer', 'interrupted', 'opted_out', 'no_phone', 'contact_deleted', 'cancelled'] as const;
export const known = <T extends string>(keys: readonly T[], key: string | null | undefined): T | null =>
  keys.find((item) => item === key) ?? null;
