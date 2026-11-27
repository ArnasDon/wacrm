"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { BellIcon as Bell, RobotIcon as Bot, FileTextIcon as FileText, GitBranchIcon as GitBranch, KeyIcon as KeyRound, SquaresFourIcon as LayoutDashboard, ChatIcon as MessageSquare, PlusIcon as Plus, RadioIcon as Radio, MagnifyingGlassIcon as Search, GearIcon as Settings, DeviceMobileIcon as Smartphone, UsersIcon as Users, UsersIcon as UsersRound, FlowArrowIcon as Workflow, LightningIcon as Zap } from "@phosphor-icons/react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

type Item = { id: string; label: string; href: string; icon: typeof Search; group: "pages" | "actions" | "settings" };

/**
 * ⌘K / Ctrl+K jump menu: type to filter pages and common actions, arrow keys
 * to move, Enter to open. Plain filter over a fixed list, no fuzzy lib needed.
 */
export function CommandMenu() {
  const t = useTranslations("Command");
  const nav = useTranslations("Sidebar");
  const router = useRouter();
  const [open, setOpenRaw] = useState(false);
  const [query, setQueryRaw] = useState("");
  // Reset selection and query in the handlers, not in effects
  // (react-hooks/set-state-in-effect).
  const setOpen = (next: boolean | ((o: boolean) => boolean)) => {
    setOpenRaw((o) => {
      const v = typeof next === "function" ? next(o) : next;
      if (!v) setQueryRaw("");
      return v;
    });
    setActive(0);
  };
  const setQuery = (q: string) => {
    setQueryRaw(q);
    setActive(0);
  };
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  const items = useMemo<Item[]>(
    () => [
      { id: "dashboard", label: nav("dashboard"), href: "/dashboard", icon: LayoutDashboard, group: "pages" },
      { id: "inbox", label: nav("inbox"), href: "/inbox", icon: MessageSquare, group: "pages" },
      { id: "notifications", label: nav("notifications"), href: "/notifications", icon: Bell, group: "pages" },
      { id: "contacts", label: nav("contacts"), href: "/contacts", icon: Users, group: "pages" },
      { id: "pipelines", label: nav("pipelines"), href: "/pipelines", icon: GitBranch, group: "pages" },
      { id: "broadcasts", label: nav("broadcasts"), href: "/broadcasts", icon: Radio, group: "pages" },
      { id: "automations", label: nav("automations"), href: "/automations", icon: Zap, group: "pages" },
      { id: "flows", label: nav("flows"), href: "/flows", icon: Workflow, group: "pages" },
      { id: "agents", label: nav("aiAgents"), href: "/agents", icon: Bot, group: "pages" },
      { id: "new-broadcast", label: t("newBroadcast"), href: "/broadcasts/new", icon: Plus, group: "actions" },
      { id: "new-automation", label: t("newAutomation"), href: "/automations/new", icon: Plus, group: "actions" },
      { id: "whatsapp", label: t("whatsapp"), href: "/settings?tab=whatsapp", icon: Smartphone, group: "settings" },
      { id: "templates", label: t("templates"), href: "/settings?tab=templates", icon: FileText, group: "settings" },
      { id: "members", label: t("members"), href: "/settings?tab=members", icon: UsersRound, group: "settings" },
      { id: "api", label: t("apiKeys"), href: "/settings?tab=api", icon: KeyRound, group: "settings" },
      { id: "settings", label: nav("settings"), href: "/settings", icon: Settings, group: "settings" },
    ],
    [t, nav],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? items.filter((i) => i.label.toLowerCase().includes(q)) : items;
  }, [items, query]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const go = (item: Item | undefined) => {
    if (!item) return;
    setOpen(false);
    router.push(item.href);
  };

  const onInputKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, filtered.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      go(filtered[active]);
    }
  };

  const groups = (["pages", "actions", "settings"] as const)
    .map((g) => ({ g, rows: filtered.map((item, index) => ({ item, index })).filter((r) => r.item.group === g) }))
    .filter((x) => x.rows.length);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="hidden h-8 w-56 items-center gap-2 rounded-md border border-border bg-card px-2.5 text-[13px] text-muted-foreground transition-colors hover:border-foreground/20 hover:text-foreground md:flex"
      >
        <Search className="size-3.5" />
        <span className="flex-1 text-left">{t("placeholder")}</span>
        <kbd className="rounded border border-border bg-muted px-1 font-sans text-[10px] font-medium">⌘K</kbd>
      </button>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={t("placeholder")}
        className="flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground md:hidden"
      >
        <Search className="size-4" />
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent showCloseButton={false} className="top-[20%] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-lg">
          <DialogTitle className="sr-only">{t("placeholder")}</DialogTitle>
          <div className="flex items-center gap-2 border-b border-border px-3">
            <Search className="size-4 text-muted-foreground" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={onInputKey}
              placeholder={t("placeholder")}
              className="h-11 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
            />
          </div>
          <div ref={listRef} className="max-h-80 overflow-y-auto p-1.5">
            {groups.length === 0 && <p className="px-3 py-6 text-center text-sm text-muted-foreground">{t("empty")}</p>}
            {groups.map(({ g, rows }) => (
              <div key={g} className="mb-1 last:mb-0">
                <p className="px-2 pt-2 pb-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground/80">{t(`group.${g}`)}</p>
                {rows.map(({ item, index }) => (
                  <button
                    key={item.id}
                    type="button"
                    data-index={index}
                    onMouseMove={() => setActive(index)}
                    onClick={() => go(item)}
                    className={cn(
                      "flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-[13px]",
                      index === active ? "bg-muted text-foreground" : "text-foreground/80",
                    )}
                  >
                    <item.icon className="size-4 text-muted-foreground" />
                    {item.label}
                  </button>
                ))}
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
