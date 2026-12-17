"use client";

import { useRouter } from "next/navigation";
import { Mic, MicOff, PhoneOff } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import type { CallSessionData } from "@/hooks/use-incoming-calls";
import { initials } from "@/lib/initials";

interface ActiveCallBarProps {
  session: CallSessionData;
  durationSeconds: number;
  isMuted: boolean;
  onToggleMute: () => void;
  onHangup: () => void;
  connecting: boolean;
  onResumeAudio?: () => void;
}

function formatTimer(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins < 10 ? "0" : ""}${mins}:${secs < 10 ? "0" : ""}${secs}`;
}

export function ActiveCallBar({
  session,
  durationSeconds,
  isMuted,
  onToggleMute,
  onHangup,
  connecting,
  onResumeAudio,
}: ActiveCallBarProps) {
  const t = useTranslations("Calls");
  const router = useRouter();
  const contactName = session.contact?.name || session.contact?.phone || t("contact");
  const initial = initials(contactName);

  const handleContactClick = () => {
    if (session.conversationId) {
      // Was `/dashboard/inbox?conversationId=…`, which never worked:
      // `(dashboard)` is a route group and does not appear in the URL,
      // and the inbox never read a `conversationId` query param. Two
      // separate reasons the same link went nowhere.
      router.push(`/inbox/${session.conversationId}`);
    }
  };

  return (
    <div className="w-full bg-success text-success-foreground shadow-md transition-all duration-200">
      <div className="mx-auto flex min-h-11 items-center justify-between gap-2 pr-[max(1rem,env(safe-area-inset-right))] pl-[max(1rem,env(safe-area-inset-left))] sm:px-6 text-xs sm:text-sm">
        {/* Left: Avatar + Name (Click jumps to conversation) */}
        <button
          type="button"
          onClick={handleContactClick}
          className="flex items-center gap-2.5 hover:opacity-90 transition-opacity rounded-md outline-none focus-visible:ring-2 focus-visible:ring-current pointer-coarse:min-h-11"
        >
          <div className="flex h-7 w-7 items-center justify-center rounded-full bg-success-foreground/15 font-semibold">
            {session.contact?.avatarUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={session.contact.avatarUrl}
                alt={contactName}
                className="h-7 w-7 rounded-full object-cover"
              />
            ) : (
              <span>{initial}</span>
            )}
          </div>
          <span className="font-medium truncate max-w-[150px] sm:max-w-[250px]">
            {contactName}
          </span>
          <span className="hidden sm:inline-block text-xs">
            ({t("clickToViewChat")})
          </span>
        </button>

        {/* Center: Live Call Duration Timer */}
        <div className="flex items-center gap-2 font-mono font-semibold tracking-wider">
          <span className="h-2 w-2 rounded-full bg-current motion-waiting" />
          <span>{!connecting ? formatTimer(durationSeconds)
            : t(session.direction === "BUSINESS_INITIATED" ? "calling" : "connecting")}</span>
        </div>

        {/* Right: Controls (Mute & Hangup) */}
        <div className="flex items-center gap-1.5">
          {onResumeAudio && <Button size="sm" variant="outline" onClick={onResumeAudio} className="text-foreground">{t("enableAudio")}</Button>}
          <Button
            size="sm"
            variant="ghost"
            onClick={onToggleMute}
            className={`h-8 px-2.5 text-success-foreground hover:bg-success-foreground/15 hover:text-success-foreground ${
              isMuted ? "bg-success-foreground/20" : ""
            }`}
            title={isMuted ? t("unmuteMic") : t("muteMic")}
            aria-label={isMuted ? t("unmuteMic") : t("muteMic")}
          >
            {isMuted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
          </Button>

          <Button
            size="sm"
            onClick={onHangup}
            className="h-8 px-3 bg-destructive text-destructive-foreground hover:bg-destructive-hover font-medium shadow-sm"
          >
            <PhoneOff className="h-3.5 w-3.5 mr-1" />
            <span>{t("hangup")}</span>
          </Button>
        </div>
      </div>
    </div>
  );
}
