"use client";

// src/v3/billing/billing.tsx
// Billing, v3 look (design/perfchat-ui-v3/billing.html).
//
// Same data and same payment logic as the old page (organizations row,
// subscription_payments, wallet_transactions, /api/billing/subscribe + verify).
// New: dark plan card, plan cards, usage (AI agents and chatbots that are live),
// invoices, free tools and add-ons, confetti when a plan becomes active.
//
// Two billing modes (src/lib/billing/mode.ts):
//   meta_direct  Meta bills the customer for WhatsApp messages. No wallet.
//   wallet       Prepaid credit wallet (BSP). Adds the wallet card and the
//                "Wallet and usage" section.
//
// Add-ons (addons.ts) are display only for now: checkout is not built, so their
// buttons say "Coming soon". Prices there are placeholders.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { toast } from "sonner";
import { ArrowUpRight, Download, Loader2, ShieldCheck } from "lucide-react";
import { PLANS, CREDIT_PACKS, getPlan } from "@/lib/billing/plans";
import { MESSAGE_PRICE_INR, type MessageCategory } from "@/lib/billing/credits";
import {
  averageCostPerMessage, buildUsageSeries, categorizeLedgerEntry, estimateRunway,
  formatCount, formatINR, formatLimit, isDebit, ledgerToCsv, meterPercent,
  meterState, percentChange, spendBetween, summarizeUsage, USAGE_CATEGORIES,
  type LedgerEntry, type UsageCategory, type UsageDay,
} from "@/lib/billing/usage";
import { lastNDayKeys, startOfLocalDay } from "@/lib/dashboard/date-utils";
import { CreditsPurchaseModal } from "@/components/billing/credits-purchase-modal";
import { isWalletModeClient, META_PAYMENT_METHOD_HELP_URL } from "@/lib/billing/mode";
import { loadRazorpayScript } from "@/lib/billing/razorpay-checkout";
import { ADDONS, FREE_TOOLS, addonPrice } from "./addons";
import "@/v3/shared/shared-v3.css";
import "./billing.css";

interface OrgBilling {
  id: string;
  plan_id: string;
  plan_status: string;
  credit_balance: number;
  plan_renews_at: string | null;
}
interface Invoice {
  id: string;
  plan_id: string;
  amount: number;
  currency: string;
  status: string;
  period_start: string | null;
  period_end: string | null;
  created_at: string;
}
/** An add-on this org has paid for and that has not ended yet. */
interface OwnedAddon {
  addon_id: string;
  status: string;
  period_end: string;
  cancel_at_period_end: boolean;
}
/** What is switched on right now, read from the user's own rows. */
interface Live {
  shopAgent: boolean;
  websiteAgents: number;
  aiCampaigns: number;
  chatFlows: number;
}

const RANGES = [7, 30, 90] as const;

const CATEGORY_META: Record<UsageCategory, { label: string; color: string; blurb: string }> = {
  marketing: { label: "Marketing", color: "var(--violet)", blurb: "Promotions, offers and re-engagement" },
  utility: { label: "Utility", color: "var(--blue)", blurb: "Order updates, reminders, receipts" },
  authentication: { label: "Authentication", color: "var(--teal)", blurb: "One-time passcodes and verification" },
  service: { label: "Service", color: "var(--brand)", blurb: "Replies inside a customer-opened chat" },
  other: { label: "Other", color: "var(--ink-3)", blurb: "Adjustments and uncategorised charges" },
};
const PRICED_CATEGORIES: MessageCategory[] = ["marketing", "utility", "authentication", "service"];

/** Plan feature text comes from plans.ts. Keep the wording "campaigns" on this page. */
const wording = (s: string) =>
  (s === "Pay-as-you-go credits" && !isWalletModeClient() ? "Message fees billed by Meta" : s)
    .replace(/broadcasts/gi, "campaigns")
    .replace(/broadcast/gi, "campaign");

export function BillingV3() {
  const { profile } = useAuth();
  const router = useRouter();
  const walletMode = isWalletModeClient();

  const [org, setOrg] = useState<OrgBilling | null>(null);
  const [ledger, setLedger] = useState<LedgerEntry[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [counts, setCounts] = useState<{ contacts: number; campaigns: number } | null>(null);
  const [live, setLive] = useState<Live>({ shopAgent: false, websiteAgents: 0, aiCampaigns: 0, chatFlows: 0 });

  const [owned, setOwned] = useState<Record<string, OwnedAddon>>({});
  const [busyAddon, setBusyAddon] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [busyPlan, setBusyPlan] = useState<string | null>(null);

  const [rangeDays, setRangeDays] = useState<number>(30);
  const [muted, setMuted] = useState<UsageCategory[]>([]);
  const [cycle, setCycle] = useState<"monthly" | "yearly">("monthly");
  const [topUp, setTopUp] = useState<{ open: boolean; amount?: number }>({ open: false });
  const confettiRef = useRef<HTMLCanvasElement | null>(null);

  const orgId = profile?.org_id ?? null;

  /* ── data ── */

  const loadAccount = useCallback(async () => {
    if (!orgId) { setLoading(false); return; }
    const supabase = createClient();

    const [orgRes, contactsRes, campaignsRes] = await Promise.all([
      supabase.from("organizations").select("id, plan_id, plan_status, credit_balance, plan_renews_at").eq("id", orgId).maybeSingle(),
      supabase.from("contacts").select("id", { count: "exact", head: true }),
      supabase.from("broadcasts").select("id", { count: "exact", head: true }).gte("created_at", startOfMonth().toISOString()),
    ]);
    if (orgRes.data) setOrg(orgRes.data as OrgBilling);
    setCounts({ contacts: contactsRes.count ?? 0, campaigns: campaignsRes.count ?? 0 });

    // subscription_payments is optional: an org that never bought a paid plan
    // (or a deployment without the billing migration) just has no invoices.
    const invoiceRes = await supabase
      .from("subscription_payments")
      .select("id, plan_id, amount, currency, status, period_start, period_end, created_at")
      .eq("org_id", orgId)
      .order("created_at", { ascending: false })
      .limit(12);
    if (!invoiceRes.error && invoiceRes.data) setInvoices(invoiceRes.data as Invoice[]);

    // Add-ons this org has paid for. Optional: if the org_addons table does not
    // exist yet (migration not run) the list is simply empty.
    const addonRes = await supabase
      .from("org_addons")
      .select("addon_id, status, period_end, cancel_at_period_end")
      .eq("org_id", orgId);
    if (!addonRes.error && addonRes.data) {
      const map: Record<string, OwnedAddon> = {};
      for (const row of addonRes.data as OwnedAddon[]) {
        if (row.status === "active" && new Date(row.period_end) > new Date()) map[row.addon_id] = row;
      }
      setOwned(map);
    }

    // What is live. Each query is optional: if a table is missing or the read
    // fails, that item simply counts as 0 instead of breaking the page.
    try {
      const { data: auth } = await supabase.auth.getUser();
      const uid = auth.user?.id;
      if (uid) {
        const [shop, web, camps, flows] = await Promise.all([
          supabase.from("ai_agent_configs").select("is_enabled").eq("user_id", uid).maybeSingle(),
          supabase.from("agents").select("id", { count: "exact", head: true }).eq("tenant_id", uid).eq("is_active", true),
          supabase.from("campaign_agents").select("id", { count: "exact", head: true }).eq("status", "running"),
          supabase.from("journeys").select("id", { count: "exact", head: true }).eq("user_id", uid).eq("status", "active"),
        ]);
        setLive({
          shopAgent: Boolean(shop.data?.is_enabled),
          websiteAgents: web.count ?? 0,
          aiCampaigns: camps.count ?? 0,
          chatFlows: flows.count ?? 0,
        });
      }
    } catch (err) {
      console.error("[billing] live counts failed:", err);
    }

    setLoading(false);
  }, [orgId]);

  const loadLedger = useCallback(async () => {
    if (!orgId || !walletMode) return;
    setLedgerLoading(true);
    try {
      const lookback = Math.max(rangeDays * 2, 62);
      const since = startOfLocalDay();
      since.setDate(since.getDate() - (lookback - 1));
      const { data, error } = await createClient()
        .from("wallet_transactions")
        .select("id, type, amount, balance_after, description, created_at")
        .eq("org_id", orgId)
        .gte("created_at", since.toISOString())
        .order("created_at", { ascending: false })
        .limit(5000);
      if (error) throw error;
      setLedger((data ?? []) as LedgerEntry[]);
    } catch (err) {
      console.error("[billing] ledger load failed:", err);
    } finally {
      setLedgerLoading(false);
    }
  }, [orgId, rangeDays, walletMode]);

  useEffect(() => { void loadAccount(); }, [loadAccount]);
  useEffect(() => { void loadLedger(); }, [loadLedger]);

  /* ── derived ── */

  const plan = getPlan(org?.plan_id);
  const balance = Number(org?.credit_balance ?? 0);
  const price = cycle === "monthly" ? plan.priceMonthly : plan.priceYearly;
  const animatedPrice = useCountUp(price);
  const dayKeys = useMemo(() => lastNDayKeys(rangeDays), [rangeDays]);

  const aiAgentsLive = (live.shopAgent ? 1 : 0) + live.websiteAgents + (live.aiCampaigns > 0 ? 1 : 0);
  const liveNames = [
    live.shopAgent ? "Shop Agent" : null,
    live.websiteAgents > 0 ? `Website chat agent${live.websiteAgents > 1 ? "s" : ""}` : null,
    live.aiCampaigns > 0 ? "AI Campaigns" : null,
    live.chatFlows > 0 ? `Chat Flows (${live.chatFlows})` : null,
  ].filter(Boolean) as string[];

  const windowEntries = useMemo(() => {
    const from = startOfLocalDay();
    from.setDate(from.getDate() - (rangeDays - 1));
    const cutoff = from.getTime();
    return ledger.filter((e) => new Date(e.created_at).getTime() >= cutoff);
  }, [ledger, rangeDays]);

  const series = useMemo(() => buildUsageSeries(windowEntries, dayKeys), [windowEntries, dayKeys]);
  const summary = useMemo(() => summarizeUsage(windowEntries), [windowEntries]);

  const previousSpend = useMemo(() => {
    const end = startOfLocalDay();
    end.setDate(end.getDate() - (rangeDays - 1));
    const start = new Date(end);
    start.setDate(start.getDate() - rangeDays);
    return spendBetween(ledger, start, end);
  }, [ledger, rangeDays]);

  const spendDelta = percentChange(summary.totalSpend, previousSpend);
  const avgCost = averageCostPerMessage(summary);
  const runway = useMemo(() => estimateRunway(balance), [balance]);
  const dailyBurn = summary.totalSpend / Math.max(1, rangeDays);
  const daysOfCredit = dailyBurn > 0 ? Math.floor(balance / dailyBurn) : null;
  const lowBalance = balance <= 0 || (daysOfCredit !== null && daysOfCredit <= 7);

  const visibleCategories = USAGE_CATEGORIES.filter((c) => !muted.includes(c));
  const toggleCategory = (c: UsageCategory) =>
    setMuted((prev) => (prev.includes(c) ? prev.filter((x) => x !== c) : [...prev, c]));

  /* ── actions (payment logic copied unchanged from the old page) ── */

  const fireConfetti = () => {
    const canvas = confettiRef.current;
    if (!canvas || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    const colors = ["#008069", "#25D366", "#2B66B8", "#6A4FA3", "#B07800", "#C2362B"];
    const bits = Array.from({ length: 110 }, () => ({
      x: canvas.width / 2 + (Math.random() - 0.5) * 240,
      y: canvas.height * 0.28,
      vx: (Math.random() - 0.5) * 11,
      vy: -Math.random() * 9 - 3,
      r: Math.random() * 5 + 3,
      c: colors[Math.floor(Math.random() * colors.length)],
      a: Math.random() * 6,
    }));
    const t0 = performance.now();
    const frame = (t: number) => {
      const dt = t - t0;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      for (const b of bits) {
        b.vy += 0.28; b.x += b.vx; b.y += b.vy; b.a += 0.2;
        ctx.save();
        ctx.translate(b.x, b.y);
        ctx.rotate(b.a);
        ctx.fillStyle = b.c;
        ctx.globalAlpha = Math.max(0, 1 - dt / 1900);
        ctx.fillRect(-b.r, -b.r / 2, b.r * 2, b.r);
        ctx.restore();
      }
      if (dt < 1900) requestAnimationFrame(frame);
      else ctx.clearRect(0, 0, canvas.width, canvas.height);
    };
    requestAnimationFrame(frame);
  };

  const choosePlan = async (planId: string) => {
    setBusyPlan(planId);
    try {
      const res = await fetch("/api/billing/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan_id: planId, cycle }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "Could not change plan");

      if (data.mode === "applied") {
        toast.success("Plan updated");
        await loadAccount();
        return;
      }
      if (data.mode !== "razorpay") throw new Error("Unexpected response from the billing service");

      const ok = await loadRazorpayScript();
      if (!ok || !window.Razorpay) {
        toast.error("Couldn't load the payment gateway. Check your connection.");
        return;
      }

      const rzp = new window.Razorpay({
        key: data.keyId,
        amount: data.order.amount,
        currency: data.order.currency,
        name: "PerfChat",
        description: `${data.plan.name} — ${data.plan.cycle === "yearly" ? "yearly" : "monthly"}`,
        order_id: data.order.id,
        theme: { color: "var(--brand)" },
        handler: async (resp: Record<string, string>) => {
          // Only the three fields Razorpay signs are sent. The plan and amount
          // are read server-side from the order, so nothing here grants a plan.
          const v = await fetch("/api/billing/subscribe/verify", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              razorpay_order_id: resp.razorpay_order_id,
              razorpay_payment_id: resp.razorpay_payment_id,
              razorpay_signature: resp.razorpay_signature,
            }),
          });
          const vd = await v.json();
          if (v.ok) {
            toast.success(`${data.plan.name} is active`);
            fireConfetti();
            await loadAccount();
            // Pause so Razorpay's modal finishes closing, the confetti plays and the toast can be read.
            setTimeout(() => {
              router.push("/dashboard");
              router.refresh();
            }, 2200);
          } else {
            // The money may have been taken. Never say "payment failed" here.
            toast.error(vd.error || "We couldn't confirm that payment. Contact support.");
          }
        },
        modal: { ondismiss: () => setBusyPlan(null) },
      });
      rzp.open();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not change plan");
    } finally {
      setBusyPlan(null);
    }
  };

  /** Same flow as a plan: server creates the order, Razorpay takes the money, the server switches the add-on on. */
  const buyAddon = async (addonId: string) => {
    setBusyAddon(addonId);
    try {
      const res = await fetch("/api/billing/addons", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ addon_id: addonId, cycle }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "Could not start the payment");

      const ok = await loadRazorpayScript();
      if (!ok || !window.Razorpay) {
        toast.error("Couldn't load the payment gateway. Check your connection.");
        setBusyAddon(null);
        return;
      }

      const rzp = new window.Razorpay({
        key: data.keyId,
        amount: data.order.amount,
        currency: data.order.currency,
        name: "PerfChat",
        description: `${data.addon.name} — ${data.addon.cycle === "yearly" ? "yearly" : "monthly"}`,
        order_id: data.order.id,
        theme: { color: "var(--brand)" },
        handler: async (resp: Record<string, string>) => {
          const v = await fetch("/api/billing/addons/verify", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              razorpay_order_id: resp.razorpay_order_id,
              razorpay_payment_id: resp.razorpay_payment_id,
              razorpay_signature: resp.razorpay_signature,
            }),
          });
          const vd = await v.json();
          if (v.ok) {
            toast.success(`${data.addon.name} is on`);
            fireConfetti();
            await loadAccount();
          } else {
            // The money may have been taken. Never say "payment failed" here.
            toast.error(vd.error || "We couldn't confirm that payment. Contact support.");
          }
          setBusyAddon(null);
        },
        modal: { ondismiss: () => setBusyAddon(null) },
      });
      rzp.open();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not start the payment");
      setBusyAddon(null);
    }
  };

  /** Turns an add-on off at the end of the period already paid for. */
  const cancelAddon = async (addonId: string, name: string) => {
    if (!window.confirm(`Turn off ${name}? It keeps working until the end of the period you paid for.`)) return;
    setBusyAddon(addonId);
    try {
      const res = await fetch("/api/billing/addons/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ addon_id: addonId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "Could not turn it off");
      toast.success(`${name} will end on ${shortDate(data.endsAt)}`);
      await loadAccount();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not turn it off");
    } finally {
      setBusyAddon(null);
    }
  };

  const exportCsv = () => {
    if (!windowEntries.length) { toast.error("No activity to export in this period"); return; }
    const blob = new Blob([ledgerToCsv(windowEntries)], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `billing-activity-last-${rangeDays}-days.csv`;
    link.click();
    URL.revokeObjectURL(url);
    toast.success("Report downloaded");
  };

  /* ── render ── */

  if (loading) {
    return (
      <div className="bl3">
        <div className="bl3-loading"><Loader2 className="bl3-spin" size={20} /> Loading your billing…</div>
      </div>
    );
  }

  const active = (org?.plan_status ?? "active") === "active";
  const whole = Math.floor(animatedPrice);
  const dec = (animatedPrice - whole).toFixed(2).slice(1);
  const renews = org?.plan_renews_at
    ? new Date(org.plan_renews_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })
    : null;
  const yearly = cycle === "yearly";

  return (
    <div className="bl3">
      <canvas id="bl3-conf" ref={confettiRef} aria-hidden="true" />


      {/* ── glass stage: plan, plans, usage, invoices, free tools, add-ons ── */}
      <div className="bl3-glass">
        <i className="bl3-blob b1" /><i className="bl3-blob b2" /><i className="bl3-blob b3" />
        <div className="bl3-gin">
          <header className="bl3-gl bl3-head">
            <div>
              <h1>Billing</h1>
              <p>{walletMode
                ? "Your plan, wallet credits, usage and invoices in one place."
                : "Your plan, usage and invoices. WhatsApp message charges are billed by Meta to your own payment method."}</p>
            </div>
            <div className="bl3-tgl">
              <span className="bl3-save">2 months free on yearly</span>
              <div className="bl3-seg" role="group" aria-label="Billing period">
                <button type="button" aria-pressed={cycle === "monthly"} onClick={() => setCycle("monthly")}>Monthly</button>
                <button type="button" aria-pressed={cycle === "yearly"} onClick={() => setCycle("yearly")}>Yearly</button>
              </div>
            </div>
          </header>
      {/* ── hero + billing explainer / wallet ── */}
      <div className="bl3-top v3-rise">
        <section className="bl3-hero" aria-label="Current plan">
          <div className="k"><span>Current plan · {plan.name}</span><span className="bl3-pill">{active ? "Active" : org?.plan_status}</span></div>
          <div className="bl3-big num">{price > 0 ? <>₹{whole.toLocaleString("en-IN")}<span className="dec">{dec}</span></> : "Free"}</div>
          <div className="bl3-per">
            {price > 0 ? `per ${yearly ? "year" : "month"}${renews ? `, renews ${renews}` : ""}` : "No renewal scheduled. Upgrade whenever you are ready."}
          </div>
          <div className="bl3-mini">
            <div><span>Next invoice</span><b>{renews && price > 0 ? renews : "None"}</b></div>
            <div>
              <span>AI agents live</span><b>{aiAgentsLive}</b>
              <div className="bar"><i style={{ width: `${Math.min(100, aiAgentsLive * 25)}%` }} /></div>
            </div>
          </div>
          <div className="bl3-meta">
            <i>BOT</i>
            <div>
              <b>Chatbots live: {live.chatFlows}</b>
              <small>{liveNames.length ? liveNames.join(", ") : "Nothing is switched on yet. Turn on an agent or a chat flow."}</small>
            </div>
            <Link className="bl3-hbtn" href="/ai-agent">Manage agents</Link>
          </div>
        </section>

        {walletMode ? (
          <section className="bl3-bill" aria-label="Wallet">
            <h2>Wallet</h2>
            <div className="bl3-wbal num">{formatINR(balance, 2)}</div>
            <div className="muted">{dailyBurn > 0 ? `At ${formatINR(dailyBurn, 0)} per day${daysOfCredit !== null ? `, about ${daysOfCredit} days left` : ""}` : "Prepaid. Covers WhatsApp message fees. Never expires."}</div>
            <div className="row">
              <button type="button" className="bl3-btn solid" onClick={() => setTopUp({ open: true })}>＋ Add credits</button>
              <button type="button" className="bl3-btn" onClick={exportCsv}><Download size={14} /> Export report</button>
            </div>
          </section>
        ) : (
          <section className="bl3-bill" aria-label="How billing works">
            <h2>How billing works</h2>
            <ul className="bl3-steps">
              <li><span>You pay PerfChat for the platform, monthly or yearly, through Razorpay.</span></li>
              <li><span>In WhatsApp Manager, open Overview and choose Add payment method.</span></li>
              <li><span>Meta charges that payment method for message fees and sends you its own invoice.</span></li>
            </ul>
            <div className="row">
              <a className="bl3-btn sm" href={META_PAYMENT_METHOD_HELP_URL} target="_blank" rel="noopener noreferrer">Payment method help</a>
              <a className="bl3-btn sm" href="https://business.facebook.com/wa/manage/home/" target="_blank" rel="noopener noreferrer">Open WhatsApp Manager</a>
            </div>
          </section>
        )}
      </div>

      {/* ── plans ── */}
      <div className="bl3-plans v3-rise" id="plans">
        {PLANS.map((option) => {
          const isCurrent = plan.id === option.id;
          const p = yearly ? option.priceYearly : option.priceMonthly;
          const up = PLANS.findIndex((x) => x.id === option.id) > PLANS.findIndex((x) => x.id === plan.id);
          const sub = p === 0 ? "No plan fee. Message charges apply." : yearly ? `${formatINR(option.priceYearly / 12, 0)} a month, billed yearly` : "Billed monthly";
          return (
            <article key={option.id} className={`bl3-pc${isCurrent ? " cur" : ""}`} aria-label={`${option.name} plan`}>
              {isCurrent ? <span className="tag cur">Your plan</span> : option.popular ? <span className="tag pop">Most popular</span> : null}
              <h3>{option.name}</h3>
              <div className="tl">{option.tagline}</div>
              <div className="bl3-price num">{p === 0 ? "₹0" : `₹${p.toLocaleString("en-IN")}`} <small>{p === 0 ? "" : `/ ${yearly ? "year" : "month"}`}</small></div>
              <div className="bl3-sub">{sub}</div>
              <ul>{option.features.map((f) => <li key={f}>{wording(f)}</li>)}</ul>
              <button
                type="button"
                className={`bl3-cta${up && !isCurrent ? " solid" : ""}`}
                disabled={isCurrent || busyPlan === option.id}
                onClick={() => choosePlan(option.id)}
              >
                {busyPlan === option.id ? <><Loader2 size={14} className="bl3-spin" /> Working…</>
                  : isCurrent ? "Your current plan"
                  : p === 0 ? "Switch to Free"
                  : <>{up ? "Upgrade to" : "Move to"} {option.name} <ArrowUpRight size={14} /></>}
              </button>
            </article>
          );
        })}
      </div>
      <p className="bl3-note"><ShieldCheck size={14} /> Secure checkout by Razorpay. Plan changes apply right away. Change or cancel any time.{walletMode ? " Unused wallet credit stays yours." : ""}</p>

          <div className="bl3-g2">
            <section className="bl3-gl" aria-label="Plan usage">
              <div className="bl3-gl-hd"><h2>Usage on {plan.name}</h2><span>Campaigns reset on the 1st</span></div>
              <div className="bl3-gl-rings">
                <Ring label="AI agents live" value={String(aiAgentsLive)} pct={Math.min(100, aiAgentsLive * 25)} />
                <Ring label="Chatbots live" value={String(live.chatFlows)} pct={Math.min(100, live.chatFlows * 25)} />
                {counts && (
                  <Ring
                    label="Campaigns this month"
                    value={plan.limits.broadcastsPerMonth < 0 ? formatCount(counts.campaigns) : `${formatCount(counts.campaigns)}/${formatLimit(plan.limits.broadcastsPerMonth)}`}
                    pct={plan.limits.broadcastsPerMonth < 0 ? 100 : meterPercent(counts.campaigns, plan.limits.broadcastsPerMonth)}
                    state={plan.limits.broadcastsPerMonth < 0 ? "free" : meterState(counts.campaigns, plan.limits.broadcastsPerMonth)}
                    note={plan.limits.broadcastsPerMonth < 0 ? "no limit" : undefined}
                  />
                )}
              </div>
            </section>

            <section className="bl3-gl" aria-label="Invoices">
              <div className="bl3-gl-hd"><h2>Invoices</h2><span>{invoices.length} on file</span></div>
              {invoices.length === 0 ? (
                <div className="v3-empty">No invoices yet. Subscription charges appear here once you move to a paid plan.</div>
              ) : (
                <div>
                  {invoices.map((inv) => (
                    <div key={inv.id} className="bl3-gl-row">
                      <div className="ic">🧾</div>
                      <div className="d">
                        <b>{getPlan(inv.plan_id).name} plan</b>
                        <small>{inv.period_start ? `${shortDate(inv.period_start)} – ${shortDate(inv.period_end)}` : shortDate(inv.created_at)}</small>
                      </div>
                      <span className={`bl3-chip ${inv.status === "paid" ? "ok" : "bad"}`}>{inv.status}</span>
                      <span className="a">{formatINR(Number(inv.amount) || 0, 0)}</span>
                    </div>
                  ))}
                </div>
              )}
              <div className="bl3-gl-fn">Amounts include applicable taxes.{walletMode ? "" : " Message charges are invoiced by Meta, not by PerfChat."}</div>
            </section>
          </div>

          <section className="bl3-gl" aria-label="Free tools">
            <div className="bl3-gl-hd">
              <div><h2>Free tools</h2><div className="bl3-gl-sb">No login needed. Use them as much as you like.</div></div>
              <span className="bl3-gl-pill">{FREE_TOOLS.length} tools, all free</span>
            </div>
            <div className="bl3-gl-grid">
              {FREE_TOOLS.map((t) => (
                <Link key={t.slug} className="bl3-gl-tile" href={`/tools/${t.slug}`} target="_blank" rel="noopener noreferrer">
                  <div className="bl3-gl-top"><span className="bl3-gl-ic">{t.icon}</span><span className="bl3-gl-free">Free</span></div>
                  <b>{t.name}</b>
                  <small>{t.blurb}</small>
                  <div className="bl3-gl-bot"><span /><span className="bl3-gl-go">↗</span></div>
                </Link>
              ))}
            </div>
            <Link className="bl3-gl-btn bl3-gl-wide" href="/tools" target="_blank" rel="noopener noreferrer">Open all free tools</Link>
          </section>

          <section className="bl3-gl" aria-label="Add-ons">
            <div className="bl3-gl-hd">
              <div><h2>Add-ons</h2><div className="bl3-gl-sb">Switch on only what you need on top of your plan. Cancel any time.</div></div>
              <span className="bl3-gl-pill">per {yearly ? "year" : "month"}</span>
            </div>
            <div className="bl3-gl-grid">
              {ADDONS.map((a) => {
                const p = addonPrice(a, yearly);
                const mine = owned[a.id];
                const busy = busyAddon === a.id;
                return (
                  <div key={a.id} className={`bl3-gl-tile${mine ? " on" : ""}`}>
                    <div className="bl3-gl-top">
                      <span className="bl3-gl-ic">{a.icon}</span>
                      <label className="bl3-gl-sw" title={mine ? "Turn off" : `Turn on for ₹${p.toLocaleString("en-IN")}`}>
                        <input
                          type="checkbox"
                          role="switch"
                          aria-label={a.name}
                          checked={Boolean(mine) && !mine.cancel_at_period_end}
                          disabled={busy || Boolean(mine?.cancel_at_period_end)}
                          onChange={(e) => (e.target.checked ? buyAddon(a.id) : cancelAddon(a.id, a.name))}
                        />
                        <i />
                      </label>
                    </div>
                    <b>{a.name}</b>
                    <small>{a.blurb}</small>
                    <div className="bl3-gl-bot">
                      <span className="bl3-gl-price num">₹{p.toLocaleString("en-IN")}<small>/{yearly ? "yr" : "mo"}</small></span>
                      {mine ? (
                        <span className="bl3-gl-free">{mine.cancel_at_period_end ? `Ends ${shortDate(mine.period_end)}` : `Active till ${shortDate(mine.period_end)}`}</span>
                      ) : (
                        <button type="button" className="bl3-gl-pay" disabled={busy} onClick={() => buyAddon(a.id)}>
                          {busy ? <Loader2 size={13} className="bl3-spin" /> : `Pay ₹${p.toLocaleString("en-IN")}`}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="bl3-gl-fn">AI add-ons include a fair-use limit. Paid through Razorpay, same as your plan. Turning one off keeps it running until the period you paid for ends.</div>
          </section>
        </div>
      </div>

      {/* ── wallet and usage (wallet mode only) ── */}
      {walletMode && (
        <div className="v3-rise">
          {lowBalance && (
            <div className={`bl3-alert${balance <= 0 ? " crit" : ""}`}>
              <div>
                <b>{balance <= 0 ? "Your wallet is empty. Sending is paused" : `About ${daysOfCredit} day${daysOfCredit === 1 ? "" : "s"} of credit left`}</b>
                <span>{balance <= 0
                  ? "Messages will fail until you add credits. Service replies inside an open chat stay free."
                  : `At your current spend of ${formatINR(dailyBurn)}/day, add credits before your next campaign.`}</span>
              </div>
              <button type="button" className="bl3-btn solid sm" onClick={() => setTopUp({ open: true, amount: 2500 })}>Add credits</button>
            </div>
          )}

          <section className="v3-card">
            <div className="v3-hd"><h2>Add credits</h2><span className="muted">Prepaid. Used for WhatsApp messages. Never expires.</span></div>
            <div className="bl3-packs">
              {CREDIT_PACKS.map((p) => (
                <button key={p.id} type="button" className="bl3-pack" onClick={() => setTopUp({ open: true, amount: p.amount })}>
                  <b>+₹{p.amount.toLocaleString("en-IN")}</b>
                  <span>{p.bonus > 0 ? `+₹${p.bonus} free` : ""}</span>
                </button>
              ))}
            </div>
            <div className="bl3-runway">
              {PRICED_CATEGORIES.filter((c) => runway[c] !== null).map((c) => (
                <div key={c}><i style={{ background: CATEGORY_META[c].color }} />{CATEGORY_META[c].label}<b className="num">≈ {formatCount(runway[c] ?? 0)} msgs</b></div>
              ))}
            </div>
          </section>

          <section className="v3-card" style={{ marginTop: 16 }}>
            <div className="v3-hd">
              <h2>Where your credits went</h2>
              {spendDelta !== null && <span className={spendDelta > 0 ? "bl3-neg" : "bl3-pos"}>{spendDelta > 0 ? "▲" : "▼"} {Math.abs(spendDelta)}% vs previous</span>}
              <div className="v3-pills">
                {RANGES.map((d) => <button key={d} type="button" aria-pressed={rangeDays === d} onClick={() => setRangeDays(d)}>{d} days</button>)}
              </div>
            </div>
            <div className="bl3-rates">
              {PRICED_CATEGORIES.map((c) => {
                const meta = CATEGORY_META[c];
                const unit = MESSAGE_PRICE_INR[c];
                const off = muted.includes(c);
                return (
                  <button key={c} type="button" className={`bl3-rate${off ? " off" : ""}`} aria-pressed={!off} onClick={() => toggleCategory(c)}>
                    <span><i style={{ background: meta.color }} />{meta.label}</span>
                    <strong className="num">{formatINR(summary.spend[c], 2)}</strong>
                    <small>{formatCount(summary.count[c])} msgs · {unit > 0 ? `${formatINR(unit, 3)} each` : "free"}</small>
                    <em>{meta.blurb}</em>
                  </button>
                );
              })}
            </div>
            <div className="bl3-avg">Messages billed <b className="num">{formatCount(summary.totalCount)}</b> · Average per message <b className="num">{avgCost > 0 ? formatINR(avgCost, 3) : "—"}</b> · Topped up <b className="num">{formatINR(summary.totalTopUp, 0)}</b></div>
            <UsageChart series={series} categories={visibleCategories} loading={ledgerLoading} empty={summary.totalSpend === 0} />
          </section>

          <section className="v3-card" style={{ marginTop: 16 }}>
            <div className="v3-hd"><h2>Wallet activity</h2><button type="button" className="bl3-btn sm" onClick={exportCsv}>Export CSV</button></div>
            {windowEntries.length === 0 ? (
              <div className="v3-empty">No wallet activity yet. Top-ups and message charges from this period will appear here.</div>
            ) : (
              <div className="v3-scroll"><table className="v3-table">
                <thead><tr><th>Date</th><th>Activity</th><th>Category</th><th className="r">Amount</th><th className="r">Balance</th></tr></thead>
                <tbody>
                  {windowEntries.slice(0, 12).map((e) => {
                    const debit = isDebit(e.type);
                    const amount = Math.abs(Number(e.amount) || 0);
                    return (
                      <tr key={e.id}>
                        <td className="v3-sub">{new Date(e.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}</td>
                        <td>{e.description || e.type}</td>
                        <td><span className={`v3-chip ${debit ? "draft" : "ok"}`}>{debit ? CATEGORY_META[categorizeLedgerEntry(e.description)].label : "Top-up"}</span></td>
                        <td className={`r num ${debit ? "bl3-neg" : "bl3-pos"}`}>{debit ? "−" : "+"}{formatINR(amount, 3)}</td>
                        <td className="r num v3-sub">{formatINR(Number(e.balance_after) || 0, 2)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table></div>
            )}
          </section>
        </div>
      )}

      {walletMode && (
        <CreditsPurchaseModal
          open={topUp.open}
          initialAmount={topUp.amount}
          currentBalance={balance}
          onClose={() => setTopUp({ open: false })}
          onSuccess={(newBalance) => {
            setOrg((prev) => (prev ? { ...prev, credit_balance: newBalance } : prev));
            void loadLedger();
          }}
        />
      )}
    </div>
  );
}

/* ────────────────────────── sub-components ────────────────────────── */

/** Smoothly counts to `target` (skipped when the user prefers reduced motion). */
function useCountUp(target: number): number {
  const [value, setValue] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    if (typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setValue(target);
      from.current = target;
      return;
    }
    const start = from.current;
    const t0 = performance.now();
    let raf = 0;
    const step = (t: number) => {
      const p = Math.min(1, (t - t0) / 700);
      const eased = 1 - Math.pow(1 - p, 3);
      setValue(start + (target - start) * eased);
      if (p < 1) raf = requestAnimationFrame(step);
      else from.current = target;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target]);
  return value;
}

/** Round gauge, like a smart-home dial. `pct` is 0 to 100. */
function Ring({ label, value, pct, state, note }: {
  label: string; value: string; pct: number; state?: "ok" | "near" | "over" | "free"; note?: string;
}) {
  const color = state === "over" ? "var(--rose)" : state === "near" ? "var(--amber)" : state === "free" ? "var(--brand-300)" : "var(--brand)";
  const [shown, setShown] = useState(0);
  useEffect(() => {
    const id = requestAnimationFrame(() => requestAnimationFrame(() => setShown(pct)));
    return () => cancelAnimationFrame(id);
  }, [pct]);
  return (
    <div className="bl3-gl-ring">
      <div className="rg" style={{ ["--c" as string]: color, ["--p" as string]: shown }}><b>{value}</b></div>
      <span>{label}{note ? <><br />{note}</> : null}</span>
    </div>
  );
}

/** Stacked daily-spend chart. Hand-rolled SVG, no chart library. */
function UsageChart({ series, categories, loading, empty }: {
  series: UsageDay[]; categories: UsageCategory[]; loading: boolean; empty: boolean;
}) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(720);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const node = wrapRef.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(280, entry.contentRect.width)));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const H = 230, padL = 52, padR = 12, padT = 14, padB = 26;
  const plotW = Math.max(10, width - padL - padR);
  const plotH = H - padT - padB;
  const visibleTotal = (day: UsageDay) => categories.reduce((sum, c) => sum + day.spend[c], 0);
  const niceMax = niceCeil(Math.max(...series.map(visibleTotal), 0));
  const slot = plotW / Math.max(1, series.length);
  const barW = Math.max(3, Math.min(28, slot * 0.62));
  const hovered = hover !== null ? series[hover] : null;

  if (empty && !loading) {
    return <div className="v3-empty">No spend in this period. Once you send your first campaign, daily costs show here by category.</div>;
  }

  return (
    <div className="bl3-chart" ref={wrapRef}>
      {loading && <div className="bl3-chart-load"><Loader2 size={16} className="bl3-spin" /></div>}
      <svg width={width} height={H} role="img" aria-label="Daily credit spend by category">
        {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
          const y = padT + plotH - ratio * plotH;
          return (
            <g key={ratio}>
              <line x1={padL} x2={width - padR} y1={y} y2={y} stroke="var(--line)" strokeWidth="1" />
              <text x={padL - 8} y={y + 3.5} textAnchor="end" className="bl3-axis">{shortMoney(niceMax * ratio)}</text>
            </g>
          );
        })}
        {series.map((day, i) => {
          const x = padL + i * slot + (slot - barW) / 2;
          let cursorY = padT + plotH;
          return (
            <g key={day.day} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover((c) => (c === i ? null : c))}>
              <rect x={padL + i * slot} y={padT} width={slot} height={plotH} fill={hover === i ? "rgba(0,133,90,.05)" : "transparent"} />
              {categories.map((c) => {
                const value = day.spend[c];
                if (value <= 0) return null;
                const barH = niceMax > 0 ? (value / niceMax) * plotH : 0;
                cursorY -= barH;
                return <rect key={c} x={x} y={cursorY} width={barW} height={Math.max(1, barH)} fill={CATEGORY_META[c].color} opacity={hover === null || hover === i ? 1 : 0.42} rx={1.5} />;
              })}
            </g>
          );
        })}
        <line x1={padL} x2={width - padR} y1={padT + plotH} y2={padT + plotH} stroke="var(--line-strong)" strokeWidth="1" />
        {axisTicks(series.length).map((i) => (
          <text key={i} x={padL + i * slot + slot / 2} y={H - 8} textAnchor="middle" className="bl3-axis">{dayLabel(series[i].day)}</text>
        ))}
      </svg>

      {hovered && (
        <div className="bl3-tip" style={{ left: Math.min(Math.max(padL + (hover! + 0.5) * slot, 90), width - 90) }}>
          <strong>{dayLabel(hovered.day, true)}</strong>
          {categories.filter((c) => hovered.spend[c] > 0).map((c) => (
            <span key={c}><i style={{ background: CATEGORY_META[c].color }} />{CATEGORY_META[c].label}<em>{formatINR(hovered.spend[c], 2)}</em></span>
          ))}
          <span className="tot">Total <em>{formatINR(visibleTotal(hovered), 2)}</em></span>
        </div>
      )}

      <div className="bl3-legend">
        {categories.map((c) => <span key={c}><i style={{ background: CATEGORY_META[c].color }} /> {CATEGORY_META[c].label}</span>)}
      </div>
    </div>
  );
}

/* ────────────────────────────── helpers ────────────────────────────── */

function startOfMonth(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), 1);
}
function shortDate(value: string | null): string {
  if (!value) return "—";
  return new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "2-digit" });
}
function dayLabel(key: string, long = false): string {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-IN",
    long ? { weekday: "short", day: "numeric", month: "short" } : { day: "numeric", month: "short" });
}
function niceCeil(value: number): number {
  if (value <= 0) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const normalized = value / magnitude;
  const step = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  return step * magnitude;
}
function shortMoney(value: number): string {
  if (value >= 1000) return `₹${(value / 1000).toFixed(value >= 10000 ? 0 : 1)}k`;
  return `₹${value < 10 ? value.toFixed(1) : Math.round(value)}`;
}
function axisTicks(length: number): number[] {
  if (length <= 1) return [0];
  const target = Math.min(6, length);
  const step = (length - 1) / (target - 1);
  const ticks = new Set<number>();
  for (let i = 0; i < target; i++) ticks.add(Math.round(i * step));
  return [...ticks];
}
