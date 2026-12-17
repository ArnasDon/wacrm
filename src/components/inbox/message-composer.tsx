"use client";

import {
  useState,
  useRef,
  useCallback,
  useEffect,
  useLayoutEffect,
  KeyboardEvent,
  type ReactNode,
} from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import {
  Send,
  LayoutTemplate,
  Paperclip,
  Image as ImageIcon,
  Video,
  FileText,
  Mic,
  Phone,
  Square,
  X,
  Loader2,
  Sparkles,
  Plus,
  Camera,
  ChevronDown,
  StickyNote,
  MessageSquareDashed,
  Zap,
  Smile,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { GatedButton } from "@/components/ui/gated-button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useCan } from "@/hooks/use-can";
import { useMediaQuery } from "@/hooks/use-media-query";
import { ActionSheet, MOBILE_DIALOG_SHEET, SheetItem } from "@/components/layout/mobile-sheet";
import { useBackToClose } from "@/lib/inbox/back-layers";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import {
  uploadAccountMedia,
  deleteAccountMedia,
  MEDIA_MAX_BYTES_BY_KIND,
} from "@/lib/storage/upload-media";
import { createClient } from "@/lib/supabase/client";
import { shrinkImage } from "@/lib/media/shrink-image";
import { ReplyQuote } from "./reply-quote";
import { useTranslations } from "next-intl";
import { useRouteError } from "@/lib/i18n/use-route-error";
import { interactiveErrorCode } from "@/components/interactive/interactive-errors";
import {
  InteractiveBuilder,
  blankButtonsPayload,
} from "@/components/interactive/interactive-builder";
import { validateInteractivePayload } from "@/lib/whatsapp/interactive";
import type { InteractiveMessagePayload, QuickReply } from "@/types";
import { QuickReplyPicker } from "./quick-reply-picker";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

const ComposerEmojiPicker = dynamic(() => import("./composer-emoji-picker"), {
  ssr: false,
});

/** Media content types an agent can send from the composer. */
export type ComposerMediaKind = "image" | "video" | "document" | "audio";

/** Supabase Storage bucket holding agent-sent chat attachments (migration 023). */
export const CHAT_MEDIA_BUCKET = "chat-media";

/** Meta caps media captions at 1024 chars. Enforced here and in the send route. */
const MEDIA_CAPTION_MAX = 1024;

/** Hard cap on a single voice recording so it can't blow the upload/
 *  transcode limits — auto-stops the recorder when reached. */
const MAX_RECORDING_SECONDS = 5 * 60;

export interface SendMediaPayload {
  kind: ComposerMediaKind;
  /** Public chat-media URL Meta fetches at send time. */
  mediaUrl: string;
  /** Storage object path — lets the caller GC the object if the send fails. */
  path: string;
  /** Optional caption (image/video/document only). */
  caption?: string;
  /** Original file name — surfaced to the recipient for documents. */
  filename?: string;
  replyToId?: string;
}

interface ReplyDraft {
  /** Internal UUID of the message being replied to — sent back through onSend. */
  id: string;
  authorLabel: string;
  preview: string;
}

// Mirrors the chat-media bucket's allowed_mime_types (migration 023) for
// the file picker so unsupported files are rejected before upload rather
// than failing with a confusing Storage error. Audio has no picker — it's
// captured via the recorder.
const PICKER_ACCEPT: Record<"image" | "video" | "document", string> = {
  image: "image/png,image/jpeg,image/webp",
  video: "video/mp4,video/3gpp",
  document:
    "application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation,text/plain",
};

interface MediaDraft {
  kind: ComposerMediaKind;
  mediaUrl: string;
  /** Storage path — used to GC the object if the draft is discarded. */
  path: string;
  filename: string;
  caption: string;
}

interface MessageComposerProps {
  conversationId: string;
  loading?: boolean;
  writeAllowed?: boolean;
  /**
   * Saves an internal note about the contact; resolves false when it was
   * not stored. Omit it when the role cannot write contact notes.
   */
  onSaveNote?: (text: string) => Promise<boolean>;
  draftText?: string;
  onDraftChange?: (text: string) => void;
  sessionExpired: boolean;
  /** What is left of the 24-hour window, always in sight of who writes. */
  sessionTimer?: ReactNode;
  /** WhatsApp gave neither the number nor the id of who writes: there is no way to answer yet. */
  unreachable?: boolean;
  /** This person's new messages go to the chat of this other contact. */
  continuesIn?: string | null;
  onSend: (text: string, replyToId?: string) => void;
  onSendMedia: (payload: SendMediaPayload) => void;
  onSendInteractive: (
    payload: InteractiveMessagePayload,
    replyToId?: string,
  ) => void;
  onOpenTemplates: () => void;
  replyTo?: ReplyDraft | null;
  onClearReply?: () => void;
}

const REACH_HINT = "composer-reach-hint";
const REACH_HINT_STYLE = "text-warning bg-warning/10 mb-1.5 rounded-lg px-3 py-1.5 text-xs";

/** The person has another chat, where their new messages go. */
function ContinuesInHint({ contactId }: { contactId: string }) {
  const t = useTranslations("Inbox.composer");
  const [chatId, setChatId] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void createClient().from("conversations").select("id").eq("contact_id", contactId)
      .order("created_at").limit(1).abortSignal(controller.signal).maybeSingle()
      .then(({ data }) => { if (!controller.signal.aborted) setChatId(data?.id ?? null); });
    return () => controller.abort();
  }, [contactId]);
  return (
    <p id={REACH_HINT} className={REACH_HINT_STYLE}>
      {t("continuesInHint")}{" "}
      {chatId && <Link href={`/inbox/${chatId}`} className="font-medium underline underline-offset-2">{t("continuesInOpen")}</Link>}
    </p>
  );
}

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

/** Worker that encodes mic input to Ogg/Opus entirely in the browser
 *  (vendored from opus-recorder into /public). Recording client-side in a
 *  Meta-accepted format means no server ffmpeg / transcode step. */
const OPUS_ENCODER_PATH = "/opus/encoderWorker.min.js";

const COMPACT_COMPOSER_QUERY = "(max-width: 39.99rem)";
const MOBILE_INBOX_QUERY = "(max-width: 63.99rem)";
const DESKTOP_EMOJI_QUERY = "(min-width: 64rem) and (pointer: fine)";

type VoiceRecorder = import("opus-recorder").default;

/**
 * Ends a take and frees what it holds. `stop()` flushes the encoder and
 * releases the microphone but leaves its AudioContext open, and iOS only
 * allows a handful per page: without `close()` recording stops working
 * after a few notes.
 */
async function releaseRecorder(recorder: VoiceRecorder | null) {
  if (!recorder) return;
  try {
    await recorder.stop();
    await recorder.close();
  } catch {
    // A recorder that never finished starting has nothing left to free.
  }
}

export function MessageComposer({
  conversationId,
  loading = false,
  writeAllowed,
  onSaveNote,
  draftText,
  onDraftChange,
  sessionExpired,
  sessionTimer,
  unreachable = false,
  continuesIn = null,
  onSend,
  onSendMedia,
  onSendInteractive,
  onOpenTemplates,
  replyTo,
  onClearReply,
}: MessageComposerProps) {
  const t = useTranslations("Inbox.composer");
  const mobile = useTranslations("Mobile");
  const tInteractive = useTranslations("Interactive.errors");
  const routeError = useRouteError();
  const compact = useMediaQuery(COMPACT_COMPOSER_QUERY);
  const isMobile = useMediaQuery(MOBILE_INBOX_QUERY);
  const showEmojiButton = useMediaQuery(DESKTOP_EMOJI_QUERY);

  const [localText, setLocalText] = useState("");
  const text = draftText ?? localText;
  const setText = useCallback(
    (value: string | ((previous: string) => string)) => {
      const next = typeof value === "function" ? value(text) : value;
      if (onDraftChange) onDraftChange(next);
      else setLocalText(next);
    },
    [onDraftChange, text],
  );
  const [sending, setSending] = useState(false);
  // Internal notes have their own draft and their own save path. Sharing
  // the message draft would leave a private note one tap away from being
  // sent to the customer.
  const [composingNote, setComposingNote] = useState(false);
  const [noteText, setNoteText] = useState("");
  const [savingNote, setSavingNote] = useState(false);
  const noteMode = composingNote && isMobile && Boolean(onSaveNote);
  const [drafting, setDrafting] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const emojiSelectionRef = useRef<{ start: number; end: number; text: string } | null>(null);
  const emojiCaretRef = useRef<number | null>(null);
  const emojiPickedRef = useRef(false);

  // Interactive-message builder dialog + quick-reply picker.
  const [interactiveOpen, setInteractiveOpen] = useState(false);
  const [interactivePayload, setInteractivePayload] =
    useState<InteractiveMessagePayload>(blankButtonsPayload);
  const [savingQuickReply, setSavingQuickReply] = useState(false);
  const [quickReplyOpen, setQuickReplyOpen] = useState(false);
  useBackToClose(interactiveOpen, () => setInteractiveOpen(false));

  // Media attachment state. `draft` holds an uploaded-but-not-yet-sent
  // attachment; `busy` covers the upload/transcode window.
  const [draft, setDraft] = useState<MediaDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const documentInputRef = useRef<HTMLInputElement>(null);
  // Mirror of `draft` for the unmount cleanup, which can't read render
  // state. Kept in sync below so navigating away with a staged-but-unsent
  // attachment GCs the orphaned object.
  const draftRef = useRef<MediaDraft | null>(null);
  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);

  // Best-effort GC of a staged object the user never sent. Fire-and-forget.
  const removeStaged = useCallback((path: string | undefined) => {
    if (!path) return;
    void deleteAccountMedia(CHAT_MEDIA_BUCKET, path).catch(() => {});
  }, []);

  // Voice recording state. The recorder encodes Ogg/Opus in-browser
  // (opus-recorder) so there's no server-side transcode.
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const recorderRef = useRef<VoiceRecorder | null>(null);
  // Set while the permission prompt is up, when `recording` is still false.
  const startingRef = useRef(false);
  const cancelledRef = useRef(false);
  const mountedRef = useRef(true);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Viewers (read-only role) can browse the inbox but never send.
  // For solo users this is always true — single-owner accounts pass
  // every capability — so the disabled branch is a no-op there.
  const canSend = useCan("send-messages");
  const readOnly = !(writeAllowed ?? canSend);
  // Media (like free-form text) is only allowed inside the 24h window.
  const inputsDisabled = loading || readOnly || sessionExpired;

  if (emojiOpen && (!showEmojiButton || inputsDisabled || draft || recording)) {
    setEmojiOpen(false);
  }

  const handleEmojiOpenChange = (open: boolean) => {
    if (open) {
      const field = textareaRef.current;
      if (!field || inputsDisabled) return;
      emojiPickedRef.current = false;
      emojiSelectionRef.current = {
        start: field.selectionStart,
        end: field.selectionEnd,
        text: field.value,
      };
    }
    setEmojiOpen(open);
  };

  const handlePickEmoji = (emoji: string) => {
    if (inputsDisabled) return;
    const selection = emojiSelectionRef.current;
    const start = selection?.text === text ? selection.start : text.length;
    const end = selection?.text === text ? selection.end : text.length;

    emojiCaretRef.current = start + emoji.length;
    emojiPickedRef.current = true;
    setText(text.slice(0, start) + emoji + text.slice(end));
    setEmojiOpen(false);
  };

  useLayoutEffect(() => {
    const caret = emojiCaretRef.current;
    if (caret === null) return;
    emojiCaretRef.current = null;
    textareaRef.current?.setSelectionRange(caret, caret);
  }, [emojiOpen, text]);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  // Tear down any live recording + timer on unmount so a mid-record
  // navigation doesn't leak the mic, and GC a staged-but-unsent
  // attachment so it doesn't orphan in the bucket.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimer();
      cancelledRef.current = true;
      void releaseRecorder(recorderRef.current);
      removeStaged(draftRef.current?.path);
    };
  }, [clearTimer, removeStaged]);

  const adjustHeight = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    // Max 4 lines (~96px). `scrollHeight` leaves the border out: without it the
    // text never fits and an empty box shows a scrollbar.
    const border = el.offsetHeight - el.clientHeight;
    el.style.height = `${Math.min(el.scrollHeight + border, 96)}px`;
  }, []);

  // The text also changes from outside: a suggestion, a quick reply, a
  // message that comes back to be edited.
  useEffect(() => {
    adjustHeight();
  }, [noteMode, text, noteText, adjustHeight]);

  const toggleNote = useCallback(() => {
    setComposingNote((current) => !current);
    textareaRef.current?.focus();
  }, []);

  const handleSaveNote = useCallback(async () => {
    const note = noteText.trim();
    if (!note || savingNote || !onSaveNote) return;
    setSavingNote(true);
    try {
      if (await onSaveNote(note)) {
        // Keep anything typed while the request was in flight.
        setNoteText((current) => (current.trim() === note ? "" : current));
      }
    } finally {
      setSavingNote(false);
    }
  }, [noteText, savingNote, onSaveNote]);

  const handleSend = useCallback(async () => {
    const trimmed = text.trim();
    if (!trimmed || sending || inputsDisabled) return;

    setSending(true);
    try {
      onSend(trimmed, replyTo?.id);
      setText("");
    } finally {
      setSending(false);
    }
  }, [text, sending, inputsDisabled, onSend, replyTo?.id, setText]);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        if (noteMode) void handleSaveNote();
        else void handleSend();
      }
    },
    [handleSend, handleSaveNote, noteMode],
  );

  const handleChange = useCallback(
    (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      if (noteMode) setNoteText(e.target.value);
      else setText(e.target.value);
    },
    [noteMode, setText],
  );

  // Ask the AI assistant for a suggested reply and drop it into the
  // composer for the agent to edit + send. Read-only server-side —
  // nothing is sent until the agent hits Send.
  const handleDraft = useCallback(async () => {
    if (drafting || inputsDisabled) return;
    setDrafting(true);
    try {
      const res = await fetch("/api/ai/draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversation_id: conversationId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data.code === "ai_not_configured") {
          toast.error(t("aiNotConfigured"));
        } else {
          toast.error(routeError(res, data));
        }
        return;
      }
      const draftText = typeof data.draft === "string" ? data.draft.trim() : "";
      if (!draftText) {
        toast.error(t("draftEmpty"));
        return;
      }
      if (!mountedRef.current) return;
      setText(draftText);
      // Drop the cursor at the end so the agent can tweak immediately.
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (el) {
          el.focus();
          el.setSelectionRange(el.value.length, el.value.length);
        }
      });
    } catch {
      toast.error(t("draftFailed"));
    } finally {
      setDrafting(false);
    }
  }, [drafting, inputsDisabled, conversationId, setText, t, routeError]);

  // ---- Interactive message + quick replies --------------------------

  const openInteractiveBuilder = useCallback(
    (seed?: InteractiveMessagePayload) => {
      setInteractivePayload(seed ?? blankButtonsPayload());
      setInteractiveOpen(true);
    },
    [],
  );

  const sendInteractive = useCallback(() => {
    if (inputsDisabled) return;
    const result = validateInteractivePayload(interactivePayload);
    if (!result.ok) {
      const { code, limit = 0 } = interactiveErrorCode(result.error);
      toast.error(tInteractive(code, { limit }));
      return;
    }
    onSendInteractive(interactivePayload, replyTo?.id);
    setInteractiveOpen(false);
    onClearReply?.();
  }, [
    inputsDisabled,
    interactivePayload,
    onSendInteractive,
    replyTo?.id,
    onClearReply,
    tInteractive,
  ]);

  // Persist the current builder payload as a reusable interactive snippet.
  const saveAsQuickReply = useCallback(async () => {
    const result = validateInteractivePayload(interactivePayload);
    if (!result.ok) {
      const { code, limit = 0 } = interactiveErrorCode(result.error);
      toast.error(tInteractive(code, { limit }));
      return;
    }
    const title = window.prompt(t("quickReplyNamePrompt"))?.trim();
    if (!title) return;
    setSavingQuickReply(true);
    try {
      const res = await fetch("/api/quick-replies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          kind: "interactive",
          interactive_payload: interactivePayload,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(routeError(res, data));
        return;
      }
      toast.success(t("quickReplySaved"));
    } catch {
      toast.error(t("quickReplySaveError"));
    } finally {
      setSavingQuickReply(false);
    }
  }, [interactivePayload, t, tInteractive, routeError]);

  // A picked quick reply: text fills the composer; interactive opens the
  // builder pre-filled so the agent can tweak before sending.
  const handlePickQuickReply = useCallback(
    (qr: QuickReply) => {
      setQuickReplyOpen(false);
      if (qr.kind === "interactive" && qr.interactive_payload) {
        openInteractiveBuilder(qr.interactive_payload);
        return;
      }
      const body = qr.content_text ?? "";
      // Separate the snippet from any existing draft with a newline so the
      // words don't run together ("Thanks" + "we'll…" → "Thankswe'll…").
      setText((prev) =>
        prev && !/\s$/.test(prev) ? `${prev}\n${body}` : `${prev}${body}`,
      );
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (el) {
          el.focus();
          el.setSelectionRange(el.value.length, el.value.length);
        }
      });
    },
    [openInteractiveBuilder, setText],
  );

  // Upload a captured file to chat-media and stage it as a draft.
  const stageUpload = useCallback(
    async (kind: ComposerMediaKind, picked: File) => {
      // Per-kind ceiling mirrors Meta's caps (image 5 MB, etc.) so we
      // reject before upload rather than orphaning an object that Meta
      // would then refuse at send.
      const max = MEDIA_MAX_BYTES_BY_KIND[kind];
      setBusy(true);
      try {
        const file = kind === "image" && picked.size > max ? await shrinkImage(picked, max) : picked;
        if (file.size > max) {
          toast.error(t("fileTooLarge", { size: (file.size / 1024 / 1024).toFixed(1), max: Math.round(max / 1024 / 1024) }));
          return;
        }
        const { publicUrl, path } = await uploadAccountMedia(
          CHAT_MEDIA_BUCKET,
          file,
        );
        if (!mountedRef.current) {
          removeStaged(path);
          return;
        }
        // Replacing an existing draft? GC the previous object first.
        removeStaged(draftRef.current?.path);
        setDraft({
          kind,
          mediaUrl: publicUrl,
          path,
          filename: file.name,
          caption: "",
        });
      } catch (err) {
        console.error("[composer] upload failed:", err);
        toast.error(t("uploadFailed"));
      } finally {
        setBusy(false);
      }
    },
    [removeStaged, t],
  );

  const handlePicked = useCallback(
    (kind: "image" | "video" | "document", file: File | undefined) => {
      if (file) void stageUpload(kind, file);
    },
    [stageUpload],
  );

  // ---- Voice recording (client-side Ogg/Opus, no server transcode) ---

  // The encoded Ogg/Opus file from opus-recorder → upload as an audio
  // draft. WhatsApp renders Ogg/Opus as a playable voice note.
  const finalizeRecording = useCallback(
    async (bytes: Uint8Array) => {
      // Uint8Array is a valid BlobPart at runtime; the cast sidesteps the
      // lib.dom ArrayBufferLike-vs-ArrayBuffer generic mismatch.
      const file = new File(
        [bytes as unknown as BlobPart],
        `voice-${Date.now()}.ogg`,
        {
          type: "audio/ogg",
        },
      );
      if (file.size === 0) return; // cancelled / empty take
      if (file.size > MEDIA_MAX_BYTES_BY_KIND.audio) {
        toast.error(t("recordingTooLarge"));
        return;
      }
      setBusy(true);
      try {
        const { publicUrl, path } = await uploadAccountMedia(
          CHAT_MEDIA_BUCKET,
          file,
        );
        if (!mountedRef.current) {
          removeStaged(path);
          return;
        }
        removeStaged(draftRef.current?.path);
        setDraft({
          kind: "audio",
          mediaUrl: publicUrl,
          path,
          filename: file.name,
          caption: "",
        });
      } catch (err) {
        console.error("[composer] upload failed:", err);
        toast.error(t("uploadFailed"));
      } finally {
        setBusy(false);
      }
    },
    [removeStaged, t],
  );

  const startRecording = useCallback(async () => {
    if (inputsDisabled || busy || recording || startingRef.current) return;
    if (
      !navigator.mediaDevices?.getUserMedia ||
      typeof AudioContext === "undefined"
    ) {
      toast.error(mobile("micUnsupported"));
      return;
    }
    startingRef.current = true;
    try {
      // Lazy-load the encoder (≈400 KB worker) only when the user records,
      // keeping it out of the main bundle.
      const { default: Recorder } = await import("opus-recorder");
      if (!mountedRef.current) return;
      const recorder = new Recorder({
        encoderPath: OPUS_ENCODER_PATH,
        numberOfChannels: 1,
        encoderApplication: 2048, // VOIP — tuned for speech
        encoderSampleRate: 48000,
        streamPages: false, // one callback with the complete file on stop
      });
      cancelledRef.current = false;
      recorder.ondataavailable = (bytes) => {
        if (cancelledRef.current) return;
        void finalizeRecording(bytes);
      };
      recorderRef.current = recorder;
      await recorder.start();
      if (!mountedRef.current) {
        await releaseRecorder(recorder);
        return;
      }
      setRecording(true);
      setRecordSeconds(0);
      timerRef.current = setInterval(
        () => setRecordSeconds((s) => s + 1),
        1000,
      );
    } catch {
      void releaseRecorder(recorderRef.current);
      recorderRef.current = null;
      toast.error(mobile("micDenied"));
    } finally {
      startingRef.current = false;
    }
  }, [inputsDisabled, busy, recording, finalizeRecording, mobile]);

  const stopRecording = useCallback(() => {
    clearTimer();
    setRecording(false);
    void releaseRecorder(recorderRef.current);
    recorderRef.current = null;
  }, [clearTimer]);

  const cancelRecording = useCallback(() => {
    cancelledRef.current = true;
    clearTimer();
    setRecording(false);
    void releaseRecorder(recorderRef.current);
    recorderRef.current = null;
  }, [clearTimer]);

  // Auto-stop at the cap so a forgotten recording can't blow the
  // upload size limit.
  useEffect(() => {
    if (recording && recordSeconds >= MAX_RECORDING_SECONDS) {
      stopRecording();
    }
  }, [recording, recordSeconds, stopRecording]);

  // ---- Draft send / discard -----------------------------------------

  const sendDraft = useCallback(() => {
    if (!draft || busy || inputsDisabled) return;
    onSendMedia({
      kind: draft.kind,
      mediaUrl: draft.mediaUrl,
      path: draft.path,
      // Audio takes no caption (Meta rejects it). Everything else: the
      // trimmed caption, or undefined when blank.
      caption:
        draft.kind === "audio" ? undefined : draft.caption.trim() || undefined,
      filename: draft.kind === "document" ? draft.filename : undefined,
      replyToId: replyTo?.id,
    });
    // The object is now owned by the sent message — clear without GC.
    setDraft(null);
    onClearReply?.();
  }, [draft, busy, inputsDisabled, onSendMedia, replyTo?.id, onClearReply]);

  // Discard GCs the staged object — it was uploaded but never sent.
  const discardDraft = useCallback(() => {
    removeStaged(draft?.path);
    setDraft(null);
  }, [draft?.path, removeStaged]);

  const setCaption = useCallback((caption: string) => {
    setDraft((d) => (d ? { ...d, caption } : d));
  }, []);

  // ---- Render --------------------------------------------------------

  return (
    <div data-composer className="border-border bg-card min-w-0 shrink-0 border-t p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:p-3 max-lg:bg-background short:landscape:max-lg:py-1">
      {!draft && !recording && (
        <div className="text-muted-foreground -mt-1 mb-1 flex min-h-9 items-center justify-between gap-2 px-1 text-[11px] lg:hidden short:landscape:hidden">
          <span className="flex min-w-0 items-center gap-1.5"><Phone aria-hidden className="text-success size-3.5 shrink-0" /> <span className="truncate">WhatsApp</span>{sessionTimer && <> · {sessionTimer}</>}</span>
          {onSaveNote && !loading && (
            // Named by what it shows as well, for who asks for it aloud.
            <button type="button" onClick={toggleNote}
              className="text-primary flex min-h-9 shrink-0 items-center gap-1 pl-4 font-semibold pointer-coarse:min-h-11">
              {mobile(noteMode ? "internalNote" : "message")}<span className="sr-only">. {mobile(noteMode ? "switchToMessage" : "switchToNote")}</span> <ChevronDown aria-hidden className="size-3.5" />
            </button>
          )}
        </div>
      )}
      {replyTo && !noteMode && (
        <div className="mb-2">
          <ReplyQuote
            authorLabel={replyTo.authorLabel}
            preview={replyTo.preview}
            onDismiss={onClearReply}
          />
        </div>
      )}
      {continuesIn && !loading && !noteMode ? (
        <ContinuesInHint contactId={continuesIn} />
      ) : unreachable && !loading && !noteMode && (
        <p id={REACH_HINT} className={REACH_HINT_STYLE}>{t("unreachableHint")}</p>
      )}
      {sessionExpired && !noteMode && (
        <div className="bg-warning/10 mb-2 flex items-center justify-between gap-2 rounded-lg px-3 py-2">
          <p className="text-warning text-xs">{t("sessionExpiredHint")}</p>
          <Button
            variant="ghost"
            size="sm"
            className="text-warning h-7 text-xs"
            disabled={loading}
            onClick={onOpenTemplates}
          >
            <LayoutTemplate className="mr-1 h-3 w-3" />
            {t("templates")}
          </Button>
        </div>
      )}

      {/* Hidden file inputs driven by the attach menu. */}
      <input ref={cameraInputRef} type="file" capture="environment" accept={PICKER_ACCEPT.image} disabled={inputsDisabled} className="hidden"
        onChange={(event) => { handlePicked("image", event.target.files?.[0]); event.target.value = ""; }} />
      <input
        ref={imageInputRef}
        type="file"
        disabled={inputsDisabled}
        accept={PICKER_ACCEPT.image}
        className="hidden"
        onChange={(e) => {
          handlePicked("image", e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <input
        ref={videoInputRef}
        type="file"
        disabled={inputsDisabled}
        accept={PICKER_ACCEPT.video}
        className="hidden"
        onChange={(e) => {
          handlePicked("video", e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <input
        ref={documentInputRef}
        type="file"
        disabled={inputsDisabled}
        accept={PICKER_ACCEPT.document}
        className="hidden"
        onChange={(e) => {
          handlePicked("document", e.target.files?.[0]);
          e.target.value = "";
        }}
      />

      {draft ? (
        <MediaDraftPreview
          draft={draft}
          busy={busy}
          readOnly={readOnly}
          onCaptionChange={setCaption}
          onDiscard={discardDraft}
          onSend={sendDraft}
          t={t}
        />
      ) : recording ? (
        // Recording bar — replaces the composer while the mic is live.
        <div className="border-border bg-muted flex items-center gap-3 rounded-xl border px-4 py-2.5">
          <span className="flex h-2.5 w-2.5 shrink-0 motion-waiting bg-destructive rounded-full" />
          <span className="text-foreground flex-1 text-sm">
            {t("recording", {
              current: formatDuration(recordSeconds),
              max: formatDuration(MAX_RECORDING_SECONDS),
            })}
          </span>
          <button
            type="button"
            onClick={cancelRecording}
            className="text-muted-foreground hover:bg-card hover:text-foreground rounded-md px-2 py-1 text-xs pointer-coarse:min-h-11"
          >
            {t("cancel")}
          </button>
          <Button
            size="sm"
            onClick={stopRecording}
            className="bg-primary hover:bg-primary/90 h-9 w-9 shrink-0 p-0"
            title={t("stopAndAttach")}
            aria-label={t("stopAndAttach")}
          >
            <Square className="h-4 w-4" />
          </Button>
        </div>
      ) : (
        <div className="flex min-w-0 items-end gap-1 sm:gap-2">
          {!noteMode && <>
          {/* Attach menu — photo / video / document / voice. */}
          <DropdownMenu>
            <DropdownMenuTrigger
              disabled={inputsDisabled || busy}
              title={
                readOnly
                  ? t("readOnlyTitle")
                  : inputsDisabled
                    ? undefined
                    : t("attachMedia")
              }
              aria-label={t("attachMedia")}
              className="text-muted-foreground hover:text-foreground hidden h-9 w-9 shrink-0 items-center justify-center rounded-md p-0 disabled:cursor-not-allowed disabled:opacity-50 sm:inline-flex pointer-coarse:size-11"
            >
              {busy ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Paperclip className="h-4 w-4" />
              )}
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              className="border-border bg-popover"
            >
              <DropdownMenuItem onClick={() => imageInputRef.current?.click()}>
                <ImageIcon className="mr-2 h-4 w-4" />
                {t("photo")}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => videoInputRef.current?.click()}>
                <Video className="mr-2 h-4 w-4" />
                {t("video")}
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => documentInputRef.current?.click()}
              >
                <FileText className="mr-2 h-4 w-4" />
                {t("document")}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => void startRecording()}>
                <Mic className="mr-2 h-4 w-4" />
                {t("voiceNote")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          {/* Mobile keeps secondary actions in one sheet so the text field
              has room. Desktop retains the dedicated shortcuts. */}
          {compact ? (
            <ActionSheet
              title={mobile("attach")}
              triggerProps={{
                disabled: loading || readOnly || busy,
                "aria-label": t("moreActions"),
                className:
                  "text-muted-foreground inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md disabled:opacity-50",
              }}
              trigger={busy ? <Loader2 className="size-5 animate-spin" /> : <Plus className="size-5" />}
            >
              <SheetItem icon={Camera} disabled={inputsDisabled} onClick={() => cameraInputRef.current?.click()}>{mobile("camera")}</SheetItem>
              <SheetItem icon={ImageIcon} disabled={inputsDisabled} onClick={() => imageInputRef.current?.click()}>{t("photo")}</SheetItem>
              <SheetItem icon={Video} disabled={inputsDisabled} onClick={() => videoInputRef.current?.click()}>{t("video")}</SheetItem>
              <SheetItem icon={FileText} disabled={inputsDisabled} onClick={() => documentInputRef.current?.click()}>{t("document")}</SheetItem>
              <SheetItem icon={Mic} disabled={inputsDisabled} onClick={() => void startRecording()}>{t("voiceNote")}</SheetItem>
              <SheetItem icon={LayoutTemplate} onClick={onOpenTemplates}>{t("sendTemplate")}</SheetItem>
              <SheetItem icon={Sparkles} disabled={drafting || inputsDisabled} onClick={() => void handleDraft()}>{t("draftWithAI")}</SheetItem>
              <SheetItem icon={MessageSquareDashed} disabled={inputsDisabled} onClick={() => openInteractiveBuilder()}>{t("interactiveMessage")}</SheetItem>
              <SheetItem icon={Zap} disabled={inputsDisabled} onClick={() => setQuickReplyOpen(true)}>{t("quickReplies")}</SheetItem>
            </ActionSheet>
          ) : (
            <DropdownMenu>
              <DropdownMenuTrigger
                disabled={loading || readOnly || busy}
                aria-label={t("moreActions")}
                title={
                  readOnly
                    ? t("readOnlyTitle")
                    : inputsDisabled
                      ? undefined
                      : t("moreActions")
                }
                className="text-muted-foreground hover:text-foreground inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md p-0 disabled:cursor-not-allowed disabled:opacity-50 pointer-coarse:size-11"
              >
                {busy ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Plus className="h-4 w-4" />
                )}
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="start"
                className="border-border bg-popover w-auto"
              >
                <DropdownMenuItem
                  disabled={inputsDisabled}
                  onClick={() => openInteractiveBuilder()}
                >
                  <MessageSquareDashed className="mr-2 h-4 w-4" />
                  {t("interactiveMessage")}
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={inputsDisabled}
                  onClick={() => setQuickReplyOpen(true)}
                >
                  <Zap className="mr-2 h-4 w-4" />
                  {t("quickReplies")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}

          <div className="hidden shrink-0 gap-2 sm:flex">
            <GatedButton
              variant="ghost"
              size="sm"
              canAct={!readOnly}
              gateReason="send messages"
              title={readOnly ? undefined : t("sendTemplate")}
              className="text-muted-foreground hover:text-foreground h-9 w-9 shrink-0 p-0"
              disabled={loading}
              onClick={onOpenTemplates}
            >
              <LayoutTemplate className="h-4 w-4" />
            </GatedButton>

            <GatedButton
              variant="ghost"
              size="sm"
              canAct={!readOnly}
              gateReason="send messages"
              disabled={drafting || inputsDisabled}
              title={readOnly ? undefined : t("draftWithAI")}
              className="text-muted-foreground hover:text-primary h-9 w-9 shrink-0 p-0"
              onClick={handleDraft}
            >
              {drafting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="h-4 w-4" />
              )}
            </GatedButton>
          </div>

          </>}

          {showEmojiButton && !noteMode && (
            <Popover
              open={emojiOpen}
              onOpenChange={handleEmojiOpenChange}
            >
              <PopoverTrigger
                disabled={inputsDisabled}
                aria-label={t("insertEmoji")}
                title={t("insertEmoji")}
                className="text-muted-foreground hover:text-foreground focus-visible:ring-ring inline-flex size-9 shrink-0 items-center justify-center rounded-md outline-none focus-visible:ring-2 disabled:opacity-50"
              >
                <Smile className="size-4" aria-hidden="true" />
              </PopoverTrigger>
              <PopoverContent
                side="top"
                align="start"
                sideOffset={8}
                aria-label={t("insertEmoji")}
                finalFocus={() =>
                  emojiPickedRef.current ? textareaRef.current : true
                }
                className="w-80 p-0"
              >
                {emojiOpen && <ComposerEmojiPicker onSelect={handlePickEmoji} />}
              </PopoverContent>
            </Popover>
          )}

          <div className="relative flex min-w-0 flex-1">
            <textarea
              ref={textareaRef}
              data-composer-input
              value={noteMode ? noteText : text}
              onChange={handleChange}
              onKeyDown={handleKeyDown}
              placeholder={
                noteMode
                  ? mobile("notePlaceholder")
                  : readOnly
                    ? t("readOnlyPlaceholder")
                    : sessionExpired
                      ? t("sessionExpiredPlaceholder")
                      : t(
                          compact
                            ? "typeMessagePlaceholderMobile"
                            : "typeMessagePlaceholder",
                        )
              }
              disabled={noteMode ? savingNote : inputsDisabled}
              rows={1}
              // Textarea keeps its own inline title — the GatedButton
              // wrapping pattern doesn't apply to non-button inputs.
              // The placeholder text also surfaces the read-only state.
              title={readOnly && !noteMode ? t("readOnlyTitle") : undefined}
              aria-describedby={(unreachable || continuesIn) && !noteMode ? REACH_HINT : undefined}
              aria-label={mobile(noteMode ? "internalNote" : "message")}
              className={cn(
                // 16 px wherever there is a touch keyboard: iPhone zooms into less.
                "border-input bg-muted text-foreground placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 min-h-11 min-w-0 flex-1 resize-none rounded-xl border px-3 py-2.5 text-base leading-6 transition-colors outline-none sm:px-4 lg:min-h-0 lg:pointer-fine:text-sm lg:pointer-fine:leading-5 short:landscape:max-lg:py-2",
                compact && !noteMode && "bg-background rounded-lg pr-10",
                noteMode
                  ? "border-warning bg-warning/15"
                  : (sessionExpired || readOnly) && "cursor-not-allowed opacity-50",
              )}
            />
            {compact && !noteMode && (
              <button type="button" aria-label={t("draftWithAI")} disabled={inputsDisabled || drafting} onClick={() => void handleDraft()}
                className="text-primary absolute right-0 bottom-0 grid h-11 w-10 place-items-center disabled:opacity-40">
                {drafting ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-[18px]" />}
              </button>
            )}
          </div>

          {noteMode ? (
            <Button
              size="sm"
              disabled={!noteText.trim() || savingNote}
              aria-label={mobile("saveNote")}
              onClick={() => void handleSaveNote()}
              className="h-11 w-11 shrink-0 bg-warning p-0 text-warning-foreground hover:bg-warning/90 disabled:opacity-40"
            >
              {savingNote ? <Loader2 className="size-4 animate-spin" /> : <StickyNote className="size-4" />}
            </Button>
          ) : (
            <GatedButton
              size="sm"
              canAct={!readOnly}
              gateReason="send messages"
              disabled={!text.trim() || inputsDisabled || sending}
              aria-label={t("send")}
              onClick={handleSend}
              className="bg-primary hover:bg-primary/90 h-11 w-11 shrink-0 p-0 disabled:opacity-40 sm:h-9 sm:w-9"
            >
              <Send className="h-4 w-4" />
            </GatedButton>
          )}
        </div>
      )}

      {!draft && !recording && (
        <div className="text-muted-foreground flex min-h-11 items-center gap-1 sm:hidden short:landscape:hidden [&>button]:grid [&>button]:size-11 [&>button]:place-items-center [&>button]:rounded-lg [&>button:disabled]:opacity-40">
          {noteMode ? <span className="px-1 text-xs">{mobile("noteHint")}</span> : <>
            <button type="button" aria-label={t("document")} disabled={inputsDisabled || busy} onClick={() => documentInputRef.current?.click()}><Paperclip className="size-[18px]" /></button>
            <button type="button" aria-label={t("voiceNote")} disabled={inputsDisabled || busy} onClick={() => void startRecording()}><Mic className="size-[18px]" /></button>
            <button type="button" aria-label={t("quickReplies")} disabled={inputsDisabled || busy} onClick={() => setQuickReplyOpen(true)}><FileText className="size-[18px]" /></button>
          </>}
          {onSaveNote && !loading && (
            <button type="button" aria-label={mobile("internalNote")} aria-pressed={noteMode} onClick={toggleNote}
              className={cn(noteMode && "bg-primary-soft text-primary order-first")}><StickyNote className="size-[18px]" /></button>
          )}
        </div>
      )}

      {/* Hint sits outside the flex row so its height doesn't push
          `items-end` buttons below the textarea. Indented to line up
          under the textarea left edge. */}
      {!draft && !recording && !noteMode && (
        <p className="text-muted-foreground mt-1 hidden justify-between gap-3 pl-[5.5rem] text-[11px] sm:flex short:landscape:max-lg:hidden">
          {t("draftHint")}
          <span className="max-lg:hidden">{sessionTimer}</span>
        </p>
      )}

      {/* Interactive-message builder dialog. */}
      <Dialog open={interactiveOpen} onOpenChange={setInteractiveOpen}>
        <DialogContent className={cn("sm:max-w-2xl", MOBILE_DIALOG_SHEET)}>
          <DialogHeader>
            <DialogTitle>{t("interactiveMessage")}</DialogTitle>
          </DialogHeader>
          <div className="max-h-[70vh] overflow-y-auto">
            <InteractiveBuilder
              value={interactivePayload}
              onChange={setInteractivePayload}
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={savingQuickReply}
              onClick={saveAsQuickReply}
            >
              {savingQuickReply ? (
                <Loader2 className="mr-1 h-4 w-4 animate-spin" />
              ) : (
                <Zap className="mr-1 h-4 w-4" />
              )}
              {t("saveAsQuickReply")}
            </Button>
            <Button onClick={sendInteractive}>
              <Send className="mr-1 h-4 w-4" />
              {t("send")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Quick-reply picker. */}
      <QuickReplyPicker
        open={quickReplyOpen}
        onOpenChange={setQuickReplyOpen}
        onPick={handlePickQuickReply}
      />
    </div>
  );
}

/**
 * Staged-attachment preview with caption + send/discard. Declared at
 * module scope (not nested in MessageComposer) so React keeps it mounted
 * across the parent's re-renders — a nested component would remount the
 * caption input on every keystroke and drop focus.
 */
function MediaDraftPreview({
  draft,
  busy,
  readOnly,
  onCaptionChange,
  onDiscard,
  onSend,
  t,
}: {
  draft: MediaDraft;
  busy: boolean;
  readOnly: boolean;
  onCaptionChange: (caption: string) => void;
  onDiscard: () => void;
  onSend: () => void;
  t: ReturnType<typeof useTranslations>;
}) {
  return (
    <div className="border-border bg-muted/40 rounded-xl border p-3">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          {draft.kind === "image" && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={draft.mediaUrl}
              alt={draft.filename}
              className="max-h-40 rounded-lg object-cover"
            />
          )}
          {draft.kind === "video" && (
            <video
              src={draft.mediaUrl}
              controls
              className="max-h-40 rounded-lg"
            />
          )}
          {draft.kind === "audio" && (
            <audio src={draft.mediaUrl} controls className="w-full" />
          )}
          {draft.kind === "document" && (
            <div className="text-foreground flex items-center gap-2 text-sm">
              <FileText className="text-muted-foreground h-5 w-5 shrink-0" />
              <span className="truncate">{draft.filename}</span>
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={onDiscard}
          aria-label={t("removeAttachment")}
          className="text-muted-foreground hover:bg-muted hover:text-foreground grid size-6 place-items-center rounded pointer-coarse:size-11"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="mt-2 flex items-end gap-2">
        {draft.kind !== "audio" && (
          <input
            value={draft.caption}
            maxLength={MEDIA_CAPTION_MAX}
            onChange={(e) => onCaptionChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                onSend();
              }
            }}
            placeholder={t("addCaption")}
            aria-label={t("addCaption")}
            className="border-input bg-muted text-foreground placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 min-w-0 flex-1 rounded-xl border px-4 py-2.5 text-base transition-colors outline-none lg:pointer-fine:text-sm"
          />
        )}
        <GatedButton
          size="sm"
          canAct={!readOnly}
          gateReason="send messages"
          disabled={busy}
          onClick={onSend}
          aria-label={t("send")}
          className={cn(
            "bg-primary hover:bg-primary/90 h-11 w-11 shrink-0 p-0 disabled:opacity-40 sm:h-9 sm:w-9",
            draft.kind === "audio" && "ml-auto",
          )}
        >
          <Send className="h-4 w-4" />
        </GatedButton>
      </div>
    </div>
  );
}
