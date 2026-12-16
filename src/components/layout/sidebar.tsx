"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { BRAND_LOGO_SIZES, resolveBrand } from "@/lib/branding/brand";
import { useWorkspacePermissions } from "@/hooks/use-workspace-permissions";
import type { WorkspacePermission } from "@/lib/auth/permissions";
import { useAuth } from "@/hooks/use-auth";
import { useTotalUnread } from "@/hooks/use-total-unread";
import { useUnreadNotifications } from "@/hooks/use-unread-notifications";
import {
  Bell,
  Bot,
  Crown,
  GitBranch,
  LayoutDashboard,
  LogOut,
  Megaphone,
  MessageSquare,
  Radio,
  Settings,
  Shield,
  User,
  UserCog,
  Users,
  UsersRound,
  Workflow,
  X,
  Zap,
} from "lucide-react";
import { hasMinRole, type AccountRole } from "@/lib/auth/roles";

// Per-role chip metadata used in the sidebar's account strip + the
// Members tab roster. Keeping this near both consumers in a single
// place avoids drift between the two surfaces — when a designer
// wants to recolour "agent" rows, this is the one diff.
const ROLE_CHIP: Record<
  AccountRole,
  { icon: typeof Crown; labelKey: string; className: string }
> = {
  owner: {
    icon: Crown,
    labelKey: "roleOwner",
    // Amber: scarce, immutable, "the boss" — gets visual emphasis.
    className:
      "border-amber-500/40 bg-amber-500/10 text-amber-300",
  },
  admin: {
    icon: Shield,
    labelKey: "roleAdmin",
    // Primary-tinted: significant but not as scarce as owner.
    className:
      "border-primary/40 bg-primary/10 text-primary",
  },
  supervisor: {
    icon: UsersRound,
    labelKey: "roleSupervisor",
    className: "border-primary/40 bg-primary/10 text-primary",
  },
  agent: {
    icon: UserCog,
    labelKey: "roleAgent",
    // Neutral slate: the operational default.
    className:
      "border-border bg-muted text-foreground",
  },
  viewer: {
    icon: User,
    labelKey: "roleViewer",
    // Muted slate: read-only role; visually quieter than agent.
    className:
      "border-border bg-card text-muted-foreground",
  },
};
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

interface NavItem {
  href: string;
  labelKey: string;
  icon: typeof LayoutDashboard;
  /**
   * When true, the nav row renders a small "Beta" chip after the label.
   * Purely informational — doesn't affect routing or access.
   */
  beta?: boolean;
  /**
   * Minimum role to see this row. Omitted = every role. Flows and AI
   * Agents are configuration/automation-building surfaces reserved for
   * admin+ — the underlying pages redirect agent/viewer away too (see
   * useRequireRole), this just keeps the link from appearing at all.
   */
  minRole?: AccountRole;
  permission?: WorkspacePermission;
}

const navItems: NavItem[] = [
  { href: "/dashboard", labelKey: "dashboard", icon: LayoutDashboard, permission: "reports.read" },
  { href: "/inbox", labelKey: "inbox", icon: MessageSquare, permission: "conversations.read" },
  { href: "/notifications", labelKey: "notifications", icon: Bell },
  { href: "/contacts", labelKey: "contacts", icon: Users, permission: "contacts.read" },
  { href: "/pipelines", labelKey: "pipelines", icon: GitBranch, permission: "pipeline.read" },
  { href: "/campaigns", labelKey: "campaigns", icon: Megaphone, permission: "reports.read" },
  { href: "/broadcasts", labelKey: "broadcasts", icon: Radio },
  { href: "/automations", labelKey: "automations", icon: Zap },
  { href: "/flows", labelKey: "flows", icon: Workflow, beta: true, minRole: "admin" },
  { href: "/agents", labelKey: "aiAgents", icon: Bot, minRole: "admin" },
];

const bottomNavItems = [
  { href: "/settings", labelKey: "settings", icon: Settings },
];

interface SidebarProps {
  /** Controlled on mobile by the Header's hamburger button. Ignored on lg+. */
  open?: boolean;
  onClose?: () => void;
}

import { useTranslations } from "next-intl";

export function Sidebar({ open = false, onClose }: SidebarProps) {
  const t = useTranslations("Sidebar");
  const pathname = usePathname();
  const { profile, profileLoading, account, accountRole, signOut } = useAuth();

  // Fail closed: while the role is still loading, gated items stay
  // hidden rather than flashing in and then disappearing once the
  // real (insufficient) role resolves.
  const { can } = useWorkspacePermissions();
  const visibleNavItems = navItems.filter((item) => {
    if (item.permission && !can(item.permission)) return false;
    if (!item.minRole) return true;
    if (profileLoading || !accountRole) return false;
    return hasMinRole(accountRole, item.minRole);
  });
  const totalUnread = useTotalUnread();
  const unreadNotifications = useUnreadNotifications();
  // The account's own branding, falling back to the product name when
  // this account hasn't configured any (migration 043).
  const brand = resolveBrand(account, t("title"));

  // Set when the logo URL fails to load, so we render the default mark
  // instead of a broken image. Keyed off the URL so uploading a new
  // logo after a failure gets a fresh attempt.
  const [logoFailed, setLogoFailed] = useState(false);
  useEffect(() => {
    setLogoFailed(false);
  }, [brand.logoUrl]);

  // Only surface the account name in the footer strip when it actually
  // carries information, which is now two separate conditions:
  //
  //   - A branded account already shows its name at the top of the
  //     sidebar, so repeating it here is pure duplication in a 240px
  //     column.
  //   - A solo user's personal account is named after them (the 017
  //     signup trigger seeds it from `full_name`), so it would just
  //     duplicate the user name in the footer below.
  //
  // Wait for the profile fetch to settle first, otherwise the strip
  // flashes in once the row resolves (a layout jump).
  const showAccountName =
    !profileLoading &&
    !!account?.name &&
    !brand.isCustom &&
    account.name !== profile?.full_name;

  // Deliberately independent of the name. This chip is the only place
  // a user can see their own role, and tying it to the name strip
  // meant the owner of a solo account never saw theirs at all.
  const showRoleChip = !profileLoading && !!accountRole;

  // Close the drawer when route changes — users opened it to navigate,
  // so once they pick a destination the drawer should get out of the way.
  useEffect(() => {
    onClose?.();
    // Only pathname drives this — onClose identity doesn't need to re-run it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  // Lock body scroll and allow Escape to close while the drawer is open on
  // mobile. No-ops on desktop because the sidebar isn't positioned there.
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  return (
    <>
      {/* Backdrop — only exists on mobile and only when open. Clicking
          it closes the drawer. Hidden from lg+ since the sidebar is
          part of the main flex row there. */}
      <button
        type="button"
        aria-label={t("closeMenu")}
        onClick={onClose}
        className={cn(
          "fixed inset-0 z-30 bg-background/70 backdrop-blur-sm transition-opacity lg:hidden",
          open
            ? "pointer-events-auto opacity-100"
            : "pointer-events-none opacity-0",
        )}
      />

      <aside
        className={cn(
          // Mobile: fixed drawer that slides in from the left.
          "fixed inset-y-0 left-0 z-40 flex h-full w-64 flex-col border-r border-border bg-card",
          "transition-[transform,visibility] duration-200 ease-out will-change-transform",
          // A closed drawer must also leave the tab order and the
          // accessibility tree, not just slide off screen.
          open ? "translate-x-0" : "-translate-x-full max-lg:invisible",
          // Desktop: static, always visible — reset all the mobile framing.
          "lg:static lg:z-0 lg:w-60 lg:translate-x-0 lg:transition-none",
        )}
        aria-label="Primary"
      >
        {/* Logo row. On mobile we put a close button here; on desktop the
            close button is hidden since the sidebar is always-visible. */}
        {(() => {
          const sizeConfig = BRAND_LOGO_SIZES[brand.logoSize] || BRAND_LOGO_SIZES.sm;
          const showLogo = brand.displayMode === "logo" || brand.displayMode === "both";
          const showText = brand.displayMode === "text" || brand.displayMode === "both";

          return (
            <div className={cn("flex shrink-0 items-center justify-between gap-2 border-b border-border px-4", sizeConfig.container)}>
              <Link href="/dashboard" className="flex items-center gap-2 overflow-hidden">
                {showLogo && (
                  brand.logoUrl && !logoFailed ? (
                    // object-contain, not cover: a customer's logo is rarely
                    // square and cropping it is worse than letterboxing it.
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={brand.logoUrl}
                      alt=""
                      className={cn("shrink-0 rounded-lg object-contain", sizeConfig.logo)}
                      // A logo deleted straight out of the bucket would
                      // otherwise leave a broken-image icon as the brand
                      // mark. Fall back to the default square instead.
                      onError={() => setLogoFailed(true)}
                    />
                  ) : (
                    <div className={cn("flex shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground", sizeConfig.logo)}>
                      <MessageSquare className={sizeConfig.icon} />
                    </div>
                  )
                )}
                {showText && (
                  <span className="truncate text-sm font-semibold text-foreground">
                    {brand.title}
                  </span>
                )}
              </Link>
              <button
                type="button"
                onClick={onClose}
                aria-label={t("closeMenu")}
                className="flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground lg:hidden"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          );
        })()}

        {/* Main navigation */}
        <nav className="flex-1 overflow-y-auto px-3 py-4">
          <ul className="flex flex-col gap-1">
            {visibleNavItems.map((item) => {
              const isActive =
                pathname === item.href ||
                (item.href !== "/dashboard" && pathname.startsWith(item.href));

              const showUnreadDot =
                item.href === "/inbox" && totalUnread > 0 && !isActive;

              // Unlike the inbox dot, the notifications count stays visible
              // even while the page is active — it reflects unread state
              // (cleared by marking notifications read), not "currently
              // viewing this section".
              const showNotificationBadge =
                item.href === "/notifications" && unreadNotifications > 0;

              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    className={cn(
                      // Taller on mobile so fingers can hit the row reliably (≥44px).
                      "flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors lg:py-2",
                      isActive
                        ? "bg-primary/10 text-primary"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    <item.icon className="h-4 w-4" />
                    <span className="flex-1">{t(item.labelKey as string)}</span>
                    {item.beta && (
                      <span
                        aria-label={t("beta")}
                        className="rounded-full border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-amber-300"
                      >
                        {t("beta")}
                      </span>
                    )}
                    {showUnreadDot && (
                      <span
                        aria-label={t("unreadConversations", { count: totalUnread })}
                        className="relative flex h-2 w-2"
                      >
                        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-75" />
                        <span className="relative inline-flex h-2 w-2 rounded-full bg-primary" />
                      </span>
                    )}
                    {showNotificationBadge && (
                      <span
                        aria-label={t("unreadNotifications", { count: unreadNotifications })}
                        className="flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground"
                      >
                        {unreadNotifications > 9 ? "9+" : unreadNotifications}
                      </span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>

          <div className="my-4 border-t border-border" />

          <ul className="flex flex-col gap-1">
            {bottomNavItems.map((item) => {
              const isActive = pathname.startsWith(item.href);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    className={cn(
                      "flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors lg:py-2",
                      isActive
                        ? "bg-primary/10 text-primary"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    <item.icon className="h-4 w-4" />
                    {t(item.labelKey as string)}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        {/* User section */}
        <div className="shrink-0 border-t border-border p-3">
          {/* Account strip. The name and the role chip are gated
              separately (see `showAccountName` / `showRoleChip`): the
              name is hidden when it would duplicate the brand above or
              the user's own name below, while the chip is the only
              place a user can see their own role and so always shows.
              The container appears when either half has something. */}
          {showAccountName || showRoleChip ? (
            <div className="mb-2 flex items-center gap-2 px-3 text-xs text-muted-foreground">
              {showAccountName && account?.name ? (
                <>
                  <UsersRound className="size-3.5 shrink-0" />
                  {/* `title=` exposes the full name on hover when it
                      gets truncated (long account names + narrow
                      sidebars). Cheap a11y win. */}
                  <span className="truncate" title={account.name}>
                    {account.name}
                  </span>
                </>
              ) : null}
              {showRoleChip && accountRole ? (
                // Always render the chip — owners used to be
                // invisible here, which made them indistinguishable
                // from admins at a glance. Now everyone sees their
                // role (with a colour cue) regardless of tier.
                (() => {
                  const meta = ROLE_CHIP[accountRole];
                  const Icon = meta.icon;
                  return (
                    <span
                      className={cn(
                        "inline-flex shrink-0 items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider",
                        // Push right only when there's a name to sit
                        // beside; alone it would float against the
                        // edge with an unexplained gap to its left.
                        showAccountName && "ml-auto",
                        meta.className,
                      )}
                    >
                      <Icon className="size-3" />
                      {t(meta.labelKey as string)}
                    </span>
                  );
                })()
              ) : null}
            </div>
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors hover:bg-muted/60 focus:bg-muted/60 focus:outline-none data-popup-open:bg-muted/60">
              <Avatar className="size-8 shrink-0">
                {profile?.avatar_url ? (
                  <AvatarImage
                    src={profile.avatar_url}
                    alt={profile.full_name ?? t("defaultAvatar")}
                  />
                ) : null}
                <AvatarFallback className="bg-primary/10 text-sm font-medium text-primary">
                  {profile?.full_name?.charAt(0)?.toUpperCase() ??
                    profile?.email?.charAt(0)?.toUpperCase() ??
                    "U"}
                </AvatarFallback>
              </Avatar>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-foreground">
                  {profile?.full_name ?? t("defaultUser")}
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  {profile?.email ?? ""}
                </p>
              </div>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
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
      </aside>
    </>
  );
}
