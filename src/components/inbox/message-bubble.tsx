'use client';

import { useState } from 'react';

import { cn } from '@/lib/utils';
import type { Message, MessageReaction } from '@/types';
import type { ConversationAd } from '@/lib/attribution/conversation-ads';
import {
  Clock,
  Check,
  CheckCheck,
  XCircle,
  MapPin,
  LayoutTemplate,
  ImageOff,
  CornerDownLeft,
  Sparkles,
  Phone,
  PhoneMissed,
  PhoneOff,
} from 'lucide-react';
import { ReplyQuote } from './reply-quote';
import { MessageAd } from './message-ad';
import { MessageReactions } from './message-reactions';
import { InteractivePreview } from '@/components/interactive/interactive-preview';
import { ImageLightbox } from './image-lightbox';
import { DocumentAttachment } from './document-attachment';
import { useFormatter, useTranslations } from 'next-intl';
import { CLOCK } from '@/lib/i18n/date-locale';
import { failureReason } from '@/lib/inbox/failure-reason';
import { useFailureText } from './use-failure-text';
import { isOutgoing } from '@/lib/inbox/outgoing';

interface MessageBubbleProps {
  message: Message;
  /** Who wrote it. Read aloud; on screen the side and colour tell. */
  author?: string;
  /** Pre-computed quote info for messages that reply to another. */
  reply?: { authorLabel: string; preview: string } | null;
  /** The ad this message came from. */
  ad?: ConversationAd;
  reactions?: MessageReaction[];
  currentUserId?: string;
  onToggleReaction?: (emoji: string) => void;
  /** For a message that did not go out. Absent, there is nothing to do. */
  onRetry?: () => void;
  onEdit?: () => void;
  onDiscard?: () => void;
}

const STATUS_ICON = {
  sending: Clock,
  sent: Check,
  delivered: CheckCheck,
  read: CheckCheck,
  failed: XCircle,
};

/** Delivered and read share the ticks: read has them on a filled background. */
function StatusIcon({
  message,
  t,
}: {
  message: Message;
  t: ReturnType<typeof useTranslations>;
}) {
  const Icon = STATUS_ICON[message.status];
  if (!Icon) return null;
  const label = t(
    isUnconfirmed(message) ? 'unconfirmed' : `status.${message.status}`
  );
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      data-status={message.status}
      className={cn(
        'text-primary-foreground inline-flex',
        message.status === 'read' &&
          'bg-primary-foreground max-lg:text-background rounded-full px-0.5 text-[var(--primary)]'
      )}
    >
      <Icon aria-hidden className="h-3 w-3" />
    </span>
  );
}

const isUnconfirmed = (message: Message) =>
  isOutgoing(message) && message.failure === 'unconfirmed';

/** Below the bubble: what happened to a message that did not go out, and what to do. */
function SendFailure({
  message,
  t,
  onRetry,
  onEdit,
  onDiscard,
}: {
  message: Message;
  t: ReturnType<typeof useTranslations>;
} & Pick<MessageBubbleProps, 'onRetry' | 'onEdit' | 'onDiscard'>) {
  const failure = isOutgoing(message) ? message.failure : undefined;
  const failureText = useFailureText();
  const reason =
    failure === 'offline'
      ? t('reasons.offline')
      : failure === 'no_answer'
        ? t('reasons.noAnswer')
        : failureText(failureReason(message));
  const actions = [
    // Not for an unconfirmed one: it may have been delivered.
    { label: t('retry'), act: failure === 'unconfirmed' ? undefined : onRetry },
    { label: t('edit'), act: onEdit },
    { label: t('discard'), act: onDiscard },
  ].filter(({ act }) => act);
  return (
    <div className="mt-1 max-w-full text-right text-xs">
      {failure === 'unconfirmed' ? (
        <p className="text-warning">{t('unconfirmedHint')}</p>
      ) : (
        <p className="text-destructive break-words">
          <span className="font-semibold">{t('status.failed')}</span>
          {reason && <> · {reason}</>}
        </p>
      )}
      {actions.length > 0 && (
        <div className="flex flex-wrap justify-end gap-x-1">
          {actions.map(({ label, act }) => (
            <button
              key={label}
              type="button"
              onClick={act}
              className="text-foreground min-h-6 rounded px-1.5 font-semibold underline underline-offset-2 pointer-coarse:min-h-11 pointer-coarse:px-2.5"
            >
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function MediaUnavailable({
  label,
  t,
}: {
  label: string;
  t: ReturnType<typeof useTranslations>;
}) {
  return (
    <div className="bg-muted/40 text-muted-foreground flex items-center gap-2 rounded-lg px-3 py-2 text-xs">
      <ImageOff className="text-muted-foreground h-4 w-4 shrink-0" />
      <span>{t('unavailable', { label })}</span>
    </div>
  );
}

/**
 * The `/api/whatsapp/media/` proxy is same-origin and cookie-authenticated,
 * so a plain `<img src>` carries the session automatically. It used to be
 * fetched into a `blob:` URL instead, which broke "Save image as" (a blob
 * has no filename) and leaked every object URL it created.
 */
function MediaImage({ url, alt }: { url: string; alt: string }) {
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [zoomed, setZoomed] = useState(false);

  // A new url means a new load; without this reset, a swapped src would
  // keep showing the previous image's resolved state. Adjusted during
  // render rather than in an effect — React re-runs this component
  // before committing, so there's no flash of the stale state.
  const [loadedUrl, setLoadedUrl] = useState(url);
  if (loadedUrl !== url) {
    setLoadedUrl(url);
    setError(false);
    setLoading(true);
  }

  if (error) {
    return (
      <div className="bg-muted flex h-40 w-60 items-center justify-center rounded-lg">
        <ImageOff className="text-muted-foreground h-8 w-8" />
      </div>
    );
  }

  return (
    <>
      {loading && (
        <div className="bg-muted flex h-40 w-60 items-center justify-center rounded-lg">
          <div className="border-primary h-5 w-5 animate-spin rounded-full border-2 border-t-transparent" />
        </div>
      )}
      <img
        src={url}
        alt={alt}
        className={cn(
          'max-h-64 max-w-60 cursor-zoom-in rounded-lg object-cover',
          loading && 'hidden'
        )}
        onClick={() => setZoomed(true)}
        onLoad={() => setLoading(false)}
        onError={() => {
          setLoading(false);
          setError(true);
        }}
      />
      <ImageLightbox
        open={zoomed}
        onOpenChange={setZoomed}
        url={url}
        alt={alt}
      />
    </>
  );
}

function MessageContent({
  message,
  t,
}: {
  message: Message;
  t: ReturnType<typeof useTranslations>;
}) {
  switch (message.content_type) {
    case 'text':
      return (
        <p className="text-sm break-words whitespace-pre-wrap">
          {message.content_text}
        </p>
      );

    case 'image':
      return (
        <div>
          {message.media_url ? (
            <MediaImage
              url={message.media_url}
              alt={message.content_text || t('photo')}
            />
          ) : (
            <MediaUnavailable label={t('photo')} t={t} />
          )}
          {message.content_text && (
            <p className="mt-1 text-sm break-words whitespace-pre-wrap">
              {message.content_text}
            </p>
          )}
        </div>
      );

    case 'video':
      return (
        <div>
          {message.media_url ? (
            <video
              src={message.media_url}
              controls
              className="max-h-64 max-w-60 rounded-lg"
            />
          ) : (
            <MediaUnavailable label={t('video')} t={t} />
          )}
          {message.content_text && (
            <p className="mt-1 text-sm break-words whitespace-pre-wrap">
              {message.content_text}
            </p>
          )}
        </div>
      );

    case 'audio':
      return (
        <div>
          {message.media_url ? (
            <audio src={message.media_url} controls className="max-w-60" />
          ) : (
            <MediaUnavailable label={t('audio')} t={t} />
          )}
        </div>
      );

    case 'document':
      if (!message.media_url) {
        return (
          <MediaUnavailable
            label={message.content_text || t('document')}
            t={t}
          />
        );
      }
      return (
        <DocumentAttachment
          url={message.media_url}
          label={message.content_text || t('document')}
        />
      );

    case 'template':
      return (
        <div>
          <span className="bg-primary/20 text-primary mb-1 inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium">
            <LayoutTemplate className="h-3 w-3" />
            {t('template')}
          </span>
          {message.content_text && (
            <p className="mt-1 text-sm break-words whitespace-pre-wrap">
              {message.content_text}
            </p>
          )}
        </div>
      );

    case 'location':
      return (
        <div className="flex items-center gap-2 text-sm">
          <MapPin className="text-muted-foreground h-4 w-4 shrink-0" />
          <span>{message.content_text || t('locationShared')}</span>
        </div>
      );

    case 'interactive': {
      // Three cases share content_type='interactive':
      //  - OUTBOUND with payload (composer / automation / Flow send after
      //    migration 035): render the buttons/list as they appear on the phone.
      //  - INBOUND tap (customer chose an option, sender_type='customer'):
      //    no payload; show the tapped option's title with a reply affordance
      //    so agents can tell it's a tap, not the customer typing.
      //  - OUTBOUND with NO payload (legacy bot/Flow sends from before
      //    migration 035 backfilled the column): show the body text plainly —
      //    it is our own message, NOT a customer tap.
      if (message.interactive_payload) {
        return <InteractivePreview payload={message.interactive_payload} />;
      }
      if (message.sender_type === 'customer') {
        return (
          <div className="flex flex-col gap-0.5">
            <span className="text-muted-foreground inline-flex items-center gap-1 text-[10px] font-medium tracking-wide uppercase">
              <CornerDownLeft className="h-3 w-3" />
              {t('buttonReply')}
            </span>
            <p className="text-sm break-words whitespace-pre-wrap">
              {message.content_text || t('interactiveReply')}
            </p>
          </div>
        );
      }
      return (
        <p className="text-sm break-words whitespace-pre-wrap">
          {message.content_text || t('interactiveReply')}
        </p>
      );
    }

    default:
      return (
        <p className="text-sm break-words whitespace-pre-wrap">
          {message.content_text || t('unsupported')}
        </p>
      );
  }
}

export function MessageBubble({
  message,
  author,
  reply,
  ad,
  reactions,
  currentUserId,
  onToggleReaction,
  onRetry,
  onEdit,
  onDiscard,
}: MessageBubbleProps) {
  const t = useTranslations('Inbox.bubble');
  const format = useFormatter();

  const isAgent =
    message.sender_type === 'agent' || message.sender_type === 'bot';
  const time = format.dateTime(new Date(message.created_at), CLOCK);

  if (message.content_type === 'call') {
    const outcome = message.call_outcome || 'missed';
    const duration = message.call_duration_seconds;
    const formattedDuration = duration
      ? `${Math.floor(duration / 60)}:${duration % 60 < 10 ? '0' : ''}${duration % 60}`
      : null;

    const isMissed = outcome === 'missed';

    const handleFocusComposer = () => {
      const textarea = document.querySelector<HTMLTextAreaElement>(
        '[data-composer-input]'
      );
      if (textarea) {
        textarea.focus();
      }
    };

    return (
      <div className="my-2 flex w-full flex-col items-center">
        <div className="bg-muted/60 text-muted-foreground border-border/40 inline-flex items-center gap-2 rounded-full border px-3.5 py-1 text-xs shadow-xs">
          {isMissed ? (
            <PhoneMissed className="text-destructive h-3.5 w-3.5 shrink-0" />
          ) : outcome === 'accepted' ? (
            <Phone className="text-success h-3.5 w-3.5 shrink-0" />
          ) : (
            <PhoneOff className="text-muted-foreground h-3.5 w-3.5 shrink-0" />
          )}

          <span className={cn('font-medium', isMissed && 'text-destructive')}>
            {isMissed
              ? t('callMissed')
              : outcome === 'accepted'
                ? `${t('callAccepted')}${formattedDuration ? ` · ${formattedDuration}` : ''}`
                : outcome === 'rejected'
                  ? t('callRejected')
                  : t('callFailed')}
          </span>

          <span className="text-[10px]">{time}</span>

          {isMissed && (
            <button
              type="button"
              onClick={handleFocusComposer}
              className="text-primary ml-1 text-[11px] font-semibold underline underline-offset-2"
            >
              {t('callRespond')}
            </button>
          )}
        </div>
      </div>
    );
  }

  // Row alignment + width cap are owned by <MessageActions> so its hover
  // group matches the bubble's content area, not the full row.
  return (
    <div className={cn('flex flex-col', isAgent ? 'items-end' : 'items-start')}>
      {ad && <MessageAd ad={ad} id={`ad-${message.id}`} />}
      <div
        className={cn(
          'relative rounded-2xl px-3 py-2',
          isAgent
            ? // On mobile the account accent tints the bubble instead of
              // filling it. Content inside uses --primary-foreground, so
              // pointing that at the normal text colour keeps it legible.
              'bg-primary text-primary-foreground max-lg:bg-primary-soft rounded-br-md max-lg:[--primary-foreground:var(--foreground)]'
            : 'bg-muted text-foreground rounded-bl-md',
          'max-lg:rounded-[10px]',
          isAgent ? 'max-lg:rounded-br-[3px]' : 'max-lg:rounded-bl-[3px]'
        )}
      >
        {author && (
          <span id={`author-${message.id}`} className="sr-only">
            {author}:{' '}
          </span>
        )}
        <div id={`content-${message.id}`}>
          {reply && (
            <ReplyQuote
              authorLabel={reply.authorLabel}
              preview={reply.preview}
              onPrimary={isAgent}
            />
          )}
          <MessageContent message={message} t={t} />
        </div>
        <div
          className={cn(
            'mt-1 flex items-center gap-1',
            isAgent ? 'justify-end' : 'justify-start max-lg:justify-end'
          )}
        >
          {/* AI badge — only on replies the auto-reply bot generated
              (always outbound, so it sits on the primary fill). Lets
              agents tell an AI reply from their own / a Flow's at a
              glance. */}
          {message.ai_generated && (
            <span
              className="text-primary-foreground max-lg:text-primary inline-flex items-center gap-0.5 rounded-full border border-current px-1.5 py-px text-[9px] leading-none font-semibold tracking-wide uppercase max-lg:border-0 max-lg:px-0 max-lg:text-[10px]"
              title={t('aiBadgeTitle')}
            >
              <Sparkles className="h-2.5 w-2.5" />
              {t('aiBadge')}
            </span>
          )}
          <span
            className={cn(
              'text-[10px]',
              // Outbound bubbles sit on the primary fill, so the
              // timestamp must read against that (not the neutral
              // foreground) — otherwise it goes low-contrast in light
              // mode. Inbound bubbles use the muted surface.
              isAgent ? 'text-primary-foreground' : 'text-muted-foreground'
            )}
          >
            {time}
          </span>
          {isAgent && <StatusIcon message={message} t={t} />}
        </div>
      </div>
      {isAgent && message.status === 'failed' && (
        <SendFailure
          message={message}
          t={t}
          onRetry={onRetry}
          onEdit={onEdit}
          onDiscard={onDiscard}
        />
      )}
      {reactions && reactions.length > 0 && onToggleReaction && (
        <MessageReactions
          reactions={reactions}
          currentUserId={currentUserId}
          onToggle={onToggleReaction}
        />
      )}
    </div>
  );
}
