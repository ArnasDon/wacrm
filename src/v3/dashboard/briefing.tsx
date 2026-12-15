"use client";

// src/v3/dashboard/briefing.tsx
// "Today's briefing": WhatsApp-desktop style. Task list on the left, selected task
// shown as a chat on the right. Tasks are BUILT FROM the dashboard data, so when the
// data becomes real the briefing becomes real too.

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { Bell, Check, FileText, MessageSquare, Send, Wallet } from "lucide-react";
import { isWalletModeClient } from "@/lib/billing/mode";
import type { DashboardV3Data } from "./dashboard-types";
import { inr, rupee } from "./dashboard-types";
import { SampleChip } from "./bits";

type Impact = "hi" | "md" | "fx";
type Msg =
  | { kind: "bub"; body: ReactNode; btns?: { label: string; href?: string }[] }
  | { kind: "card"; title: string; rows: [string, string][] };

export interface BriefTask {
  id: string;
  icon: "send" | "chat" | "bell" | "file" | "wallet" | "check";
  tone: "green" | "rose" | "amber" | "violet" | "blue";
  impact: Impact;
  pill: string;
  title: string;
  sum: string;
  time: string;
  sub: string;
  done?: boolean;
  thread: Msg[];
}

const ICONS = { send: Send, chat: MessageSquare, bell: Bell, file: FileText, wallet: Wallet, check: Check } as const;

/** Build the task list from dashboard data. Pure function. */
export function buildBriefingTasks(d: DashboardV3Data): BriefTask[] {
  const a = d.attention, na = d.nextAction, f = d.funnel;
  const unreplied = Math.max(f.read - f.replied, 0);
  const tasks: BriefTask[] = [];

  if (unreplied > 0) {
    tasks.push({
      id: "leak", icon: "send", tone: "green", impact: "hi", pill: "High",
      title: "Follow up people who read", sum: `${inr(unreplied)} read but did not reply`, time: "Now", sub: "High impact · revenue",
      thread: [
        { kind: "bub", body: (<><span className="imp hi">High impact · revenue</span><p><b>Biggest leak: read → reply.</b> {inr(unreplied)} people read your messages but did not reply.</p>{na.segment > 0 ? <p>The <b>{inr(na.segment)} who read twice</b> are your warmest group. A follow-up with a button should bring about <b>{inr(na.estReplies)} replies</b> for ≈ {rupee(na.estCost)} ({rupee(na.costPerReply)} each).</p> : <p>A short follow-up with a button often brings some of them back.</p>}</>) },
        ...(na.segment > 0 ? [{ kind: "card" as const, title: "Segment preview", rows: [["Read twice, no reply", inr(na.segment)], ["Estimated replies", `≈ ${inr(na.estReplies)}`], ["Estimated cost", rupee(na.estCost)], ["Cost per reply", rupee(na.costPerReply)]] as [string, string][] }] : []),
        { kind: "bub", body: d.bestNote ? <p>Best time for this group: <b>{d.bestNote}</b> (your highest reply window).</p> : <p>Pick a time when your customers are usually online.</p>, btns: [{ label: "Create follow-up", href: na.href }] },
      ],
    });
  }

  if (a.repliesPending > 0) {
    tasks.push({
      id: "wait", icon: "chat", tone: "rose", impact: "hi", pill: "High",
      title: `${a.repliesPending} customers are waiting`, sum: `${a.expiringSoon} expire within 3 hours`, time: "Now", sub: "High impact · customers waiting",
      thread: [
        { kind: "bub", body: (<><span className="imp hi">High impact · customers</span><p><b>{a.repliesPending} customers are waiting for a reply.</b> WhatsApp allows free-text replies only within 24 hours of their last message.</p></>) },
        { kind: "card", title: "Closest to expiring", rows: d.queue.waiting.filter((w) => w.tone !== "g").map((w) => [w.name, w.tone === "r" ? "Expired · template only" : w.tag] as [string, string]) },
        { kind: "bub", body: <p>Reply from the inbox before each 24-hour window closes.</p>, btns: [{ label: "Reply now", href: "/inbox" }] },
      ],
    });
  }

  if (a.failed > 0) {
    tasks.push({
      id: "fail", icon: "bell", tone: "amber", impact: "md", pill: "Medium",
      title: `${a.failed} messages failed`, sum: a.failedCap > 0 ? `${a.failedCap} hit the marketing limit` : "See the campaign for reasons", time: "Now", sub: "Medium · delivery",
      thread: [
        { kind: "bub", body: (<><span className="imp md">Medium · delivery</span><p><b>{a.failed} messages failed this week.</b>{a.failedCap > 0 ? <> {a.failedCap} of them hit WhatsApp&apos;s per-person marketing limit (error 131049).</> : null}</p><p>Keep campaigns to the same people at least 3 days apart to avoid it.</p></>) },
        ...(a.failedCap + a.failedNotOnWa + a.failedPaused + a.failedOther > 0 ? [{ kind: "card" as const, title: "Why they failed", rows: [["Per-person marketing limit", String(a.failedCap)], ["Not on WhatsApp", String(a.failedNotOnWa)], ["Template paused", String(a.failedPaused)], ["Other", String(a.failedOther)]] as [string, string][] }] : []),
        { kind: "bub", body: <p>Leave a few days between campaigns to the same people, and exclude anyone messaged recently.</p>, btns: [{ label: "See broadcasts", href: "/broadcasts" }] },
      ],
    });
  }

  if (a.rejectedTemplates.length > 0) {
    tasks.push({
      id: "tpl", icon: "file", tone: "violet", impact: "fx", pill: "Fix",
      title: `${a.rejectedTemplates.length} template${a.rejectedTemplates.length === 1 ? " was" : "s were"} rejected`,
      sum: a.rejectedTemplates.map((t) => t.name).join(", "), time: "Now", sub: "Fix · templates",
      thread: [
        { kind: "bub", body: (<><span className="imp lo">Fix · templates</span><p><b>{a.rejectedTemplates.length} template{a.rejectedTemplates.length === 1 ? " needs" : "s need"} changes before Meta approves {a.rejectedTemplates.length === 1 ? "it" : "them"}.</b></p></>) },
        { kind: "card", title: "Rejected", rows: a.rejectedTemplates.map((t) => [t.name, t.reason] as [string, string]) },
        { kind: "bub", body: <p>Open Templates to edit the wording and send it to Meta again.</p>, btns: [{ label: "Fix and resubmit", href: "/settings?tab=templates" }] },
      ],
    });
  }

  if (isWalletModeClient() && a.runwayDays > 0 && a.runwayDays < 30) {
    tasks.push({
      id: "wallet", icon: "wallet", tone: "blue", impact: "md", pill: "Medium",
      title: `Wallet lasts about ${a.runwayDays} days`, sum: `${rupee(a.balance)} at ${rupee(a.perDay)} per day`, time: "Now", sub: "Medium · wallet",
      thread: [
        { kind: "bub", body: (<><span className="imp md">Medium · wallet</span><p><b>Your wallet covers about {a.runwayDays} days</b> at the current spend.</p></>) },
        { kind: "card", title: "Wallet", rows: [["Balance", rupee(a.balance)], ["Average spend / day", rupee(a.perDay)], ["Planned this week", rupee(a.plannedThisWeek)], ["Runs out around", a.runsOutOn]] },
        { kind: "bub", body: <p>Top up before it runs out so a campaign is not paused.</p>, btns: [{ label: "Top up", href: "/billing" }] },
      ],
    });
  }

  // A finished campaign worth celebrating (best reply rate among completed ones).
  const best = d.campaigns
    .filter((c) => c.status === "Completed" && c.repliesPct != null)
    .sort((x, y) => (y.repliesPct ?? 0) - (x.repliesPct ?? 0))[0];
  if (best) {
    tasks.push({
      id: "done1", icon: "check", tone: "green", impact: "fx", pill: "", done: true,
      title: `${best.name} finished`, sum: `${best.repliesPct}% replied, your best this week`, time: "Yesterday", sub: "Completed",
      thread: [
        { kind: "bub", body: (<><span className="imp ok">Done</span><p><b>{best.name} finished.</b> {inr(best.sent)} sent{best.deliveredPct != null ? `, ${best.deliveredPct}% delivered` : ""}, <b>{best.repliesPct}% replied</b>. It is your best-performing campaign this week.</p></>), btns: [{ label: "View report", href: "/broadcasts" }] },
      ],
    });
  }

  return tasks;
}

interface Props {
  data: DashboardV3Data;
  tasks: BriefTask[];
  doneIds: Set<string>;
  onDone: (id: string) => void;
  collapsed: boolean;
  toast: (m: string) => void;
}

const Tick = () => (
  <svg className="tick read" viewBox="0 0 16 11"><path d="M1 6l3 3 6-7M6 8l1 1 6-7" /></svg>
);

export function Briefing({ data, tasks, doneIds, onDone, collapsed, toast }: Props) {
  const [sel, setSel] = useState<string>(tasks[0]?.id ?? "");
  const [filter, setFilter] = useState<"all" | "high" | "done">("all");
  const [mobileOpen, setMobileOpen] = useState(false);
  const [banner, setBanner] = useState(true);
  const [extra, setExtra] = useState<Record<string, { me: string; reply?: boolean }[]>>({});
  const [draft, setDraft] = useState("");
  const thRef = useRef<HTMLDivElement>(null);
  const secRef = useRef<HTMLElement>(null);

  const isDone = (t: BriefTask) => !!t.done || doneIds.has(t.id);
  const visible = useMemo(() => tasks.filter((t) => (filter === "all" ? true : filter === "high" ? t.impact === "hi" && !isDone(t) : isDone(t))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tasks, filter, doneIds]);
  const openCount = tasks.filter((t) => !isDone(t)).length;
  const cur = tasks.find((t) => t.id === sel) ?? tasks[0];

  useEffect(() => { if (!tasks.find((t) => t.id === sel) && tasks[0]) setSel(tasks[0].id); }, [tasks, sel]);
  useEffect(() => { if (thRef.current) thRef.current.scrollTop = thRef.current.scrollHeight; }, [sel, extra]);
  useEffect(() => { if (!collapsed) setTimeout(() => secRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 40); }, [collapsed]);

  const send = (e: React.FormEvent) => {
    e.preventDefault();
    const v = draft.trim();
    if (!v || !cur) return;
    setExtra((x) => ({ ...x, [cur.id]: [...(x[cur.id] ?? []), { me: v }] }));
    setDraft("");
    setTimeout(() => setExtra((x) => ({ ...x, [cur.id]: [...(x[cur.id] ?? []), { me: "", reply: true }] })), 500);
  };

  const renderBtns = (btns?: { label: string; href?: string }[]) =>
    btns ? (
      <div className="qb">
        {btns.map((b) => b.href
          ? <Link key={b.label} href={b.href}>{b.label}</Link>
          : <a key={b.label} href="#" onClick={(e) => { e.preventDefault(); toast(`${b.label} (coming soon)`); }}>{b.label}</a>)}
      </div>
    ) : null;

  return (
    <section id="briefing" ref={secRef} className={`bf${collapsed ? " collapsed" : ""}`}>
      <div className="sec-t" style={{ marginTop: 18 }}>
        <h2>Today&apos;s briefing<SampleChip flag={data.sample.attn} /></h2>
        <span>Ranked by impact on revenue</span>
      </div>
      <div className={`bwin${mobileOpen ? " open" : ""}`}>
        <aside className="wd-l" aria-label="Tasks">
          <div className="wd-lh"><b>Tasks</b><span className="muted">{openCount} open</span></div>
          <div className="wd-chips" role="group" aria-label="Filter tasks">
            {(["all", "high", "done"] as const).map((f) => (
              <button key={f} type="button" className={filter === f ? "on" : ""} onClick={() => setFilter(f)}>
                {f === "all" ? "All" : f === "high" ? "High impact" : "Done"}
              </button>
            ))}
          </div>
          {banner && (
            <div className="wd-ban">
              <div className="bi"><Bell className="ico" aria-hidden /></div>
              <div><b>Get this on WhatsApp</b><span>Daily briefing at 9 AM on your number. <a href="#" onClick={(e) => { e.preventDefault(); toast("Daily briefing (coming soon)"); }}>Turn on ›</a></span></div>
              <button type="button" aria-label="Dismiss" onClick={() => setBanner(false)}>✕</button>
            </div>
          )}
          <div className="wd-list" role="listbox">
            {visible.length === 0 && <div className="wd-empty">Nothing here. You are all caught up.</div>}
            {visible.map((t) => {
              const Icon = ICONS[t.icon];
              const dn = isDone(t);
              return (
                <div key={t.id} className="wd-row" role="option" aria-selected={t.id === sel} tabIndex={0}
                  onClick={() => { setSel(t.id); setMobileOpen(true); }}
                  onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSel(t.id); setMobileOpen(true); } }}>
                  <div className={`wd-av ${t.tone}`}><Icon className="ico" aria-hidden /></div>
                  <div className="wd-m">
                    <div className="r1"><b>{t.title}</b><span className="tm">{dn ? "Done" : t.time}</span></div>
                    <div className="r2">
                      <p>{dn ? <Tick /> : null}<span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{dn ? "Marked done" : t.sum}</span></p>
                      {dn ? null : <span className={`pr ${t.impact}`}>{t.pill}</span>}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </aside>

        <section className="wd-r" aria-label="Task detail">
          {cur ? (
            <>
              <div className="wd-rh">
                <button type="button" className="wd-back" aria-label="Back to tasks" onClick={() => setMobileOpen(false)}>←</button>
                <div className={`wd-av ${cur.tone}`}>{(() => { const I = ICONS[cur.icon]; return <I className="ico" aria-hidden />; })()}</div>
                <div className="wd-rt"><b>{cur.title}</b><span>{cur.sub}</span></div>
                <button type="button" className="btn sm" onClick={() => toast("Assign to a teammate (coming soon)")}>Assign ▾</button>
                <button type="button" className="btn sm" onClick={() => toast("Snoozed until tomorrow (demo)")}>Snooze</button>
                {!isDone(cur) && <button type="button" className="btn sm primary" onClick={() => { onDone(cur.id); toast("Task marked done"); }}>Mark done ✓✓</button>}
              </div>
              <div className="wd-th wall" ref={thRef}>
                <div className="dchip">Today</div>
                {cur.thread.map((m, i) => m.kind === "bub" ? (
                  <div key={i} className="bub in">{m.body}<div className="t">now</div>{renderBtns(m.btns)}</div>
                ) : (
                  <div key={i} className="dcard">
                    <div className="ct">{m.title}</div>
                    {m.rows.map((r) => <div key={r[0]} className="kv"><span>{r[0]}</span><b>{r[1]}</b></div>)}
                  </div>
                ))}
                {(extra[cur.id] ?? []).map((x, i) => x.reply
                  ? <div key={`r${i}`} className="bub in"><p>Got it. Soon I will answer this from your own account data.</p><div className="t">now</div></div>
                  : <div key={`m${i}`} className="bub out">{x.me}</div>)}
              </div>
              <form className="wd-cmp" onSubmit={send}>
                <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Ask the assistant about this task" aria-label="Ask the assistant" />
                <button className="btn primary" type="submit">Send</button>
              </form>
            </>
          ) : (
            <div className="wd-empty">Nothing needs you right now.</div>
          )}
        </section>
      </div>
    </section>
  );
}

/** Used by the tab bar for the red dot. */
export const countOpen = (tasks: BriefTask[], done: Set<string>) => tasks.filter((t) => !t.done && !done.has(t.id)).length;
