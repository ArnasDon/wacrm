"use client";

import { useState, useEffect } from "react";
import { cn } from "@/lib/utils";
import type { Message, MessageReaction } from "@/types";
import { createClient } from "@/lib/supabase/client";
import {
  Clock,
  Check,
  CheckCheck,
  XCircle,
  FileText,
  MapPin,
  LayoutTemplate,
  ImageOff,
  CornerDownLeft,
  ZoomIn,
  ZoomOut,
  Download,
  X,
} from "lucide-react";
import { format } from "date-fns";
import { ReplyQuote } from "./reply-quote";
import { MessageReactions } from "./message-reactions";
import { getOrFetchLocalMedia } from "@/lib/storage/local-media-cache";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";

interface MessageBubbleProps {
  message: Message;
  /** Pre-computed quote info for messages that reply to another. */
  reply?: { authorLabel: string; preview: string } | null;
  reactions?: MessageReaction[];
  currentUserId?: string;
  onToggleReaction?: (emoji: string) => void;
}

function StatusIcon({ status, errorMessage }: { status: Message["status"]; errorMessage?: string }) {
  switch (status) {
    case "sending":
      return <Clock className="h-3 w-3 text-muted-foreground" />;
    case "sent":
      return <Check className="h-3 w-3 text-muted-foreground" />;
    case "delivered":
      return <CheckCheck className="h-3 w-3 text-muted-foreground" />;
    case "read":
      return <CheckCheck className="h-3 w-3 text-blue-400" />;
    case "failed":
      if (errorMessage) {
        return (
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  className="focus:outline-none cursor-help shrink-0 flex items-center justify-center p-0 border-0 bg-transparent"
                />
              }
            >
              <XCircle className="h-3 w-3 text-red-500 hover:text-red-600 transition-colors shrink-0" />
            </TooltipTrigger>
            <TooltipContent side="top" className="max-w-xs text-left bg-red-600 text-white font-medium p-2 text-xs rounded-md shadow-lg border border-red-700">
              {errorMessage}
            </TooltipContent>
          </Tooltip>
        );
      }
      return <XCircle className="h-3 w-3 text-red-400 shrink-0" />;
    default:
      return null;
  }
}

function MediaUnavailable({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-2 rounded-lg bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
      <ImageOff className="h-4 w-4 shrink-0 text-muted-foreground" />
      <span>{label} unavailable</span>
    </div>
  );
}

function MediaImage({
  url,
  alt,
  caption,
}: {
  url: string;
  alt: string;
  caption?: string;
}) {
  const isProxyUrl = url.startsWith("/api/whatsapp/media/");
  const [proxyState, setProxyState] = useState<{
    url: string;
    blobUrl: string | null;
    error: boolean;
  } | null>(null);
  const [imgErrorUrl, setImgErrorUrl] = useState<string | null>(null);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    if (!isProxyUrl || !url) return;

    let cancelled = false;
    let objectUrl: string | null = null;

    (async () => {
      try {
        const blob = await getOrFetchLocalMedia(url);
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setProxyState({ url, blobUrl: objectUrl, error: false });
      } catch {
        if (!cancelled) {
          setProxyState({ url, blobUrl: null, error: true });
        }
      }
    })();

    return () => {
      cancelled = true;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [isProxyUrl, url]);

  const loading = isProxyUrl && !!url && proxyState?.url !== url;
  const error =
    !url ||
    imgErrorUrl === url ||
    (isProxyUrl && proxyState?.url === url && proxyState.error);
  const src = isProxyUrl
    ? proxyState?.url === url
      ? proxyState.blobUrl
      : null
    : url;

  if (error) {
    return (
      <div className="flex h-48 w-64 max-w-full items-center justify-center rounded-lg bg-muted">
        <ImageOff className="h-8 w-8 text-muted-foreground" />
      </div>
    );
  }

  if (loading || !src) {
    return (
      <div className="flex h-48 w-64 max-w-full items-center justify-center rounded-lg bg-muted">
        <div className="h-5 w-5 animate-spin rounded-full border-2 border-primary border-t-transparent" />
      </div>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setLightboxOpen(true)}
        aria-label={`View ${alt} full size`}
        className="group/img relative block max-w-full cursor-zoom-in overflow-hidden rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src}
          alt={alt}
          className="block h-auto max-h-[min(65vh,520px)] w-auto max-w-[min(100%,380px)] rounded-lg object-contain"
          onError={() => setImgErrorUrl(url)}
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute right-2 bottom-2 flex items-center justify-center rounded-md bg-black/60 p-1.5 text-white opacity-0 transition-opacity group-hover/img:opacity-100 group-focus-visible/img:opacity-100"
        >
          <ZoomIn className="h-3.5 w-3.5" />
        </span>
      </button>

      <Dialog
        open={lightboxOpen}
        onOpenChange={(open) => {
          setLightboxOpen(open);
          if (!open) setZoomed(false);
        }}
      >
        <DialogContent
          showCloseButton={false}
          className="flex max-h-[92vh] w-[min(95vw,1000px)] max-w-[95vw] flex-col gap-0 overflow-hidden border-border bg-popover p-0 text-popover-foreground sm:max-w-[min(92vw,1000px)]"
        >
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-4 py-2.5">
            <DialogTitle className="truncate text-sm font-medium">
              {alt}
            </DialogTitle>
            <div className="flex shrink-0 items-center gap-1">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setZoomed((z) => !z)}
                aria-label={zoomed ? "Fit image to screen" : "View actual size"}
                className="h-8 gap-1.5 px-2.5 text-xs"
              >
                {zoomed ? (
                  <>
                    <ZoomOut className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Fit</span>
                  </>
                ) : (
                  <>
                    <ZoomIn className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Actual size</span>
                  </>
                )}
              </Button>
              <a
                href={src}
                download="image"
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Download image"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-popover-foreground transition-colors hover:bg-muted"
              >
                <Download className="h-4 w-4" />
              </a>
              <DialogClose
                render={
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Close image preview"
                  />
                }
              >
                <X className="h-4 w-4" />
              </DialogClose>
            </div>
          </div>

          <div
            className={cn(
              "min-h-0 flex-1 overflow-auto bg-black/5 p-3 dark:bg-black/40 sm:p-4",
              !zoomed && "flex items-center justify-center",
            )}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={src}
              alt={alt}
              onClick={() => setZoomed((z) => !z)}
              className={cn(
                "rounded object-contain",
                zoomed
                  ? "mx-auto block h-auto w-auto max-w-none cursor-zoom-out"
                  : "max-h-[calc(92vh-7rem)] max-w-full h-auto w-auto cursor-zoom-in",
              )}
            />
          </div>

          {caption && (
            <div className="shrink-0 border-t border-border px-4 py-2.5 text-xs whitespace-pre-wrap break-words text-muted-foreground">
              {caption}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function TemplateMessageContent({ message }: { message: Message }) {
  const [buttons, setButtons] = useState<any[] | null>(null);

  useEffect(() => {
    if (!message.template_name) return;
    
    let active = true;
    const fetchTemplateButtons = async () => {
      try {
        const supabase = createClient();
        const { data } = await supabase
          .from("message_templates")
          .select("buttons")
          .eq("name", message.template_name)
          .maybeSingle();

        if (active && data && data.buttons) {
          setButtons(data.buttons);
        }
      } catch (err) {
        console.error("Error fetching template buttons:", err);
      }
    };

    fetchTemplateButtons();
    return () => {
      active = false;
    };
  }, [message.template_name]);

  return (
    <div className="flex flex-col gap-2">
      <span className="mb-1 inline-flex items-center gap-1 rounded bg-primary/20 px-1.5 py-0.5 text-[10px] font-medium text-primary w-fit">
        <LayoutTemplate className="h-3 w-3" />
        Template
      </span>
      {message.media_url && (
        <div className="mt-1">
          <MediaImage url={message.media_url} alt="Template header image" />
        </div>
      )}
      {message.content_text && (
        <p className="mt-1 whitespace-pre-wrap break-words text-sm">
          {message.content_text}
        </p>
      )}
      {buttons && buttons.length > 0 && (
        <div className="mt-2 flex flex-col gap-1 border-t border-muted-foreground/10 pt-2 w-full">
          {buttons.map((btn, idx) => {
            const btnClass = "flex items-center justify-center gap-2 w-full py-1.5 text-xs font-semibold text-[#00a884] dark:text-[#53bdeb] hover:bg-black/5 dark:hover:bg-white/5 transition-colors text-center border-t border-muted-foreground/5 first:border-t-0";
            if (btn.type === "URL") {
              return (
                <a
                  key={idx}
                  href={btn.url || "#"}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={btnClass}
                >
                  🔗 {btn.text}
                </a>
              );
            }
            if (btn.type === "PHONE_NUMBER") {
              return (
                <a
                  key={idx}
                  href={`tel:${btn.phone_number || ""}`}
                  className={btnClass}
                >
                  📞 {btn.text}
                </a>
              );
            }
            return (
              <button
                key={idx}
                disabled
                className="flex items-center justify-center gap-2 w-full py-1.5 text-xs font-semibold text-muted-foreground/50 cursor-not-allowed text-center border-t border-muted-foreground/5 first:border-t-0"
              >
                {btn.text}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function MessageContent({ message }: { message: Message }) {
  switch (message.content_type) {
    case "text":
      return (
        <p className="whitespace-pre-wrap break-words text-sm">
          {message.content_text}
        </p>
      );

    case "image":
      return (
        <div>
          {message.media_url ? (
            <MediaImage
              url={message.media_url}
              alt="Shared image"
              caption={message.content_text || undefined}
            />
          ) : (
            <MediaUnavailable label="Image" />
          )}
          {message.content_text && (
            <p className="mt-1 whitespace-pre-wrap break-words text-sm">
              {message.content_text}
            </p>
          )}
        </div>
      );

    case "video":
      return (
        <div>
          {message.media_url ? (
            <video
              src={message.media_url}
              controls
              className="max-h-64 max-w-60 rounded-lg"
            />
          ) : (
            <MediaUnavailable label="Video" />
          )}
          {message.content_text && (
            <p className="mt-1 whitespace-pre-wrap break-words text-sm">
              {message.content_text}
            </p>
          )}
        </div>
      );

    case "audio":
      return (
        <div>
          {message.media_url ? (
            <audio src={message.media_url} controls className="max-w-60" />
          ) : (
            <MediaUnavailable label="Audio" />
          )}
        </div>
      );

    case "document":
      if (!message.media_url) {
        return <MediaUnavailable label={message.content_text || "Document"} />;
      }
      return (
        <a
          href={message.media_url}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center gap-2 rounded-lg bg-muted/50 px-3 py-2 text-sm hover:bg-muted"
        >
          <FileText className="h-5 w-5 shrink-0 text-muted-foreground" />
          <span className="truncate">
            {message.content_text || "Document"}
          </span>
        </a>
      );

    case "template":
      return <TemplateMessageContent message={message} />;

    case "location":
      return (
        <div className="flex items-center gap-2 text-sm">
          <MapPin className="h-4 w-4 shrink-0 text-muted-foreground" />
          <span>{message.content_text || "Location shared"}</span>
        </div>
      );

    case "interactive": {
      // Customer tapped a reply button or list row on a message the bot
      // sent. We show the tapped option's title (already in content_text,
      // set by parseMessageContent in the webhook) with a small affordance
      // so agents reading the inbox can tell at a glance that this is a
      // tap rather than the customer typing the same words.
      return (
        <div className="flex flex-col gap-0.5">
          <span className="inline-flex items-center gap-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
            <CornerDownLeft className="h-3 w-3" />
            Button reply
          </span>
          <p className="whitespace-pre-wrap break-words text-sm">
            {message.content_text || "[Interactive reply]"}
          </p>
        </div>
      );
    }

    default:
      return (
        <p className="whitespace-pre-wrap break-words text-sm">
          {message.content_text || "[Unsupported message type]"}
        </p>
      );
  }
}

export function MessageBubble({
  message,
  reply,
  reactions,
  currentUserId,
  onToggleReaction,
}: MessageBubbleProps) {
  const isAgent = message.sender_type === "agent" || message.sender_type === "bot";
  const time = format(new Date(message.created_at), "HH:mm");

  // Row alignment + width cap are owned by <MessageActions> so its hover
  // group matches the bubble's content area, not the full row.
  return (
    <div
      className={cn(
        "flex flex-col",
        isAgent ? "items-end" : "items-start",
      )}
    >
      <div
        className={cn(
          "relative rounded-2xl px-3 py-1.5 shadow-[0_1px_0.5px_rgba(11,20,26,.13)] w-fit max-w-full",
          isAgent
            ? "rounded-tr-none bg-[#d9fdd3] dark:bg-[#005c4b] text-[#111b21] dark:text-[#e9edef]"
            : "rounded-tl-none bg-[#ffffff] dark:bg-[#202c33] text-[#111b21] dark:text-[#e9edef]",
        )}
      >
        {reply && (
          <ReplyQuote
            authorLabel={reply.authorLabel}
            preview={reply.preview}
            onPrimary={isAgent}
          />
        )}
        <MessageContent message={message} />
        <div
          className={cn(
            "mt-1 flex items-center gap-1",
            isAgent ? "justify-end" : "justify-start",
          )}
        >
          <span
            className={cn(
              "text-[10px] text-[#667781] dark:text-[#8696a0]",
            )}
          >
            {time}
          </span>
          {isAgent && <StatusIcon status={message.status} errorMessage={message.error_message} />}
        </div>
      </div>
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
