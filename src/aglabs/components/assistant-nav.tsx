"use client";

// AG LABS: the two characters at the foot of the Modo Assistente sidebar,
// above the user menu: the assistant (/assistente) and the customer-service
// agent (/agente), each with its avatar and name. The collapsed rail shows
// only the avatars.
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { isRouteWithin } from "@/aglabs/nav";
import { useAssistant } from "@/aglabs/assistant/context";
import { AgentAvatar, AssistantAvatar } from "./assistant-avatar";
import { RailTip } from "./rail-tip";

export function AgentsNav({ collapsed = false, onNavigate }: { collapsed?: boolean; onNavigate?: () => void }) {
  const { profile } = useAssistant();
  const pathname = usePathname();
  const size = collapsed ? 34 : 30;
  const rows = [
    { href: "/assistente", name: profile.name, avatar: <AssistantAvatar size={size} decorative /> },
    { href: "/agente", name: profile.agent.name, avatar: <AgentAvatar size={size} decorative /> },
  ];
  return (
    <ul className="flex flex-col gap-0.5">
      {rows.map((r) => {
        const active = isRouteWithin(pathname, r.href);
        return (
          <li key={r.href}>
            <RailTip label={r.name} enabled={collapsed}>
              <Link
                href={r.href}
                onClick={onNavigate}
                aria-current={pathname === r.href ? "page" : active ? "location" : undefined}
                aria-label={collapsed ? r.name : undefined}
                className={cn(
                  "aglabs-avatar-host flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm font-medium transition-colors",
                  collapsed && "lg:mx-auto lg:size-11 lg:justify-center lg:gap-0 lg:rounded-xl lg:p-0",
                  active ? "bg-primary/10 text-primary" : "text-foreground hover:bg-muted"
                )}
              >
                {r.avatar}
                <span className={cn("truncate", collapsed && "lg:hidden")}>{r.name}</span>
              </Link>
            </RailTip>
          </li>
        );
      })}
    </ul>
  );
}
