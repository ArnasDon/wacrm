"use client";

import { useEffect, useRef } from "react";
import { SetupCard } from "@/components/shell/setup-card";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { BellIcon, RobotIcon as BotIcon, AddressBookIcon as ContactRoundIcon, DotsThreeVerticalIcon as EllipsisVerticalIcon, HouseIcon, TrayIcon as InboxIcon, KanbanIcon, SignOutIcon as LogOutIcon, PaperPlaneTiltIcon as SendIcon, GearIcon as SettingsIcon, UserIcon, FlowArrowIcon as WorkflowIcon, LightningIcon as ZapIcon, type Icon as PhosphorIcon } from "@phosphor-icons/react";
import { useAuth } from "@/hooks/use-auth";
import { useTotalUnread } from "@/hooks/use-total-unread";
import { useUnreadNotifications } from "@/hooks/use-unread-notifications";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";

type NavItem = { href: string; label: string; icon: PhosphorIcon; badge?: number; beta?: boolean };

function isActive(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(href + "/");
}

function NavGroup({ label, items, pathname }: { label?: string; items: NavItem[]; pathname: string }) {
  return (
    <SidebarGroup>
      {label && <SidebarGroupLabel className="text-[11px] font-semibold tracking-wider uppercase text-muted-foreground/80">{label}</SidebarGroupLabel>}
      <SidebarGroupContent>
        <SidebarMenu>
          {items.map((item) => (
            <SidebarMenuItem key={item.href}>
              <SidebarMenuButton
                tooltip={item.label}
                isActive={isActive(pathname, item.href)}
                render={<Link href={item.href} />}
                className="text-muted-foreground hover:bg-sidebar-accent/70 data-active:text-foreground data-active:shadow-card data-active:ring-1 data-active:ring-border data-active:[&>svg]:text-brand"
              >
                <item.icon />
                <span>{item.label}</span>
              </SidebarMenuButton>
              {item.badge ? (
                <SidebarMenuBadge className="bg-[#D81413] text-white peer-data-active/menu-button:text-white">
                  {item.badge > 99 ? "99+" : item.badge}
                </SidebarMenuBadge>
              ) : item.beta ? (
                <SidebarMenuBadge className="text-muted-foreground">Beta</SidebarMenuBadge>
              ) : null}
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}

/**
 * ef.chat app sidebar, built on the shadcn sidebar (dashboard-01 / sidebar-07
 * pattern): collapses to an icon rail (Cmd+B), grouped nav, user menu.
 */
export function AppSidebar(props: React.ComponentProps<typeof Sidebar>) {
  const t = useTranslations("Sidebar");
  const pathname = usePathname();
  const { profile, account, signOut } = useAuth();
  const totalUnread = useTotalUnread();
  const unreadNotifications = useUnreadNotifications();
  const { isMobile, open, setOpen } = useSidebar();

  // Inbox needs width for 4 panes: collapse to the icon rail there, and
  // restore on the way out only if we were the ones who collapsed it.
  const autoCollapsed = useRef(false);
  useEffect(() => {
    const inInbox = pathname.startsWith("/inbox");
    if (inInbox && open) {
      autoCollapsed.current = true;
      setOpen(false);
    } else if (!inInbox && autoCollapsed.current) {
      autoCollapsed.current = false;
      setOpen(true);
    }
    // Only route changes drive this; `open` changes from the user must not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  const main: NavItem[] = [
    { href: "/dashboard", label: t("navHome"), icon: HouseIcon },
    { href: "/inbox", label: t("inbox"), icon: InboxIcon, badge: totalUnread },
    { href: "/notifications", label: t("notifications"), icon: BellIcon, badge: unreadNotifications },
  ];
  const customers: NavItem[] = [
    { href: "/contacts", label: t("contacts"), icon: ContactRoundIcon },
    { href: "/pipelines", label: t("navDeals"), icon: KanbanIcon },
  ];
  const engage: NavItem[] = [
    { href: "/broadcasts", label: t("navCampaigns"), icon: SendIcon },
    { href: "/automations", label: t("automations"), icon: ZapIcon },
    { href: "/flows", label: t("flows"), icon: WorkflowIcon, beta: true },
    { href: "/agents", label: t("aiAgents"), icon: BotIcon },
  ];

  const name = profile?.full_name ?? t("defaultUser");
  const initial = (profile?.full_name ?? profile?.email ?? "U").charAt(0).toUpperCase();

  return (
    <Sidebar collapsible="icon" {...props}>
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" render={<Link href="/dashboard" />}>
              <span className="flex aspect-square size-8 items-center justify-center rounded-lg bg-[#D81413] text-sm font-bold text-white">
                ef
              </span>
              <span className="grid flex-1 text-left leading-tight">
                <span className="truncate font-semibold">
                  {/* ef.form-style wordmark: the dot in brand red */}
                  ef<span className="text-[#D81413]">.</span>chat
                </span>
                <span className="truncate text-xs text-muted-foreground">{account?.name ?? name}</span>
              </span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent>
        <NavGroup items={main} pathname={pathname} />
        <NavGroup label={t("sectionCustomers")} items={customers} pathname={pathname} />
        <NavGroup label={t("sectionEngage")} items={engage} pathname={pathname} />
        <SidebarGroup className="mt-auto">
          <SidebarGroupContent>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton
                  tooltip={t("settings")}
                  isActive={pathname.startsWith("/settings")}
                  render={<Link href="/settings" />}
                >
                  <SettingsIcon />
                  <span>{t("settings")}</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>

      <SidebarFooter>
        <SetupCard />
        <SidebarMenu>
          <SidebarMenuItem>
            <DropdownMenu>
              <DropdownMenuTrigger render={<SidebarMenuButton size="lg" className="aria-expanded:bg-muted" />}>
                <Avatar className="size-8 rounded-lg">
                  {profile?.avatar_url ? <AvatarImage src={profile.avatar_url} alt={name} /> : null}
                  <AvatarFallback className="rounded-lg">{initial}</AvatarFallback>
                </Avatar>
                <span className="grid flex-1 text-left text-sm leading-tight">
                  <span className="truncate font-medium">{name}</span>
                  <span className="truncate text-xs text-muted-foreground">{profile?.email ?? ""}</span>
                </span>
                <EllipsisVerticalIcon className="ml-auto size-4" />
              </DropdownMenuTrigger>
              <DropdownMenuContent className="min-w-56" side={isMobile ? "bottom" : "right"} align="end" sideOffset={4}>
                <DropdownMenuGroup>
                  <DropdownMenuLabel className="font-normal">
                    <span className="block truncate text-sm font-medium text-foreground">{name}</span>
                    <span className="block truncate text-xs text-muted-foreground">{profile?.email ?? ""}</span>
                  </DropdownMenuLabel>
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                <DropdownMenuGroup>
                  <DropdownMenuItem render={<Link href="/settings?tab=profile" />}>
                    <UserIcon />
                    {t("menuProfile")}
                  </DropdownMenuItem>
                  <DropdownMenuItem render={<Link href="/settings?tab=whatsapp" />}>
                    <SettingsIcon />
                    {t("menuSettings")}
                  </DropdownMenuItem>
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={signOut}>
                  <LogOutIcon />
                  {t("menuSignOut")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  );
}
