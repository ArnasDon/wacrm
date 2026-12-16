"use client";

import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { ArrowLeft, Bell, Menu, MessageSquare, Settings } from "lucide-react";
import { useTranslations } from "next-intl";
import { useUnreadNotifications } from "@/hooks/use-unread-notifications";
import { useWorkspacePermissions } from "@/hooks/use-workspace-permissions";
import { cn } from "@/lib/utils";

/** Answers the tap at once when the next screen takes a moment. */
function TabIcon({ icon: Icon, active }: { icon: typeof Bell; active: boolean }) {
  const { pending } = useLinkStatus();
  return (
    <Icon className={cn(
      "size-5 transition-transform duration-150 motion-reduce:transition-none",
      active && "scale-110",
      pending && "text-primary motion-waiting",
    )} />
  );
}

export function MobileNavigation() {
  const t = useTranslations("Mobile");
  const { can } = useWorkspacePermissions();
  const pathname = usePathname();
  const unread = useUnreadNotifications("mobile");
  if (pathname.startsWith("/inbox/")) return null;
  const section = pathname === "/inbox" ? "inbox" : pathname === "/notifications" ? "activity" : "more";
  const tabs = [
    { label: "activity", href: "/notifications", icon: Bell },
    ...(can("conversations.read") ? [{ label: "inbox", href: "/inbox", icon: MessageSquare }] : []),
    { label: "more", href: "/more", icon: Settings },
  ] as const;
  return (
    <nav aria-label={t("navigation")} className="bg-background flex shrink-0 border-t pb-[env(safe-area-inset-bottom)] lg:hidden">
      {tabs.map(({ label, href, icon }) => (
        <Link key={href} href={href} prefetch aria-current={section === label ? "page" : undefined} className={cn(
          "active:bg-muted relative flex min-h-14 flex-1 flex-col items-center justify-center gap-1 text-[11px] transition-colors duration-150",
          section === label ? "text-primary font-semibold" : "text-muted-foreground",
        )}>
          <TabIcon icon={icon} active={section === label} />
          {label === "activity" && unread > 0 && <span aria-label={t("activityUnread", { count: unread })} className="absolute top-2 h-2 w-2 rounded-full bg-red-500 left-[calc(50%+6px)]" />}
          {t(label)}
        </Link>
      ))}
    </nav>
  );
}

const pageLabels: Record<string, string> = {
  dashboard: "dashboard", contacts: "contacts", pipelines: "pipelines", campaigns: "campaigns", broadcasts: "broadcasts",
  automations: "automations", settings: "settings", agents: "aiAgents", flows: "flows",
};

export function MobileHeader({ onOpenSidebar }: { onOpenSidebar: () => void }) {
  const t = useTranslations("Mobile");
  const navLabel = useTranslations("Sidebar");
  const pathname = usePathname();
  if (pathname.startsWith("/inbox/") || pathname === "/inbox") return null;
  const label = pageLabels[pathname.split("/")[1]];
  const isTab = pathname === "/more" || pathname === "/notifications";
  return (
    <header className="bg-background flex min-h-12 shrink-0 items-center gap-1 px-1 lg:hidden">
      {label ? (
        <Link href="/more" className="text-muted-foreground grid size-11 place-items-center" aria-label={t("backToMore")}><ArrowLeft className="size-5" /></Link>
      ) : !isTab && (
        <button type="button" onClick={onOpenSidebar} className="text-muted-foreground grid size-11 place-items-center" aria-label={t("navigation")}><Menu className="size-5" /></button>
      )}
      <h1 className={cn("text-lg font-semibold tracking-tight", isTab && "px-2")}>{label ? navLabel(label) : pathname === "/notifications" ? navLabel("notifications") : t("more")}</h1>
    </header>
  );
}
