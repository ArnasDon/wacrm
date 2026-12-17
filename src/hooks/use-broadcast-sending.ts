'use client';

import { useState } from 'react';

import { AudienceChangedError, type AudienceConfig } from '@/components/broadcasts/audience';
import type { VariableMapping } from '@/components/broadcasts/variables';
import type { MessageTemplate } from '@/types';

export type { VariableMapping };

interface BroadcastPayload {
  name: string;
  template: MessageTemplate;
  audience: AudienceConfig;
  variables: Record<string, VariableMapping>;
  /**
   * Media URL for an IMAGE/VIDEO/DOCUMENT header. Meta rejects the send
   * without one; when empty, the template's stored URL is used.
   */
  headerMediaUrl?: string;
  /**
   * The number of recipients the user confirmed. If the audience has
   * changed since, nothing is created and AudienceChangedError is thrown.
   */
  confirmedRecipients?: number;
  /** The draft this campaign started as. */
  draftId?: string;
}

interface UseBroadcastSendingReturn {
  /** Resolves once the server has the whole campaign and is sending it. */
  createAndSendBroadcast: (payload: BroadcastPayload) => Promise<string>;
  isProcessing: boolean;
}

const MEDIA_HEADERS = ['image', 'video', 'document'];

export function useBroadcastSending(): UseBroadcastSendingReturn {
  const [isProcessing, setIsProcessing] = useState(false);

  async function createAndSendBroadcast(payload: BroadcastPayload): Promise<string> {
    setIsProcessing(true);
    try {
      const { template, audience } = payload;
      const response = await fetch('/api/whatsapp/broadcast/campaigns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: payload.name,
          template_name: template.name,
          template_language: template.language ?? 'en_US',
          audience,
          variables: payload.variables,
          header_media_url: MEDIA_HEADERS.includes(template.header_type ?? '')
            ? payload.headerMediaUrl?.trim() || null
            : null,
          confirmed_recipients: payload.confirmedRecipients ?? null,
          draft_id: payload.draftId ?? null,
        }),
      });
      const answer = await response.json().catch(() => null);
      if (answer?.code === 'audience_changed') throw new AudienceChangedError();
      if (!response.ok || typeof answer?.broadcast_id !== 'string') {
        throw new Error(answer?.error ?? `Campaign request failed (${response.status})`);
      }
      return answer.broadcast_id;
    } finally {
      setIsProcessing(false);
    }
  }

  return { createAndSendBroadcast, isProcessing };
}
