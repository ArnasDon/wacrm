"use client";

import { ArrowsDownUpIcon as ArrowDownUp, RobotIcon as Bot, ChecksIcon as CheckCheck, CaretDownIcon as ChevronDown, CaretLeftIcon as ChevronLeft, CaretRightIcon as ChevronRight, DownloadIcon as Download, FunnelIcon as Filter, TrayIcon as Inbox, ListBulletsIcon as LayoutList, EnvelopeIcon as Mail, MegaphoneIcon as Megaphone, ChatCircleIcon as MessageCircle, DotsThreeIcon as MoreHorizontal, PhoneIcon as Phone, PlusIcon as Plus, MagnifyingGlassIcon as Search, PaperPlaneTiltIcon as Send, TagIcon as Tag, TrashIcon as Trash2, UserIcon as UserRound, UsersIcon as Users, FlowArrowIcon as Workflow, XIcon as X } from "@phosphor-icons/react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { fallbackTint } from "@/lib/avatar-tint";
import { EmptyState, PageHeader, Panel, Toolbar } from "@/components/ds/layout";
import { Delta, IconChip, KeyValues, Pill, StatCard, Timeline, type Tone } from "@/components/ds/data";
import { cn } from "@/lib/utils";

// Living reference for the ef.chat design system. Every block below is the
// real component, so this page is the visual test for docs/DESIGN.md.
// All names and numbers are examples.

const SWATCHES = [
  { name: "Frame", token: "--sidebar", note: "Sidebar + outer edge" },
  { name: "Canvas", token: "--background", note: "Page behind cards" },
  { name: "Card", token: "--card", note: "Every block" },
  { name: "Muted", token: "--muted", note: "Inputs, chips, hover" },
  { name: "Ink", token: "--primary", note: "Buttons, text" },
  { name: "Brand red", token: "--brand", note: "You are here, needs you" },
];

const TONES: { tone: Tone; label: string; use: string }[] = [
  { tone: "good", label: "Delivered", use: "Success, read, active" },
  { tone: "info", label: "Sending", use: "In progress, info" },
  { tone: "warn", label: "Pending", use: "Waiting, review" },
  { tone: "bad", label: "Failed", use: "Error, blocked" },
  { tone: "violet", label: "Marketing", use: "Category" },
  { tone: "orange", label: "Utility", use: "Category" },
  { tone: "neutral", label: "Draft", use: "Default, off" },
];

const ROWS = [
  { name: "Ananya Menon", phone: "+91 98470 11223", company: "Malabar Spice Co.", status: ["good", "Opted in"] as const, tags: ["VIP"], last: "2m ago" },
  { name: "Rahul Nair", phone: "+91 90370 44821", company: "Kochi Kitchens", status: ["warn", "Window closing"] as const, tags: ["Lead"], last: "21h ago" },
  { name: "Fatima Rasheed", phone: "+971 50 118 2290", company: "Dubai Dates LLC", status: ["good", "Opted in"] as const, tags: ["Wholesale", "VIP"], last: "1d ago" },
  { name: "Joseph Thomas", phone: "+91 94460 77310", company: "", status: ["bad", "Opted out"] as const, tags: [], last: "6d ago" },
  { name: "Meera Krishnan", phone: "+91 98950 66012", company: "Calicut Crafts", status: ["info", "New"] as const, tags: ["Lead"], last: "3h ago" },
];

export default function DesignSystemPage() {
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const toggle = (i: number) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });

  return (
    <div className="mx-auto max-w-6xl space-y-8 pb-24">
      <PageHeader
        title="Design system"
        description="Every screen uses these parts. Grey canvas, white cards, ink buttons, red for where you are and what needs you."
        actions={
          <>
            <Button variant="outline"><Download />Export</Button>
            <Button><Plus />New campaign</Button>
          </>
        }
      />

      {/* Foundations */}
      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <Panel title="Surfaces and colour" description="Three surface levels so blocks separate at a glance">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {SWATCHES.map((s) => (
              <div key={s.name} className="overflow-hidden rounded-lg border border-border">
                <div className="h-14 border-b border-border" style={{ background: `var(${s.token})` }} />
                <div className="px-3 py-2">
                  <p className="text-[13px] font-medium text-foreground">{s.name}</p>
                  <p className="text-xs text-muted-foreground">{s.note}</p>
                </div>
              </div>
            ))}
          </div>
        </Panel>
        <Panel title="Type" description="Manrope. Root 15px">
          <div className="space-y-3">
            <p className="text-2xl font-semibold tracking-tight">1,284 <span className="text-sm font-normal text-muted-foreground">KPI 24px</span></p>
            <p className="text-xl font-semibold tracking-tight">Page title <span className="text-sm font-normal text-muted-foreground">20px</span></p>
            <p className="text-sm font-semibold">Panel title <span className="font-normal text-muted-foreground">14px semibold</span></p>
            <p className="text-[13px]">Body and table text <span className="text-muted-foreground">13px</span></p>
            <p className="text-xs text-muted-foreground">Meta, timestamps, hints 12px</p>
            <p className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">Section label 11px</p>
          </div>
        </Panel>
      </div>

      {/* Tones */}
      <Panel title="Colour with meaning" description="Pills for state, icon chips for category. Never colour for decoration">
        <div className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
          {TONES.map((t) => (
            <div key={t.tone} className="flex items-center gap-3">
              <IconChip icon={MessageCircle} tone={t.tone} />
              <div className="min-w-0">
                <Pill tone={t.tone}>{t.label}</Pill>
                <p className="mt-1 text-xs text-muted-foreground">{t.use}</p>
              </div>
            </div>
          ))}
        </div>
      </Panel>

      {/* Buttons */}
      <Panel title="Buttons and controls">
        <div className="flex flex-wrap items-center gap-2">
          <Button><Send />Send campaign</Button>
          <Button variant="outline"><Filter />Filter</Button>
          <Button variant="secondary">Save draft</Button>
          <Button variant="ghost">Cancel</Button>
          <Button variant="destructive"><Trash2 />Delete</Button>
          <Button variant="outline" size="icon" aria-label="More"><MoreHorizontal /></Button>
          <Tabs defaultValue="open">
            <TabsList>
              <TabsTrigger value="open">Open</TabsTrigger>
              <TabsTrigger value="closed">Closed</TabsTrigger>
            </TabsList>
          </Tabs>
          <div className="relative w-56">
            <Search className="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input placeholder="Search contacts" className="pl-8" />
          </div>
        </div>
      </Panel>

      {/* KPI row */}
      <section className="space-y-3">
        <h2 className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">Stat cards</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard icon={Send} tone="info" label="Messages sent" value="12,480" delta={12.5} hint="vs last 30 days" />
          <StatCard icon={CheckCheck} tone="good" label="Read rate" value="78.2%" delta={4.1} hint="9,760 read" />
          <StatCard icon={Inbox} tone="violet" label="Open chats" value="34" delta={-8.3} invertDelta hint="12 waiting on you" />
          <StatCard icon={Megaphone} tone="orange" label="Campaign cost" value="₹4,210" delta={2.4} invertDelta hint="₹0.34 per message" />
        </div>
      </section>

      {/* List page pattern */}
      <section className="space-y-3">
        <h2 className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">List page: toolbar + table panel</h2>
        <Toolbar
          end={
            <>
              <Button variant="outline"><Download />Export</Button>
              <Button><Plus />Add contact</Button>
            </>
          }
        >
          <Button variant="outline"><LayoutList />Table view<ChevronDown className="text-muted-foreground" /></Button>
          <Button variant="outline"><Filter />Filter</Button>
          <Button variant="outline"><ArrowDownUp />Sort</Button>
          <div className="relative w-full sm:w-64">
            <Search className="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input placeholder="Search name, phone, company" className="pl-8" />
          </div>
        </Toolbar>
        <Panel flush title="All contacts" count={1284} icon={Users}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-[13px]">
              <thead>
                <tr className="border-b border-border bg-card-2 text-left text-xs text-muted-foreground">
                  <th className="w-10 py-2.5 pl-4"><Checkbox aria-label="Select all" /></th>
                  <th className="py-2.5 pr-3 font-medium"><span className="inline-flex items-center gap-1.5"><UserRound className="size-3.5" />Name</span></th>
                  <th className="py-2.5 pr-3 font-medium"><span className="inline-flex items-center gap-1.5"><Phone className="size-3.5" />Phone</span></th>
                  <th className="py-2.5 pr-3 font-medium">Company</th>
                  <th className="py-2.5 pr-3 font-medium">Status</th>
                  <th className="py-2.5 pr-3 font-medium"><span className="inline-flex items-center gap-1.5"><Tag className="size-3.5" />Tags</span></th>
                  <th className="py-2.5 pr-4 text-right font-medium">Last message</th>
                </tr>
              </thead>
              <tbody>
                {ROWS.map((r, i) => {
                  const on = selected.has(i);
                  return (
                    <tr
                      key={r.name}
                      className={cn(
                        "relative border-b border-border last:border-0 hover:bg-muted/50",
                        on && "bg-brand-soft hover:bg-brand-soft",
                      )}
                    >
                      <td className="relative py-2.5 pl-4">
                        {on && <span aria-hidden className="absolute inset-y-0 left-0 w-0.5 bg-brand" />}
                        <Checkbox checked={on} onCheckedChange={() => toggle(i)} aria-label={`Select ${r.name}`} />
                      </td>
                      <td className="py-2.5 pr-3">
                        <span className="flex items-center gap-2.5 font-medium text-foreground">
                          <span className={cn("flex size-7 items-center justify-center rounded-full text-xs font-semibold", fallbackTint(r.name))}>{r.name[0]}</span>
                          {r.name}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums text-muted-foreground">{r.phone}</td>
                      <td className="py-2.5 pr-3 text-foreground">{r.company || <span className="text-muted-foreground">-</span>}</td>
                      <td className="py-2.5 pr-3"><Pill tone={r.status[0]}>{r.status[1]}</Pill></td>
                      <td className="py-2.5 pr-3">
                        <span className="flex gap-1">
                          {r.tags.map((t) => <Pill key={t} tone={t === "VIP" ? "violet" : t === "Lead" ? "info" : "orange"} dot={false}>{t}</Pill>)}
                        </span>
                      </td>
                      <td className="py-2.5 pr-4 text-right text-muted-foreground">{r.last}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between border-t border-border px-4 py-2.5 text-xs text-muted-foreground">
            <span>Showing 1 to 5 of 1,284</span>
            <span className="flex items-center gap-1">
              <Button variant="outline" size="icon-sm" aria-label="Previous"><ChevronLeft /></Button>
              {[1, 2, 3].map((n) => (
                <Button key={n} variant={n === 1 ? "default" : "ghost"} size="icon-sm">{n}</Button>
              ))}
              <span className="px-1">…</span>
              <Button variant="ghost" size="icon-sm">26</Button>
              <Button variant="outline" size="icon-sm" aria-label="Next"><ChevronRight /></Button>
            </span>
          </div>
          {selected.size > 0 && (
            <div className="fixed bottom-6 left-1/2 z-40 flex -translate-x-1/2 items-center gap-1 rounded-xl border border-border bg-popover p-1.5 pl-3 shadow-lg">
              <span className="pr-2 text-[13px] font-medium">{selected.size} selected</span>
              <Button variant="ghost" size="sm"><Tag />Add tag</Button>
              <Button variant="ghost" size="sm"><Megaphone />Send campaign</Button>
              <Button variant="ghost" size="sm" className="text-destructive"><Trash2 />Delete</Button>
              <Button variant="ghost" size="icon-sm" aria-label="Clear selection" onClick={() => setSelected(new Set())}><X /></Button>
            </div>
          )}
        </Panel>
      </section>

      {/* Detail pattern */}
      <section className="space-y-3">
        <h2 className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">Detail panels: key values + activity</h2>
        <div className="grid gap-4 lg:grid-cols-[1fr_1.3fr]">
          <Panel
            title="Ananya Menon"
            description="Malabar Spice Co."
            actions={<Button variant="ghost" size="icon-sm" aria-label="More"><MoreHorizontal /></Button>}
          >
            <KeyValues
              items={[
                { label: "Status", icon: CheckCheck, value: <Pill tone="good">Opted in</Pill> },
                { label: "Phone", icon: Phone, value: "+91 98470 11223" },
                { label: "Email", icon: Mail, value: "ananya@malabarspice.in" },
                { label: "Owner", icon: UserRound, value: "Akhil" },
                { label: "Lifetime value", value: <span className="tabular-nums">₹48,200 <Delta value={18} /></span> },
              ]}
            />
          </Panel>
          <Panel title="Activity" icon={Workflow} actions={<Button variant="ghost" size="sm">View all</Button>}>
            <Timeline
              items={[
                { id: "1", icon: MessageCircle, tone: "good", title: "Replied to Diwali offer", time: "Today, 10:42", body: "Is the 2 kg cardamom pack in stock? Need 20 for the shop." },
                { id: "2", icon: Megaphone, tone: "orange", title: "Received campaign: Diwali offer", time: "Today, 09:00" },
                { id: "3", icon: Bot, tone: "violet", title: "AI agent handed over to Akhil", time: "Yesterday, 18:15", body: "Asked about bulk pricing. Needs a human quote." },
              ]}
            />
          </Panel>
        </div>
      </section>

      {/* Empty */}
      <Panel title="Empty state">
        <EmptyState
          icon={Megaphone}
          title="No campaigns yet"
          hint="Send an approved template to a segment of your contacts."
          action={<Button><Plus />New campaign</Button>}
        />
      </Panel>
    </div>
  );
}
