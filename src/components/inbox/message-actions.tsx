"use client";

import { useRef, useState, type ReactNode } from "react";
import { Menu } from "@base-ui/react/menu";
import { CornerUpLeft, Copy, SmilePlus } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { ActionSheet, SheetItem } from "@/components/layout/mobile-sheet";
import type { Message } from "@/types";
import { useTranslations } from "next-intl";
import { useLongPress } from "./use-long-press";

// WhatsApp's own quick-reaction bar starts with these six. Picking the same
// set keeps the affordance familiar without pulling in a 300KB emoji library.
const QUICK_EMOJIS = ["👍", "❤️", "😂", "😮", "😢", "🙏"];

interface MessageActionsProps {
  message: Message;
  onReply: () => void;
  onReact: (emoji: string) => void;
  /** Author avatar, mobile only. */
  avatar?: ReactNode;
  /** The one message Tab stops at; arrow keys reach the others. */
  tabStop?: boolean;
  /** Read when the message gets the focus. */
  labelledBy?: string;
  children: ReactNode;
}

const TOOL =
  "flex size-6 items-center justify-center rounded-full text-popover-foreground hover:bg-muted hover:text-foreground";

/**
 * Hover/long-press toolbar wrapper around a `<MessageBubble>`. The bubble
 * itself stays a pure presenter — this component owns the action surface so
 * the bubble's render path is unaffected when the toolbar isn't visible.
 */
export function MessageActions({
  message,
  onReply,
  onReact,
  avatar,
  tabStop,
  labelledBy,
  children,
}: MessageActionsProps) {
  const t = useTranslations("Inbox.actions");

  // Right click pins the toolbar open until the user interacts elsewhere.
  const [pinned, setPinned] = useState(false);
  // Touch has no hover: holding the message opens a sheet. Null until the
  // first time, so a long thread does not mount one per message.
  const [sheetOpen, setSheetOpen] = useState<boolean | null>(null);
  const byTouch = useRef(false);
  const longPress = useLongPress(() => setSheetOpen(true));
  const [pickerOpen, setPickerOpen] = useState(false);

  // Only what comes in while the chat is open, or was just sent from here.
  // The stored row that replaces a sent one must not enter a second time.
  const [arrived] = useState(
    () =>
      message.id.startsWith("temp-") ||
      (message.sender_type !== "agent" &&
        Date.now() - Date.parse(message.created_at) < 5000),
  );

  const isAgent =
    message.sender_type === "agent" || message.sender_type === "bot";

  const handleContextMenu = (e: React.MouseEvent) => {
    // ...except over media. This handler sits on the whole row, so
    // suppressing the native menu here also killed "Save image as" on
    // every photo in the thread. Media elements keep the browser menu;
    // the toolbar still works everywhere else in the bubble.
    if (e.target instanceof Element && e.target.closest("img, video, audio")) {
      return;
    }
    e.preventDefault();
    // Android fires this on a long press as well, and the sheet is on it.
    if (byTouch.current) setSheetOpen(true);
    else setPinned(true);
  };

  const handleCopy = async () => {
    const text = message.content_text ?? "";
    if (!text) {
      toast.error(t("nothingToCopy"));
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      toast.success(t("copied"));
    } catch {
      toast.error(t("copyFailed"));
    }
    setPinned(false);
  };

  const handlePickEmoji = (emoji: string) => {
    onReact(emoji);
    setPickerOpen(false);
    setPinned(false);
  };

  const handleReply = () => {
    onReply();
    setPinned(false);
  };

  // Row alignment lives here (not in MessageBubble) so the `group/actions`
  // hover region matches the bubble's content width — hovering empty space
  // in the row no longer reveals the toolbar.
  return (
    <div
      data-message-id={message.id}
      role="article"
      aria-labelledby={labelledBy}
      tabIndex={tabStop ? 0 : -1}
      className={cn(
        "group/row flex w-full rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring",
        arrived && "motion-message",
        isAgent ? "justify-end" : "justify-start",
        avatar && "max-lg:items-end max-lg:gap-1.5",
      )}
      onContextMenu={handleContextMenu}
      onBlur={() => setPinned(false)}
    >
      {avatar && !isAgent && <div className="lg:hidden">{avatar}</div>}
      {/* `min-w-0` lets this flex child actually respect the 75% cap.
       *  Default `min-width: auto` lets content (a long quote preview,
       *  an unbroken URL) push past the cap and shove the row past
       *  100%, which used to bleed across into the contact-sidebar
       *  area. See issue #165. */}
      <div
        {...longPress}
        onPointerDown={(event) => {
          byTouch.current = event.pointerType !== "mouse";
          longPress.onPointerDown(event);
        }}
        className="group/actions relative min-w-0 max-w-[75%] [-webkit-touch-callout:none] pointer-coarse:select-none"
      >
        {children}
      {/* Hidden means out of reach too: an invisible button still takes taps. */}
      <div
        role="toolbar"
        aria-label={t("toolbar")}
        data-message-toolbar
        data-open={pinned || pickerOpen ? "true" : undefined}
        className={cn(
          "absolute -top-4 z-10 flex h-8 items-center gap-1 rounded-full border border-border bg-popover/95 px-1 shadow-md backdrop-blur-sm transition-opacity",
          "pointer-events-none opacity-0",
          "group-hover/actions:pointer-events-auto group-hover/actions:opacity-100",
          "group-focus-within/actions:pointer-events-auto group-focus-within/actions:opacity-100",
          "group-focus-visible/row:pointer-events-auto group-focus-visible/row:opacity-100",
          "data-[open=true]:pointer-events-auto data-[open=true]:opacity-100",
          isAgent ? "right-3" : "left-3",
        )}
      >
        <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
          <PopoverTrigger
            tabIndex={-1}
            className={TOOL}
            aria-label={t("react")}
          >
            <SmilePlus className="h-3.5 w-3.5" />
          </PopoverTrigger>
          <PopoverContent
            className="flex w-auto flex-row gap-1 p-1.5"
            sideOffset={6}
          >
            {QUICK_EMOJIS.map((e) => (
              <button
                key={e}
                type="button"
                onClick={() => handlePickEmoji(e)}
                className="flex h-8 w-8 items-center justify-center rounded-full text-lg leading-none transition-transform hover:scale-125 hover:bg-muted"
                aria-label={t("reactWith", { emoji: e })}
              >
                {e}
              </button>
            ))}
          </PopoverContent>
        </Popover>
        <button
          type="button"
          tabIndex={-1}
          onClick={handleReply}
          className={TOOL}
          aria-label={t("reply")}
        >
          <CornerUpLeft className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          tabIndex={-1}
          onClick={handleCopy}
          className={TOOL}
          aria-label={t("copyText")}
        >
          <Copy className="h-3.5 w-3.5" />
        </button>
      </div>
      </div>
      {avatar && isAgent && <div className="lg:hidden">{avatar}</div>}
      {sheetOpen !== null && (
        <ActionSheet title={t("toolbar")} open={sheetOpen} onOpenChange={setSheetOpen}>
          <div role="group" aria-label={t("react")} className="flex justify-between border-b pb-2">
            {QUICK_EMOJIS.map((emoji) => (
              <Menu.Item
                key={emoji}
                onClick={() => onReact(emoji)}
                aria-label={t("reactWith", { emoji })}
                className="data-highlighted:bg-muted grid size-11 place-items-center rounded-full text-2xl outline-none select-none"
              >
                {emoji}
              </Menu.Item>
            ))}
          </div>
          <SheetItem icon={CornerUpLeft} onClick={onReply}>{t("reply")}</SheetItem>
          <SheetItem icon={Copy} onClick={() => void handleCopy()}>{t("copyText")}</SheetItem>
        </ActionSheet>
      )}
    </div>
  );
}
