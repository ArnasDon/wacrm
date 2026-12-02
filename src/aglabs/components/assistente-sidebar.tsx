"use client";

// AG LABS: the Modo Assistente sidebar (Modo Avançado keeps upstream's,
// untouched). The logo, the lean nav, the two characters (assistant and
// customer-service agent) at the foot and the user menu. On desktop it
// collapses into a rail of icons and avatars, Rakazo style: the logo gives
// way to the expand button. The choice is kept per device. The mobile
// drawer always shows the full menu.
import { useCallback, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { LogOut, PanelLeft, Settings, User, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/use-auth";
import { useTotalUnread } from "@/hooks/use-total-unread";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ASSISTENTE_BOTTOM_NAV, ASSISTENTE_NAV, isRouteWithin, type AssistenteNavItem } from "@/aglabs/nav";
import { UiModeMenuItem } from "./ui-mode-menu-item";
import { AgentsNav } from "./assistant-nav";
import { RailTip } from "./rail-tip";
import { Wordmark } from "./wordmark";
import { BRAND_NAME } from "@/aglabs/brand";
import { useMobileSidebar } from "@/hooks/use-mobile-sidebar";

const COLLAPSED_KEY = "aglabs-sidebar-collapsed";
const COLLAPSED_EVENT = "aglabs-sidebar-change";

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

function subscribeCollapsed(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(COLLAPSED_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(COLLAPSED_EVENT, cb);
  };
}

/** The desktop rail state, per device. */
export function useSidebarCollapsed(): [boolean, () => void] {
  const collapsed = useSyncExternalStore(subscribeCollapsed, readCollapsed, () => false);
  const toggle = useCallback(() => {
    try {
      localStorage.setItem(COLLAPSED_KEY, readCollapsed() ? "0" : "1");
    } catch {
      // private browsing: the rail just won't be remembered
    }
    window.dispatchEvent(new Event(COLLAPSED_EVENT));
  }, []);
  return [collapsed, toggle];
}

const ITEM = "relative flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors lg:py-2";
const ITEM_RAIL = "lg:mx-auto lg:size-10 lg:justify-center lg:gap-0 lg:p-0";

export function AssistenteSidebar({ open = false, onClose }: { open?: boolean; onClose?: () => void }) {
  const t = useTranslations("Sidebar");
  const pathname = usePathname();
  const closeButton = useMobileSidebar(open, onClose);
  const { profile, signOut } = useAuth();
  const totalUnread = useTotalUnread();
  const [collapsed, toggle] = useSidebarCollapsed();
  // Animate the width only when the user toggles, never on page load.
  const [animate, setAnimate] = useState(false);

  const isActive = (item: AssistenteNavItem) =>
    isRouteWithin(pathname, item.href) || !!item.also?.some((route) => isRouteWithin(pathname, route));

  const navLink = (item: AssistenteNavItem) => {
    const active = isActive(item);
    const unread = item.href === "/inbox" && totalUnread > 0 && !active;
    return (
      <li key={item.href}>
        <RailTip label={item.label} enabled={collapsed}>
          <Link
            href={item.href}
            aria-label={collapsed ? item.label : undefined}
            aria-current={pathname === item.href ? "page" : active ? "location" : undefined}
            className={cn(
              ITEM,
              collapsed && ITEM_RAIL,
              active ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground"
            )}
          >
            <item.icon className={cn("size-4 shrink-0", collapsed && "lg:size-5")} />
            <span className={cn("flex-1 truncate", collapsed && "lg:hidden")}>{item.label}</span>
            {unread && (
              <span
                aria-label={t("unreadConversations", { count: totalUnread })}
                className={cn("size-2 shrink-0 rounded-full bg-primary", collapsed && "lg:absolute lg:top-2 lg:right-2")}
              />
            )}
          </Link>
        </RailTip>
      </li>
    );
  };

  const name = profile?.full_name ?? t("defaultUser");

  return (
    <>
      <button
        type="button"
        aria-hidden="true"
        tabIndex={-1}
        onClick={onClose}
        className={cn(
          "fixed inset-0 z-30 bg-background/70 backdrop-blur-sm transition-opacity lg:hidden",
          open ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0"
        )}
      />

      <aside
        id="wacrm-sidebar"
        aria-label={t("primaryNav")}
        className={cn(
          "fixed inset-y-0 left-0 z-40 flex h-full w-64 flex-col overflow-hidden whitespace-nowrap border-r border-border bg-card",
          "transition-transform duration-200 ease-out will-change-transform",
          open ? "translate-x-0" : "invisible -translate-x-full lg:visible",
          "lg:static lg:z-0 lg:translate-x-0",
          animate ? "lg:transition-[width]" : "lg:transition-none",
          collapsed ? "lg:w-[68px]" : "lg:w-60",
          "motion-reduce:transition-none"
        )}
      >
        <TooltipProvider delay={250}>
          <div className="flex h-14 shrink-0 items-center gap-2 border-b border-border px-3">
            <Link
              href="/inicio"
              aria-label={BRAND_NAME}
              className={cn("flex min-w-0 flex-1 items-center px-1.5", collapsed && "lg:hidden")}
            >
              <Wordmark height={26} />
            </Link>
            <RailTip label="Expandir menu" enabled={collapsed}>
              <button
                type="button"
                onClick={() => {
                  setAnimate(true);
                  toggle();
                }}
                aria-label={collapsed ? "Expandir menu" : "Recolher menu"}
                aria-expanded={!collapsed}
                className={cn(
                  "hidden size-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground lg:flex",
                  collapsed && "lg:mx-auto"
                )}
              >
                <PanelLeft className={cn("size-[18px]", collapsed && "lg:size-5")} />
              </button>
            </RailTip>
            <button
              ref={closeButton}
              type="button"
              onClick={onClose}
              aria-label={t("closeMenu")}
              className="flex size-9 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground lg:hidden"
            >
              <X className="size-5" />
            </button>
          </div>

          <nav className="flex-1 overflow-x-hidden overflow-y-auto px-3 py-4 aglabs-scroll">
            <ul className="flex flex-col gap-1">{ASSISTENTE_NAV.map(navLink)}</ul>
            <ul className="mt-1 flex flex-col gap-1">{ASSISTENTE_BOTTOM_NAV.map(navLink)}</ul>
          </nav>

          <div className="shrink-0 px-3 pb-2">
            <AgentsNav collapsed={collapsed} onNavigate={onClose} />
          </div>

          <div className="shrink-0 border-t border-border p-3">
            <DropdownMenu>
              <DropdownMenuTrigger
                aria-label={collapsed ? name : undefined}
                className={cn(
                  "flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-muted/60 focus:bg-muted/60 focus:outline-none data-popup-open:bg-muted/60",
                  collapsed && "lg:mx-auto lg:size-11 lg:justify-center lg:gap-0 lg:rounded-xl lg:p-0"
                )}
              >
                <Avatar className="size-8 shrink-0">
                  {profile?.avatar_url ? <AvatarImage src={profile.avatar_url} alt={profile.full_name ?? t("defaultAvatar")} /> : null}
                  <AvatarFallback className="bg-primary/10 text-sm font-medium text-primary">
                    {profile?.full_name?.charAt(0)?.toUpperCase() ?? profile?.email?.charAt(0)?.toUpperCase() ?? "U"}
                  </AvatarFallback>
                </Avatar>
                <span className={cn("min-w-0 flex-1 truncate text-sm font-medium text-foreground", collapsed && "lg:hidden")}>
                  {name}
                </span>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align={collapsed ? "start" : "end"}
                side="top"
                sideOffset={6}
                className="min-w-56 bg-popover text-popover-foreground ring-border"
              >
                <DropdownMenuItem
                  render={
                    <Link
                      href="/settings?tab=profile"
                      onClick={onClose}
                      className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
                    />
                  }
                >
                  <User className="size-4" />
                  {t("menuProfile")}
                </DropdownMenuItem>
                <DropdownMenuItem
                  render={
                    <Link
                      href="/settings?tab=whatsapp"
                      onClick={onClose}
                      className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
                    />
                  }
                >
                  <Settings className="size-4" />
                  {t("menuSettings")}
                </DropdownMenuItem>
                <UiModeMenuItem />
                <DropdownMenuSeparator className="bg-border" />
                <DropdownMenuItem
                  onClick={signOut}
                  className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
                >
                  <LogOut className="size-4" />
                  {t("menuSignOut")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </TooltipProvider>
      </aside>
    </>
  );
}
