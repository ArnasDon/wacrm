/**
 * Shared display config for message_templates.status.
 *
 * The DB stores Meta's raw enum (DRAFT / APPROVED / PENDING / REJECTED /
 * PAUSED / DISABLED / IN_APPEAL / PENDING_DELETION) — the UI maps it to
 * a human label + badge classes here (semantic tokens, both modes) so the template manager,
 * inbox picker, and broadcast picker stay aligned.
 */

import type { MessageTemplateStatus } from '@/types';

export interface TemplateStatusDisplay {
  label: string;
  classes: string;
}

export const templateStatusConfig: Record<
  MessageTemplateStatus,
  TemplateStatusDisplay
> = {
  DRAFT: {
    label: 'Draft',
    classes: 'bg-muted-foreground/10 text-muted-foreground border-muted-foreground/30',
  },
  PENDING: {
    label: 'Pending',
    classes: 'bg-warning/20 text-warning border-warning/30',
  },
  APPROVED: {
    label: 'Approved',
    classes: 'bg-primary/20 text-primary border-primary/30',
  },
  REJECTED: {
    label: 'Rejected',
    classes: 'bg-destructive/20 text-destructive border-destructive/30',
  },
  PAUSED: {
    label: 'Paused',
    classes: 'bg-warning/20 text-warning border-warning/30',
  },
  DISABLED: {
    label: 'Disabled',
    classes: 'bg-destructive/10 text-destructive border-destructive/40',
  },
  IN_APPEAL: {
    label: 'In Appeal',
    classes: 'bg-info/20 text-info border-info/30',
  },
  PENDING_DELETION: {
    label: 'Pending Deletion',
    classes: 'bg-muted-foreground/10 text-muted-foreground border-muted-foreground/40',
  },
};
