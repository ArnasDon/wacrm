"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { Bot, BriefcaseBusiness, ChevronRight, LayoutDashboard, LogOut, Megaphone, Moon, Phone, Radio, Scale, Settings, Sun, Users, Workflow, Zap } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { useTheme } from "@/hooks/use-theme";
import { useWorkspacePermissions } from "@/hooks/use-workspace-permissions";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { PwaControls } from "@/components/pwa/pwa-controls";

export default function MorePage() {
  const t = useTranslations("Mobile");
  const nav = useTranslations("Sidebar");
  const { account, isAdmin, isOwner, accountRole, signOut } = useAuth();
  const { can } = useWorkspacePermissions();
  const { mode, toggleMode } = useTheme();
  const name = account?.brand_name || account?.name || "WACRM";
  const role = accountRole ? `role${accountRole[0].toUpperCase()}${accountRole.slice(1)}` : null;
  const groups = [
    { label: "management", links: [
      { href: "/contacts", label: "contacts", icon: Users, visible: can("contacts.read") },
      { href: "/pipelines", label: "pipelines", icon: BriefcaseBusiness, visible: can("pipeline.read") },
      { href: "/dashboard", label: "dashboard", icon: LayoutDashboard, visible: can("reports.read") },
    ] },
    { label: "tools", links: [
      { href: "/campaigns", label: "campaigns", icon: Megaphone, visible: true },
      { href: "/broadcasts", label: "broadcasts", icon: Radio, visible: true },
      { href: "/automations", label: "automations", icon: Zap, visible: true },
      { href: "/flows", label: "flows", icon: Workflow, visible: isAdmin || isOwner },
      { href: "/agents", label: "aiAgents", icon: Bot, visible: isAdmin || isOwner },
    ] },
  ];

  return (
    <div className="mx-auto max-w-2xl px-1 pb-4">
      <div className="flex items-center gap-4 pt-2 pb-6">
        <Avatar className="size-14"><AvatarImage src={account?.logo_url ?? undefined} alt="" /><AvatarFallback className="bg-primary-soft text-primary">{name.slice(0, 2).toUpperCase()}</AvatarFallback></Avatar>
        <div><h2 className="font-semibold text-lg">{name}</h2>{role && <p className="text-muted-foreground mt-1 text-xs">{t("workspaceRole", { role: nav(role) })}</p>}</div>
      </div>
      {groups.map(({ label, links }) => links.some((link) => link.visible) && (
        <section key={label} className="mb-5">
          <h3 className="text-muted-foreground text-[11px] font-semibold tracking-wide uppercase">{t(label)}</h3>
          {links.filter((link) => link.visible).map(({ href, label, icon: Icon }) => (
            <Link key={href} href={href} className="flex min-h-12 items-center gap-3 border-b text-sm">
              <Icon className="text-muted-foreground size-5" /> {nav(label)} <ChevronRight className="text-muted-foreground ml-auto size-4" />
            </Link>
          ))}
        </section>
      ))}
      <section>
        <h3 className="text-muted-foreground text-[11px] font-semibold tracking-wide uppercase">{t("preferences")}</h3>
        <button type="button" onClick={toggleMode} className="flex min-h-12 w-full items-center gap-3 border-b text-left text-sm">
          {mode === "dark" ? <Moon className="text-muted-foreground size-5" /> : <Sun className="text-muted-foreground size-5" />}
          {t("appearance")} <span className="text-muted-foreground ml-auto text-xs">{t(mode === "dark" ? "dark" : "light")}</span>
        </button>
        <PwaControls />
        {(can("calls.control") || can("calls.read_team") || can("calls.read_own") || can("transcripts.configure")) && (
          <Link href="/settings?tab=calls" className="flex min-h-12 items-center gap-3 border-b text-sm"><Phone className="text-muted-foreground size-5" />{t("callSettings")}<ChevronRight className="text-muted-foreground ml-auto size-4" /></Link>
        )}
        <Link href="/settings" className="flex min-h-12 items-center gap-3 border-b text-sm"><Settings className="text-muted-foreground size-5" />{nav("settings")}<ChevronRight className="text-muted-foreground ml-auto size-4" /></Link>
        {/* Un texto, no una pantalla: fuera del router. */}
        <a href="/more/licenses" target="_blank" rel="noopener" className="flex min-h-12 items-center gap-3 border-b text-sm"><Scale className="text-muted-foreground size-5" />{t("licenses")}<ChevronRight className="text-muted-foreground ml-auto size-4" /></a>
        <button type="button" onClick={() => void signOut()} className="flex min-h-12 w-full items-center gap-3 text-left text-sm"><LogOut className="text-muted-foreground size-5" />{nav("menuSignOut")}</button>
      </section>
    </div>
  );
}
