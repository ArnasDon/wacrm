"use client";

// src/v3/dashboard/sections.tsx
// Every dashboard section except the funnel hero and the briefing.
// Each one reads ONLY from `data` (see data.ts), so wiring real numbers never touches the markup.

import { useState, type CSSProperties, type PointerEvent } from "react";
import Link from "next/link";
import {
  Bot, Calculator, FileText, Link2, MessageSquare, QrCode, Send, ShoppingBag, Type,
} from "lucide-react";
import type { CampaignRow, DashboardV3Data } from "./dashboard-types";
import { inr, rupee } from "./dashboard-types";
import { SecTitle } from "./bits";
import { isWalletModeClient } from "@/lib/billing/mode";

type Rx = CSSProperties & { "--rx"?: string; "--ry"?: string };

/** 3D tilt on hover (pointer only, off for reduced motion). */
function tilt(k: number) {
  const reduce = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduce) return {};
  return {
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      const el = e.currentTarget, r = el.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5;
      el.style.setProperty("--ry", (x * 12 * k).toFixed(2) + "deg");
      el.style.setProperty("--rx", (-y * 9 * k).toFixed(2) + "deg");
    },
    onPointerLeave: (e: PointerEvent<HTMLElement>) => {
      e.currentTarget.style.removeProperty("--rx");
      e.currentTarget.style.removeProperty("--ry");
    },
  };
}

function Spark({ values, color }: { values: number[]; color: string }) {
  if (values.length < 2) return <svg className="spark" viewBox="0 0 100 28" preserveAspectRatio="none" />;
  const mn = Math.min(...values), mx = Math.max(...values), r = mx - mn || 1;
  const pts = values.map((y, i) => `${(i * 100) / (values.length - 1)},${26 - ((y - mn) / r) * 22}`).join(" ");
  return (
    <svg className="spark" viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden>
      <polyline points={pts} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

const TONE_COLOR: Record<string, string> = {
  green: "var(--brand)", teal: "var(--teal)", blue: "var(--blue)", violet: "var(--violet)", amber: "var(--amber)", rose: "var(--rose)",
};

// ───────────────────────── Setup ─────────────────────────
export function SetupSection({ data }: { data: DashboardV3Data }) {
  const s = data.setup;
  if (s.steps.every((x) => x.done)) return null; // hides itself at 5 of 5
  const done = s.steps.filter((x) => x.done).length;
  const nextIdx = s.steps.findIndex((x) => !x.done);
  return (
    <section className="card s3d" aria-label="Setup progress" {...tilt(0.3)}>
      <div className="hd">
        <h2>Finish setup <span className="muted" style={{ fontWeight: 500 }}>· {done} of {s.steps.length} done</span></h2>
        <div style={{ width: 180 }}><div className="meter"><i style={{ width: `${(done / s.steps.length) * 100}%` }} /></div></div>
      </div>
      <div className="setup">
        {s.steps.map((x, i) => (
          <div key={x.title} className={`step${x.done ? " done" : i === nextIdx ? " next" : ""}`}>
            <div className="n">{x.done ? "✓" : i + 1}</div>
            <b>{x.title}</b>
            <span>{x.sub}</span>
            {i === nextIdx && x.href ? <Link href={x.href}>{x.cta}</Link> : null}
          </div>
        ))}
      </div>
    </section>
  );
}

// ───────────────────────── Needs attention ─────────────────────────
export function AttentionSection({ data }: { data: DashboardV3Data }) {
  const a = data.attention;
  const total = Math.max(1, a.failedCap + a.failedNotOnWa + a.failedPaused + a.failedOther);
  const tplTotal = a.rejectedTemplates.length + a.inReview + 8; // visual only
  const rejW = Math.round((a.rejectedTemplates.length / tplTotal) * 100);
  const revW = Math.round((a.inReview / tplTotal) * 100);
  const runwayW = Math.min(100, Math.round((a.runwayDays / 30) * 100));
  return (
    <>
      <SecTitle title="Needs attention" flag={data.sample.attn} right={<span>{isWalletModeClient() ? 4 : 3} items</span>} />
      <div className="atn">
        <div className="big" {...tilt(1)}>
          <div className="bh"><span>Replies pending</span><Link href="/inbox" aria-label="Open inbox">↗</Link></div>
          <div className="bn num">{a.repliesPending}</div>
          <div className="bs">{a.expiringSoon} {a.expiringSoon === 1 ? "is" : "are"} inside the last 3 hours of the 24h window</div>
          {a.hoursBars.length > 0 && (
            <>
              <div className="mb" aria-label="Hours left per chat">
                {a.hoursBars.map((b, i) => <i key={i} className={b.hot ? "hot" : undefined} style={{ height: `${b.h}%` }} />)}
              </div>
              <div className="bl"><span>12h+</span><span>soonest to expire →</span></div>
            </>
          )}
        </div>

        <div className="sm rose" {...tilt(1)}>
          <div className="ic"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" /><path d="M12 7v6M12 16.5h.01" /></svg></div>
          <div className="k">Failed messages</div><div className="n num">{a.failed}</div>
          <div className="s">{a.failedCap > 0 ? `${a.failedCap} hit the per-user marketing cap` : a.failed > 0 ? "Open a campaign to see the reason for each contact" : "Nothing failed this week"}</div>
          <div className="mini">
            <i style={{ width: `${(a.failedCap / total) * 100}%`, background: "var(--rose)" }} />
            <i style={{ width: `${(a.failedNotOnWa / total) * 100}%`, background: "#E58E86" }} />
            <i style={{ width: `${((a.failedPaused + a.failedOther) / total) * 100}%`, background: "#F1C2BD" }} />
          </div>
          <Link href="/broadcasts">See reasons →</Link>
        </div>

        <div className="sm violet" {...tilt(1)}>
          <div className="ic"><svg viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /></svg></div>
          <div className="k">Templates</div><div className="n num">{a.rejectedTemplates.length} <small>rejected</small></div>
          <div className="s">{a.rejectedTemplates.map((t) => t.name).join(", ") || "None rejected"}{a.inReview ? ` · ${a.inReview} more in review` : ""}</div>
          <div className="mini">
            <i style={{ width: `${rejW}%`, background: "var(--violet)" }} />
            <i style={{ width: `${revW}%`, background: "#BBA9E0" }} />
            <i style={{ width: `${Math.max(0, 100 - rejW - revW)}%`, background: "var(--brand-200)" }} />
          </div>
          <Link href="/settings?tab=templates">Fix and resubmit →</Link>
        </div>

        {isWalletModeClient() && (
        <div className="sm blue" {...tilt(1)}>
          <div className="ic"><svg viewBox="0 0 24 24"><rect x="3" y="6" width="18" height="14" rx="3" /><path d="M3 10h18M16 15h2" /></svg></div>
          <div className="k">Wallet runway</div>
          <div className="n num">{a.runwayDays > 0 ? <>≈ {a.runwayDays} <small>days</small></> : rupee(Math.round(a.balance))}</div>
          <div className="s">{a.runwayDays > 0 ? `At ${rupee(a.perDay)} per day · balance ${rupee(a.balance)}` : "Current balance"}</div>
          <div className="mini">
            <i style={{ width: `${runwayW}%`, background: "var(--blue)" }} />
            <i style={{ width: `${100 - runwayW}%`, background: "var(--blue-200)" }} />
          </div>
          <Link href="/billing">Top up →</Link>
        </div>
        )}
      </div>
    </>
  );
}

// ───────────────────────── KPIs ─────────────────────────
export function KpiSection({ data, cards }: { data: DashboardV3Data; cards: boolean[] }) {
  const shown = data.kpis.filter((_, i) => cards[i]);
  const grid: CSSProperties | undefined = shown.length < 5 ? { gridTemplateColumns: `repeat(${shown.length},minmax(0,1fr))` } : undefined;
  return (
    <>
      <SecTitle id="results" title="Performance" flag={data.sample.kpi} right={<span>vs previous 7 days</span>} />
      <div className="grid g5" style={grid}>
        {data.kpis.map((k, i) => cards[i] ? (
          <div key={k.label} className={`t ${k.tone}`}>
            <div className="k">{k.label}</div><div className="v num">{k.value}</div>
            {k.delta ? <span className={`delta ${k.deltaTone}`}>{k.delta}</span> : null}
            <Spark values={k.spark} color={TONE_COLOR[k.tone]} />
          </div>
        ) : null)}
      </div>
    </>
  );
}

// ───────────────────────── Volume + failures ─────────────────────────
export function VolumeSection({ data }: { data: DashboardV3Data }) {
  const v = data.volume;
  const max = Math.max(1000, Math.ceil(Math.max(...v.map((r) => r.sent), 1) / 1000) * 1000);
  const step = 72, fails = data.attention;
  const reasons = [
    { label: "Marketing cap reached (131049)", hint: "Customer already got many marketing messages", n: fails.failedCap },
    { label: "Not on WhatsApp", hint: "Number invalid or unregistered", n: fails.failedNotOnWa },
    { label: "Template paused", hint: "Quality dropped", n: fails.failedPaused },
    { label: "Other", hint: "", n: fails.failedOther },
  ];
  const reasonsKnown = reasons.some((r) => r.n > 0);
  const hasVolume = v.some((r) => r.sent > 0 || r.failed > 0);
  const summary = hasVolume ? `${v.reduce((a, b) => (b.sent > a.sent ? b : a)).day} peaks at ${inr(Math.max(...v.map((r) => r.sent)))} sent` : "";
  return (
    <>
      <SecTitle title="Message volume" flag={data.sample.vol} right={<span>Sent, read and failed per day</span>} />
      <div className="grid g2">
        <section className="card">
          <div className="hd"><h2>Last 7 days</h2>
            <div className="legend"><span><i style={{ background: "var(--brand-100)" }} />Sent</span><span><i style={{ background: "var(--brand)" }} />Read</span><span><i style={{ background: "var(--rose)" }} />Failed</span></div>
          </div>
          <div className="bd">
            {!hasVolume ? <p className="muted" style={{ margin: "6px 0 12px" }}>No broadcasts sent in the last 7 days. Daily bars appear here after your next send.</p> : null}
            <svg viewBox="0 0 560 200" width="100%" role="img" aria-label={`Sent, read and failed messages per day. ${summary}`} style={{ display: "block" }}>
              <g stroke="var(--line)" strokeDasharray="2 4"><path d="M36 20H550M36 70H550M36 120H550" /></g>
              <g fill="var(--ink-3)" fontSize="11" textAnchor="end">
                <text x="28" y="24">{Math.round(max / 1000)}k</text>
                <text x="28" y="74">{Math.round((max * 2) / 3000)}k</text>
                <text x="28" y="124">{Math.round(max / 3000)}k</text>
                <text x="28" y="174">0</text>
              </g>
              {v.map((r, i) => {
                const x = 52 + i * step, h1 = (r.sent / max) * 150, h2 = (r.read / max) * 150, h3 = Math.max((r.failed / max) * 150 * 3, 3);
                return (
                  <g key={r.day}>
                    <rect x={x} y={170 - h1} width="18" height={h1} rx="2" fill="var(--brand-100)"><title>{r.day} sent {r.sent}</title></rect>
                    <rect x={x + 20} y={170 - h2} width="18" height={h2} rx="2" fill="var(--brand)"><title>{r.day} read {r.read}</title></rect>
                    <rect x={x + 40} y={170 - h3} width="8" height={h3} rx="2" fill="var(--rose)"><title>{r.day} failed {r.failed}</title></rect>
                    <text x={x + 24} y="190" textAnchor="middle" fontSize="11" fill="var(--ink-3)">{r.day}</text>
                  </g>
                );
              })}
            </svg>
          </div>
        </section>
        <section className="card">
          <div className="hd"><h2>Why messages failed</h2><span className="chip bad">{fails.failed}</span></div>
          {reasonsKnown ? reasons.map((r) => (
            <div key={r.label} className="li"><div className="w"><b>{r.label}</b><span>{r.hint}</span></div><b className="num">{r.n}</b></div>
          )) : (
            <div className="bd"><p className="muted">{fails.failed > 0 ? "Open the campaign to see why each message failed." : "No failed messages in the last 7 days."}</p></div>
          )}
        </section>
      </div>
    </>
  );
}

// ───────────────────────── Wallet + spend + billing ─────────────────────────
export function MoneySection({ data, onTopUp }: { data: DashboardV3Data; onTopUp: () => void }) {
  const [tab, setTab] = useState<"sp" | "bl">("sp");
  const w = data.wallet, sp = data.spend, bl = data.billing;
  const mn = w.spark.length ? Math.min(...w.spark) : 0, mx = w.spark.length ? Math.max(...w.spark) : 0, r = mx - mn || 1;
  const pts = w.spark.map((y, i) => `${(i * 200) / Math.max(1, w.spark.length - 1)},${34 - ((y - mn) / r) * 26}`).join(" ");
  const rupeeMain = Math.floor(w.balance), paise = (w.balance - rupeeMain).toFixed(2).slice(1);
  const mk = sp.rows.filter((x) => x.amount > 0).reduce((a, b) => a + b.amount, 0) || 1;
  return (
    <>
      <SecTitle id="money" title="Wallet, spend and billing" flag={data.sample.money} right={<Link href="/billing">All invoices</Link>} />
      <div className="grid g11">
        {isWalletModeClient() && (
        <section className="wal" aria-label="Wallet balance">
          <div className="wt"><span>Wallet balance</span><span className="wp">INR</span></div>
          <div className="wb num">₹{inr(rupeeMain)}<small>{paise}</small></div>
          {(w.toppedUp || w.daysLeft > 0) && (
            <div className="wd">
              {w.toppedUp ? <span className="wc">↗ {w.toppedUp}</span> : null}
              {w.daysLeft > 0 ? <span className="wc">≈ {w.daysLeft} days left</span> : null}
            </div>
          )}
          {w.spark.length > 1 && (
            <svg viewBox="0 0 200 40" preserveAspectRatio="none" className="wspark" aria-hidden>
              <polyline points={pts} fill="none" stroke="var(--brand)" strokeWidth="2.2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
            </svg>
          )}
          {w.cats.length > 0 && (
            <div className="wcat">
              {w.cats.map((c) => <div key={c.label}><span><i style={{ background: c.color }} />{c.label}</span><b className="num">{rupee(c.amount)}</b></div>)}
            </div>
          )}
          <div className="wbtns">
            <button type="button" className="wbtn solid" onClick={onTopUp}>＋ Top up</button>
            <Link className="wbtn" href="/billing">Auto-recharge</Link>
            <Link className="wbtn" href="/billing">Invoices</Link>
          </div>
        </section>
        )}

        <section className="card" aria-label="Spend and billing details">
          <div className="hd">
            <div className="tabs" role="tablist" style={{ border: 0 }}>
              <button type="button" role="tab" aria-selected={tab === "sp"} onClick={() => setTab("sp")}>Spend</button>
              <button type="button" role="tab" aria-selected={tab === "bl"} onClick={() => setTab("bl")}>Billing details</button>
            </div>
            <span className="muted" style={{ fontSize: 12.5 }}>Last 7 days</span>
          </div>

          {tab === "sp" ? (
            <div className="bd">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
                <span className="num" style={{ fontFamily: "var(--font-display)", fontSize: 24, fontWeight: 650 }}>{rupee(sp.total)}</span>
                {sp.budget > 0 ? <span className="muted" style={{ fontSize: 12.5 }}>{Math.round((sp.total / Math.max(1, sp.budget)) * 100)}% of {rupee(sp.budget)} weekly budget</span> : null}
              </div>
              <div className="meter" style={{ margin: "8px 0 12px" }}><i style={{ width: `${Math.min(100, (sp.total / Math.max(1, sp.budget)) * 100)}%` }} /></div>
              <div className="split">
                {sp.rows.filter((x) => x.amount > 0).map((x) => <i key={x.label} style={{ width: `${(x.amount / mk) * 100}%`, background: x.color }} />)}
              </div>
              {sp.rows.map((x) => (
                <div key={x.label} className="rowk">
                  <span className="l"><i style={{ background: x.color }} />{x.label}</span>
                  <span className="num">{rupee(x.amount)} · {x.msgs != null ? `${inr(x.msgs)} msgs` : x.note}</span>
                </div>
              ))}
              {sp.rows.length === 0 ? (
                <p className="muted" style={{ marginTop: 10 }}>Spend by message type is not tracked here yet. Open <Link href="/billing">Billing</Link> for your usage and invoices.</p>
              ) : (
                <div className="kpi3">
                  <div><span>Avg / day</span><b className="num">{sp.avgDay > 0 ? rupee(sp.avgDay) : "—"}</b></div>
                  <div><span>Cost per lead</span><b className="num">{sp.cpl > 0 ? `₹${sp.cpl.toFixed(2)}` : "—"}</b></div>
                  <div><span>Cost per reply</span><b className="num">{sp.cpr > 0 ? `₹${sp.cpr.toFixed(2)}` : "—"}</b></div>
                </div>
              )}
            </div>
          ) : (
            <div className="bd">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <div>
                  <b style={{ fontSize: 15 }}>{bl.plan}</b> {bl.status ? <span className="chip ok">{bl.status}</span> : null}
                  {bl.price > 0 ? <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>₹{inr(bl.price)} / month{bl.renews ? ` · renews ${bl.renews}` : ""}</div> : null}
                </div>
                <Link className="btn sm" href="/billing">Change plan</Link>
              </div>
              <div className="use">
                {bl.usage.map((u) => (
                  <div key={u.label}>
                    <span>{u.label}</span><b className="num">{inr(u.used)} / {inr(u.max)}</b>
                    <div className={`meter${u.warn ? " warn" : ""}`}><i style={{ width: `${Math.min(100, (u.used / Math.max(1, u.max)) * 100)}%` }} /></div>
                  </div>
                ))}
              </div>
              {bl.payment ? <div className="rowk"><span className="muted">Payment method</span><span>{bl.payment}</span></div> : null}
              {bl.gst ? <div className="rowk"><span className="muted">GST number</span><span className="mono">{bl.gst}</span></div> : null}
              {bl.lastInvoice ? <div className="rowk"><span className="muted">Last invoice</span><span>{bl.lastInvoice} · <span className="chip ok">Paid</span></span></div> : null}
              {bl.nextInvoice ? <div className="rowk"><span className="muted">Next invoice</span><span className="num">{bl.nextInvoice}</span></div> : null}
              <p className="muted" style={{ marginTop: 10 }}>Payment method, GST and invoices are on the <Link href="/billing">Billing</Link> page.</p>
            </div>
          )}
        </section>
      </div>
    </>
  );
}

// ───────────────────────── Campaigns ─────────────────────────
const STATUS_CHIP: Record<CampaignRow["status"], string> = {
  Completed: "ok", Sending: "info", Scheduled: "wait", Draft: "draft", Failed: "bad",
};
const dash = (n: number | null, suffix = "") => (n == null ? "—" : `${n}${suffix}`);

export function CampaignsSection({ data }: { data: DashboardV3Data }) {
  return (
    <>
      <SecTitle id="campaigns" title="Campaign performance" flag={data.sample.camp} right={<Link href="/broadcasts">All broadcasts</Link>} />
      <section className="card">
        {data.campaigns.length === 0 ? (
          <div className="bd" style={{ textAlign: "center" }}>
            <p className="muted">No campaigns yet. Send your first one to see results here.</p>
            <Link className="btn primary sm" href="/broadcasts/new" style={{ marginTop: 10 }}>New campaign</Link>
          </div>
        ) : (
          <div style={{ overflow: "auto" }}>
            <table>
              <thead>
                <tr>
                  <th>Campaign</th><th>Template</th><th className="r">Sent</th><th className="r">Delivered</th><th className="r">Read</th>
                  <th className="r">Replies</th><th className="r">Button clicks</th><th className="r">Cost</th><th>Status</th>
                </tr>
              </thead>
              <tbody>
                {data.campaigns.map((c) => (
                  <tr key={c.id}>
                    <td><b>{c.name}</b></td>
                    <td className="mono">{c.template}</td>
                    <td className="r num">{c.status === "Sending" ? `${inr(c.sent)} / ${inr(c.total)}` : inr(c.sent)}</td>
                    <td className="r num">{dash(c.deliveredPct, "%")}</td>
                    <td className="r num">{dash(c.readPct, "%")}</td>
                    <td className="r num">{dash(c.repliesPct, "%")}</td>
                    <td className="r num">{dash(c.clicksPct, "%")}</td>
                    <td className="r num">{c.cost == null ? "—" : rupee(c.cost)}</td>
                    <td><span className={`chip ${STATUS_CHIP[c.status]}`}>{c.statusNote ?? c.status}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

// ───────────────────────── Account health ─────────────────────────
export function HealthSection({ data }: { data: DashboardV3Data }) {
  const h = data.health;
  const limitPct = h.limitMax ? Math.min(100, (h.limitUsed / h.limitMax) * 100) : 0;
  const qTone = /high|green/i.test(h.quality) ? "green" : /medium|yellow/i.test(h.quality) ? "amber" : /low|red/i.test(h.quality) ? "rose" : "blue";
  return (
    <>
      <SecTitle id="health" title="Account health" flag={data.sample.health} right={<span>Protects your number from restrictions</span>} />
      <div className="grid g4">
        <div className={`t ${qTone}`}><div className="k">Quality rating</div><div className="v">{h.quality}</div><div className="s">{h.qualityNote}</div></div>
        <div className="t amber">
          <div className="k">Messaging limit</div>
          <div className="v num">{inr(h.limitUsed)}{h.limitMax ? ` / ${inr(h.limitMax)}` : ""}</div>
          {h.limitMax ? <div className="meter warn" style={{ marginTop: 8 }}><i style={{ width: `${limitPct}%` }} /></div> : null}
          <div className="s" style={{ marginTop: 6 }}>Resets in {h.resetsIn} · {h.tier}</div>
        </div>
        <div className="t green"><div className="k">Opt-out rate</div><div className="v num">{h.optOut == null ? "—" : `${h.optOut}%`}</div>{h.optOut == null ? null : <div className="gauge"><i style={{ left: `${Math.min(95, (h.optOut / 6) * 100)}%` }} /></div>}<div className="s">Healthy under 2%</div></div>
        <div className="t blue"><div className="k">Block / report rate</div><div className="v num">{h.block == null ? "—" : `${h.block}%`}</div>{h.block == null ? null : <div className="gauge"><i style={{ left: `${Math.min(95, (h.block / 4) * 100)}%` }} /></div>}<div className="s">Healthy under 1%</div></div>
      </div>
    </>
  );
}

// ───────────────────────── Team + templates ─────────────────────────
const NODE_POS: [number, number][] = [[17, 26], [83, 24], [17, 76], [83, 76]];
const NODE_PATH = [
  "M50 50 Q36 28 17 26", "M50 50 Q64 26 83 24", "M50 50 Q36 76 17 76", "M50 50 Q64 78 83 76",
];
const NODE_STROKE = (t: "a" | "r" | "g") => (t === "a" ? "var(--amber)" : t === "r" ? "var(--rose)" : "var(--brand-300)");

export function PeopleSection({ data }: { data: DashboardV3Data }) {
  const q = data.queue;
  const nodes = q.waiting.slice(0, 4);
  return (
    <>
      <SecTitle id="people" title="Team and templates" flag={data.sample.people} right={<span />} />
      <div className="grid g2">
        <section className="card" aria-label="Needs a reply">
          <div className="hd">
            <h2>Needs a reply</h2>
            <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
              <div className="netlegend"><span style={{ color: "var(--amber)" }}><i />Waiting</span><span style={{ color: "var(--rose)" }}><i />Expired</span></div>
              <Link className="btn ghost sm" href="/inbox">Open inbox</Link>
            </div>
          </div>
          <div className="net">
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
              {nodes.map((n, i) => <path key={i} d={NODE_PATH[i]} stroke={NODE_STROKE(n.tone)} />)}
            </svg>
            <div className="ctr">
              <div className="box"><MessageSquare size={20} aria-hidden /></div>
              <b>Inbox</b><span>{q.total} waiting</span>
            </div>
            {nodes.map((n, i) => (
              <div key={n.name} className={`nd ${n.tone}`} style={{ left: `${NODE_POS[i][0]}%`, top: `${NODE_POS[i][1]}%` }}>
                <div className="av2">{n.initials}</div><b>{n.name}</b><small>{n.preview}</small><span className="tg">{n.tag}</span>
              </div>
            ))}
          </div>
          {q.waiting.length > 0 ? (
            <div className="li" style={{ background: "var(--surface-2)" }}>
              <div className="w"><span>Avg first response <b style={{ color: "var(--ink)" }}>{q.avgFirst}</b> · Unassigned <b style={{ color: "var(--ink)" }}>{q.unassigned}</b> · Resolved today <b style={{ color: "var(--ink)" }}>{q.resolved}</b></span></div>
            </div>
          ) : (
            <div className="li" style={{ background: "var(--surface-2)" }}>
              <div className="w"><span>Open the inbox to see who is waiting for a reply.</span></div>
            </div>
          )}
        </section>

        <section className="card">
          <div className="hd"><h2>Top templates</h2><span className="muted" style={{ fontSize: 12.5 }}>by reply rate</span></div>
          {data.topTemplates.length === 0 ? <div className="bd"><p className="muted">Template results appear here after you send broadcasts.</p></div> : null}
          {data.topTemplates.map((t) => (
            <div key={t.name} className="li">
              <div className="w"><b className="mono">{t.name}</b><span style={t.rejected ? { color: "var(--rose)" } : undefined}>{t.meta}</span></div>
              {t.rejected ? <span className="chip bad">{t.rejected}</span> : <b className="num">{t.rate}</b>}
            </div>
          ))}
        </section>
      </div>
    </>
  );
}

// ───────────────────────── Leads ─────────────────────────
export function LeadsSection({ data }: { data: DashboardV3Data }) {
  const l = data.leads;
  return (
    <>
      <SecTitle title="Leads and pipeline" flag={data.sample.leads} right={<Link href="/pipelines">Open pipeline</Link>} />
      <div className="grid g4">
        <div className="t blue"><div className="k">New leads</div><div className="v num">{inr(l.newLeads)}</div><div className="s">{l.sourceNote}</div></div>
        <div className="t violet"><div className="k">Qualified</div><div className="v num">{l.qualified > 0 ? inr(l.qualified) : "—"}</div><div className="s">{l.qualified > 0 ? `${l.qualifiedPct}% of new leads` : "Not tracked yet"}</div></div>
        <div className="t amber"><div className="k">Open deals value</div><div className="v num">{rupee(l.openValue)}</div><div className="s">{l.openCount} deals</div></div>
        <div className="t green"><div className="k">Won this week</div><div className="v num">{l.wonCount > 0 ? rupee(l.wonValue) : "—"}</div><div className="s">{l.wonCount > 0 ? `${l.wonCount} deals` : "Not tracked yet"}</div></div>
      </div>
    </>
  );
}

// ───────────────────────── Best time ─────────────────────────
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const HRS = [9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];

export function BestTimeSection({ data }: { data: DashboardV3Data }) {
  return (
    <>
      <SecTitle title="Best time to send" flag={data.sample.best} right={<span>Reply rate by day and hour (IST)</span>} />
      <section className="card">
        <div className="bd">
          <div className="hm">
            <div className="lb" />
            {HRS.map((x) => <div key={x} className="hh">{x > 12 ? `${x - 12}p` : `${x}a`}</div>)}
            {DAYS.map((dy, di) => (
              <HeatRow key={dy} label={dy} cells={data.heat[di] ?? []} />
            ))}
          </div>
          <p className="muted" style={{ fontSize: 12.5, marginTop: 12 }}>
            {data.bestNote
              ? <>Your audience replies most on <b style={{ color: "var(--ink)" }}>{data.bestNote}</b>.</>
              : "Not enough data yet. This fills in as customers reply to your messages."}
          </p>
        </div>
      </section>
    </>
  );
}
function HeatRow({ label, cells }: { label: string; cells: number[] }) {
  return (
    <>
      <div className="lb">{label}</div>
      {HRS.map((hr, hi) => {
        const v = cells[hi] ?? 0;
        return <div key={hr} title={`${label} ${hr}:00 · ${(v * 14).toFixed(1)}% reply rate`} style={{ background: `rgba(0,128,105,${(0.08 + v * 0.82).toFixed(2)})` }} />;
      })}
    </>
  );
}

// ───────────────────────── Activity ─────────────────────────
export function ActivitySection({ data }: { data: DashboardV3Data }) {
  return (
    <>
      <SecTitle title="Recent activity" flag={data.sample.act} right={<span />} />
      <section className="card">
        <div className="bd">
          <div className="tl">
            {data.activity.length === 0 && <div>No activity yet<small>It shows up here as you chat and send</small></div>}
            {data.activity.map((a, i) => <div key={i}>{a.text}<small>{a.when}</small></div>)}
          </div>
        </div>
      </section>
    </>
  );
}

// ───────────────────────── Learn + free tools ─────────────────────────
const TOOLS = [
  { slug: "ai-chatbot-widget", Icon: Bot, title: "Free AI Chatbot Widget", sub: "Answer website visitors on WhatsApp" },
  { slug: "whatsapp-bulk-sender", Icon: Send, title: "WhatsApp Broadcast Tool", sub: "Send to many contacts, the safe way" },
  { slug: "whatsapp-template-generator", Icon: FileText, title: "Template Generator", sub: "Write templates Meta approves" },
  { slug: "whatsapp-link-generator", Icon: Link2, title: "Link Generator", sub: "wa.me link with a pre-filled message" },
  { slug: "whatsapp-qr-code", Icon: QrCode, title: "QR Code Generator", sub: "Print a QR that opens your chat" },
  { slug: "whatsapp-chat-widget", Icon: MessageSquare, title: "Chat Button for Websites", sub: "Floating WhatsApp button" },
  { slug: "whatsapp-catalog-builder", Icon: ShoppingBag, title: "Catalogue Builder", sub: "Turn a product list into a catalogue" },
  { slug: "whatsapp-text-formatter", Icon: Type, title: "Text Formatter", sub: "Bold, italic and strike preview" },
  { slug: "whatsapp-roi-calculator", Icon: Calculator, title: "ROI Calculator", sub: "WhatsApp vs SMS vs email returns" },
];
const GUIDES: { group: string; items: [string, string][] }[] = [
  { group: "Templates and broadcasts", items: [
    ["why-whatsapp-templates-get-rejected", "Why templates get rejected and how to fix them"],
    ["marketing-or-utility-whatsapp-template", "Marketing or Utility? Choosing a category"],
    ["whatsapp-broadcasting-guide", "WhatsApp broadcasting: complete guide"],
    ["bulk-whatsapp-messaging-guide", "Bulk messaging with the Business API"] ] },
  { group: "Account safety", items: [
    ["whatsapp-ban-reasons-and-fix", "WhatsApp ban: reasons, fix and a safe alternative"],
    ["whatsapp-number-banned-what-to-do", "Number banned? What to do next"],
    ["whatsapp-green-tick-verification", "How to get the green tick"] ] },
  { group: "API and pricing", items: [
    ["whatsapp-business-api-guide", "WhatsApp Business API: a plain-English guide"],
    ["whatsapp-business-api-pricing-india", "API pricing in India: rates and calculator"],
    ["whatsapp-business-solution-provider-bsp", "What is a Business Solution Provider (BSP)"],
    ["official-whatsapp-business-api", "Official API: how it works and costs"] ] },
  { group: "Links, widgets and QR", items: [
    ["whatsapp-link-with-prefilled-message", "Create a link with a pre-filled message"],
    ["where-to-put-your-whatsapp-link", "7 places to put your WhatsApp link"],
    ["add-whatsapp-chat-button-to-website", "Add a chat button to your website"],
    ["whatsapp-qr-code-for-business", "WhatsApp QR code for business"],
    ["where-to-see-website-chatbot-leads", "Where to see website chatbot leads"] ] },
  { group: "Strategy and growth", items: [
    ["whatsapp-marketing-guide", "WhatsApp marketing guide"],
    ["whatsapp-automation-guide", "WhatsApp automation for businesses"],
    ["how-to-calculate-whatsapp-campaign-roi", "Calculate campaign ROI step by step"],
    ["whatsapp-vs-sms-vs-email-marketing", "WhatsApp vs SMS vs email"] ] },
];
const VIDEOS = [
  { t: "Connect your WhatsApp number", d: "2:10", c: "Setup" },
  { t: "Send your first broadcast", d: "3:05", c: "Broadcasts" },
  { t: "Understand your dashboard", d: "1:40", c: "Overview" },
];

const BookIcon = () => (
  <svg className="ico" viewBox="0 0 24 24" aria-hidden><path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z" /><path d="M4 19V5" /></svg>
);

export function LearnSection({ toast }: { toast: (m: string) => void }) {
  const col1 = GUIDES.slice(0, 2), col2 = GUIDES.slice(2, 5);
  return (
    <>
      <SecTitle id="learn" title="Learn and free tools" style={{ marginTop: 34 }} right={<Link href="/blog">All guides ↗</Link>} />
      <section className="card learn" aria-label="Tutorials, free tools and guides">
        <div className="lh"><b>Platform walkthrough</b><span className="muted">Short videos. Pick one and follow along.</span></div>
        <div className="vids">
          {VIDEOS.map((v) => (
            <a key={v.t} className="vd" href="#" onClick={(e) => { e.preventDefault(); toast(`Video coming soon: ${v.t}`); }}>
              <span className="th">
                <span className="pl"><svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z" fill="currentColor" /></svg></span>
                <span className="du">{v.d}</span><span className="cat">{v.c}</span>
              </span>
              <b>{v.t}</b>
            </a>
          ))}
        </div>
        <div className="lcols">
          <div className="lc">
            <div className="gt">Free tools <span className="muted">({TOOLS.length})</span></div>
            {TOOLS.map(({ slug, Icon, title, sub }) => (
              <Link key={slug} className="tl" href={`/tools/${slug}`}>
                <span className="ti"><Icon className="ico" aria-hidden /></span>
                <span className="tx"><b>{title}</b><small>{sub}</small></span>
                <span className="go">↗</span>
              </Link>
            ))}
            <Link className="more" href="/tools">See all tools ↗</Link>
          </div>
          <div className="lc">
            {col1.map((g) => (
              <div key={g.group} className="gp"><div className="gt">{g.group}</div>
                {g.items.map(([slug, label]) => <Link key={slug} className="lk" href={`/blog/${slug}`}><BookIcon /><span>{label}</span></Link>)}
              </div>
            ))}
          </div>
          <div className="lc">
            {col2.map((g) => (
              <div key={g.group} className="gp"><div className="gt">{g.group}</div>
                {g.items.map(([slug, label]) => <Link key={slug} className="lk" href={`/blog/${slug}`}><BookIcon /><span>{label}</span></Link>)}
              </div>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}
