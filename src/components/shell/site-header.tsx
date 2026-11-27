"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { BellIcon } from "@phosphor-icons/react";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { CommandMenu } from "@/components/layout/command-menu";
import { ModeToggle } from "@/components/layout/mode-toggle";

// First path segment -> Header i18n key for the section crumb.
const SECTION_KEYS: Record<string, string> = {
  dashboard: "navHome",
  inbox: "inbox",
  notifications: "notifications",
  contacts: "contacts",
  pipelines: "navDeals",
  broadcasts: "navCampaigns",
  automations: "automations",
  flows: "flows",
  agents: "aiAgents",
  settings: "settings",
};

// Last path segment -> Header i18n key for the page crumb (ids -> "Details").
function subCrumbKey(parts: string[]): string | null {
  if (parts.length < 2) return null;
  const last = parts[parts.length - 1];
  return ({ new: "crumbNew", edit: "crumbEdit", logs: "crumbLogs", runs: "crumbRuns" } as Record<string, string>)[last] ?? "crumbDetails";
}

export function SiteHeader() {
  const t = useTranslations("Header");
  const nav = useTranslations("Sidebar");
  const pathname = usePathname();
  const parts = pathname.split("/").filter(Boolean);
  const section = parts[0] ?? "dashboard";
  const sectionLabel = nav((SECTION_KEYS[section] ?? "navHome") as "navHome");
  const sub = subCrumbKey(parts);

  return (
    <header className="flex h-(--header-height) shrink-0 items-center gap-2 border-b transition-[width,height] ease-linear">
      <div className="flex w-full items-center gap-1 px-4 lg:gap-2 lg:px-6">
        <SidebarTrigger className="-ml-1" />
        <Separator orientation="vertical" className="mx-2 h-4 data-vertical:self-auto" />
        <Breadcrumb className="min-w-0">
          <BreadcrumbList>
            {sub ? (
              <>
                <BreadcrumbItem className="hidden md:block">
                  <BreadcrumbLink render={<Link href={`/${section}`} />}>{sectionLabel}</BreadcrumbLink>
                </BreadcrumbItem>
                <BreadcrumbSeparator className="hidden md:block" />
                <BreadcrumbItem>
                  <BreadcrumbPage>{t(sub as "crumbNew")}</BreadcrumbPage>
                </BreadcrumbItem>
              </>
            ) : (
              <BreadcrumbItem>
                <BreadcrumbPage>{sectionLabel}</BreadcrumbPage>
              </BreadcrumbItem>
            )}
          </BreadcrumbList>
        </Breadcrumb>
        <div className="ml-auto flex items-center gap-1.5">
          <CommandMenu />
          <Button variant="ghost" size="icon" nativeButton={false} render={<Link href="/notifications" />} aria-label={t("notifications")}>
            <BellIcon />
          </Button>
          <ModeToggle className="size-8 [&_svg]:size-4" />
        </div>
      </div>
    </header>
  );
}
