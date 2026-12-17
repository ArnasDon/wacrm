"use client";

import { useState } from "react";
import { ExternalLink, Megaphone } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ConversationAd } from "@/lib/attribution/conversation-ads";
import { createClient } from "@/lib/supabase/client";

/** The ad a message came from. Only the team sees it: it is not part of the message. */
export function MessageAd({ ad, id }: { ad: ConversationAd; id: string }) {
  const t = useTranslations("Inbox.bubble.ad");
  const [broken, setBroken] = useState<string | null>(null);
  const image = ad.image_path && ad.image_path !== broken ? ad.image_path : null;
  const link = ad.source_url && /^https:\/\//i.test(ad.source_url) ? ad.source_url : null;
  return (
    <div
      data-testid="message-ad"
      className="mb-1 flex w-72 max-w-full gap-2.5 rounded-lg border border-border bg-card p-2 text-card-foreground"
    >
      {image && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={createClient().storage.from("chat-media").getPublicUrl(image).data.publicUrl}
          alt={t("image")}
          className="size-20 shrink-0 rounded-md bg-muted object-cover"
          onError={() => setBroken(image)}
        />
      )}
      <div className="min-w-0 flex-1 text-xs">
        <div id={id}>
          <p className="flex items-start gap-1 text-muted-foreground">
            <Megaphone aria-hidden className="mt-px size-3.5 shrink-0" />
            <span>
              {t(ad.is_post ? "post" : "kicker")}
              {ad.is_video && <> · {t("video")}</>}
            </span>
          </p>
          {ad.headline && <p className="mt-0.5 line-clamp-2 text-sm font-semibold break-words">{ad.headline}</p>}
          {ad.body && <p className="line-clamp-2 break-words text-muted-foreground">{ad.body}</p>}
          {ad.reference && (!image || !ad.headline) && (
            <p className="break-all text-muted-foreground">{t("reference", { id: ad.reference })}</p>
          )}
        </div>
        {link && (
          <a
            href={link}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-6 items-center gap-1 font-semibold text-primary hover:underline pointer-coarse:min-h-11"
          >
            {t(ad.is_post ? "openPost" : "open")}
            <ExternalLink aria-hidden className="size-3" />
          </a>
        )}
      </div>
    </div>
  );
}
