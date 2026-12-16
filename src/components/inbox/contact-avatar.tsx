import { Phone } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Contact } from "@/types";

const TINTS = ["#ded5fa", "#f4d9c7", "#d7e9f6", "#cce8df", "#f3dce6", "#e3d9c6", "#d8dcf4"];

export function contactInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter((word) => /\p{L}/u.test(word));
  return words.slice(0, 2).map((word) => Array.from(word)[0]).join("").toUpperCase() || "#";
}

/** Contact avatar of the mobile design: a stable tint per contact plus the channel badge. */
export function ContactAvatar({ contact, name, className, channel = true }: {
  contact: Contact | null | undefined;
  name: string;
  className?: string;
  channel?: boolean;
}) {
  const key = contact?.id ?? name;
  let hash = 0;
  for (const char of key) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return (
    <span
      aria-hidden
      className={cn("relative grid size-10 shrink-0 place-items-center rounded-full text-[13px] font-bold text-[#484453]", className)}
      style={{ backgroundColor: TINTS[hash % TINTS.length] }}
    >
      {contact?.avatar_url
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={contact.avatar_url} alt="" className="size-full rounded-full object-cover" />
        : contactInitials(name)}
      {channel && (
        <span className="border-background absolute -right-0.5 -bottom-0.5 grid size-[18px] place-items-center rounded-full border-2 bg-[#168855] text-white">
          <Phone className="size-2.5" strokeWidth={2.5} />
        </span>
      )}
    </span>
  );
}
