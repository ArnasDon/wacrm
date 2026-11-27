/**
 * Shared display config for message_templates.status.
 *
 * The DB stores Meta's raw enum (DRAFT / APPROVED / PENDING / REJECTED /
 * PAUSED / DISABLED / IN_APPEAL / PENDING_DELETION) — the UI maps it to
 * a human label + dark-theme badge classes here so the template manager,
 * inbox picker, and broadcast picker stay aligned.
 */

import { TONE } from '@/lib/status-tones';
import type { MessageTemplateStatus } from '@/types';
import { getT } from '@/lib/i18n/translate';

export interface TemplateStatusDisplay {
  label: string;
  classes: string;
}

const t = getT('TemplateStatus');

export const templateStatusConfig: Record<
  MessageTemplateStatus,
  TemplateStatusDisplay
> = {
  DRAFT: {
    label: t('DRAFT'),
    classes: TONE.neutral,
  },
  PENDING: {
    label: t('PENDING'),
    classes: TONE.warn,
  },
  APPROVED: {
    label: t('APPROVED'),
    classes: TONE.good,
  },
  REJECTED: {
    label: t('REJECTED'),
    classes: TONE.bad,
  },
  PAUSED: {
    label: t('PAUSED'),
    classes: TONE.orange,
  },
  DISABLED: {
    label: t('DISABLED'),
    classes: TONE.bad,
  },
  IN_APPEAL: {
    label: t('IN_APPEAL'),
    classes: TONE.info,
  },
  PENDING_DELETION: {
    label: t('PENDING_DELETION'),
    classes: TONE.neutral,
  },
};
