'use client';

import { useRef, useState } from 'react';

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

/** It is not known whether the campaign was created. Asking again is safe. */
export class CampaignUnconfirmedError extends Error {
  constructor(cause?: unknown) {
    super('The server did not confirm the campaign', { cause });
    this.name = 'CampaignUnconfirmedError';
  }
}

/** An earlier press did launch it, before the form was changed. */
export class CampaignAlreadyLaunchedError extends Error {
  constructor(readonly broadcastId: string) {
    super('The campaign had already been launched with other content');
    this.name = 'CampaignAlreadyLaunchedError';
  }
}

interface UseBroadcastSendingReturn {
  /**
   * Resolves once the server has the whole campaign and is sending it. Called
   * again after a failure, it asks for the same campaign; after a success, for
   * a new one.
   */
  createAndSendBroadcast: (payload: BroadcastPayload) => Promise<string>;
  isProcessing: boolean;
}

const MEDIA_HEADERS = ['image', 'video', 'document'];

export function useBroadcastSending(): UseBroadcastSendingReturn {
  const [isProcessing, setIsProcessing] = useState(false);
  // Kept until a campaign comes out of it, however many times it is pressed.
  const attempt = useRef<{ key: string; content: string } | null>(null);

  async function createAndSendBroadcast(payload: BroadcastPayload): Promise<string> {
    setIsProcessing(true);
    try {
      const { template, audience } = payload;
      const content = JSON.stringify({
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
      });
      // A draft launches one campaign, also from another tab.
      attempt.current ??= {
        key: payload.draftId ? `draft-${payload.draftId}` : crypto.randomUUID(),
        content,
      };
      const { key, content: launched } = attempt.current;

      let response: Response;
      try {
        response = await fetch('/api/whatsapp/broadcast/campaigns', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
          body: content,
        });
      } catch (cause) {
        throw new CampaignUnconfirmedError(cause);
      }
      const answer = await response.json().catch(() => null);
      if (answer?.code === 'audience_changed') throw new AudienceChangedError();
      // Without a code it is not our answer: a proxy cut the request short.
      if (answer?.code === 'idempotency_in_progress' || (!response.ok && !answer?.error)) {
        throw new CampaignUnconfirmedError();
      }
      if (!response.ok) throw new Error(answer.error);
      if (typeof answer?.broadcast_id !== 'string') throw new CampaignUnconfirmedError();
      attempt.current = null;
      if (answer.repeated && launched !== content) {
        throw new CampaignAlreadyLaunchedError(answer.broadcast_id);
      }
      return answer.broadcast_id;
    } finally {
      setIsProcessing(false);
    }
  }

  return { createAndSendBroadcast, isProcessing };
}
