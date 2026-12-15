"use client";

// src/v3/dashboard/dashboard-data.ts
//
// Builds the single `DashboardV3Data` object for the page.
//
//   EMPTY_DASHBOARD  ──(real values written over it as queries return)──►  data
//
// There are NO invented numbers in this file or in dashboard-types.ts.
//
// REAL today:   greeting name, campaigns table, last-7-day messages sent (+trend),
//               delivered / read / reply rates, WhatsApp quality / tier / 24h quota,
//               open deals, activity feed, template counts + rejected template names,
//               setup checklist, wallet balance, plan name.
// NOT MEASURED YET (shown as "—" or left empty, never guessed): leads/won in the funnel,
//               revenue goal actuals, failure reasons, spend breakdown, invoices,
//               reply queue, top templates, best-time heatmap, opt-out / block rates.
//
// To wire one: load its real numbers below and write them over `d`.

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { useBusiness } from "@/hooks/use-business";
import {
  loadMetrics, loadActivity, loadConversationsSeries, loadMessagingQuotaUsage,
} from "@/lib/dashboard/queries";
import type { MetricsBundle, ActivityItem, ConversationsSeriesPoint } from "@/lib/dashboard/types";
import { describeMessagingTier } from "@/lib/whatsapp/messaging-tier";
import type { Broadcast } from "@/types";
import { EMPTY_DASHBOARD, type CampaignRow, type DashboardV3Data } from "./dashboard-types";

interface WaConfigState {
  connected: boolean;
  phone_info?: { display_phone_number?: string; quality_rating?: string; messaging_limit_tier?: string };
}

function ago(iso: string): string {
  const diff = Math.max(0, Date.now() - new Date(iso).getTime());
  const m = Math.floor(diff / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} minute${m === 1 ? "" : "s"} ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} hour${h === 1 ? "" : "s"} ago`;
  const d = Math.floor(h / 24);
  return `${d} day${d === 1 ? "" : "s"} ago`;
}

const pct1 = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);

function statusOf(b: Broadcast): CampaignRow["status"] {
  switch (b.status) {
    case "sending": return "Sending";
    case "scheduled": return "Scheduled";
    case "sent": return "Completed";
    case "failed": return "Failed";
    default: return "Draft";
  }
}

export function useDashboardV3Data() {
  const { profile } = useAuth();
  const { businessId, loading: businessLoading } = useBusiness();

  const [metrics, setMetrics] = useState<MetricsBundle | null>(null);
  const [activity, setActivity] = useState<ActivityItem[] | null>(null);
  const [series, setSeries] = useState<ConversationsSeriesPoint[] | null>(null);
  const [quotaUsed, setQuotaUsed] = useState<number | null>(null);
  const [recent, setRecent] = useState<Broadcast[] | null>(null);
  const [week, setWeek] = useState<Broadcast[] | null>(null);
  const [tpl, setTpl] = useState<{ approved: number; pending: number } | null>(null);
  const [rejectedTpl, setRejectedTpl] = useState<string[]>([]);
  const [contacts, setContacts] = useState<number | null>(null);
  const [wa, setWa] = useState<WaConfigState | null>(null);
  const [org, setOrg] = useState<{ balance: number; plan: string } | null>(null);

  // Wallet + plan live on the user's organization (same source as the old WalletBalanceCard).
  useEffect(() => {
    if (!profile?.org_id) return;
    const db = createClient();
    void db.from("organizations").select("credit_balance, plan_id").eq("id", profile.org_id).maybeSingle()
      .then(({ data }: { data: { credit_balance: number | string | null; plan_id: string | null } | null }) => {
        if (data) setOrg({ balance: Number(data.credit_balance) || 0, plan: data.plan_id || "free" });
      });
  }, [profile?.org_id]);

  useEffect(() => {
    if (businessLoading) return;
    const db = createClient();
    const since = new Date(Date.now() - 7 * 86400000).toISOString();

    void loadMetrics(db, businessId).then(setMetrics).catch(console.error);
    void loadActivity(db, 6, businessId).then(setActivity).catch(console.error);
    void loadConversationsSeries(db, 14, businessId).then(setSeries).catch(console.error);
    void loadMessagingQuotaUsage(db, businessId).then((q) => setQuotaUsed(q.uniqueRecipients24h)).catch(console.error);

    if (businessId) {
      void db.from("broadcasts").select("*").eq("business_id", businessId)
        .order("created_at", { ascending: false }).limit(5)
        .then(({ data }: { data: Broadcast[] | null }) => setRecent(data ?? []));
      void db.from("broadcasts").select("*").eq("business_id", businessId)
        .gte("created_at", since).limit(200)
        .then(({ data }: { data: Broadcast[] | null }) => setWeek(data ?? []));
      void db.from("whatsapp_templates").select("status").eq("business_id", businessId)
        .then(({ data }: { data: Array<{ status: string }> | null }) => {
          const rows = data ?? [];
          setTpl({
            approved: rows.filter((t) => t.status?.toLowerCase() === "approved").length,
            pending: rows.filter((t) => t.status?.toLowerCase() === "pending").length,
          });
        });
      void db.from("whatsapp_templates").select("name, status").eq("business_id", businessId).ilike("status", "rejected").limit(5)
        .then(({ data }: { data: Array<{ name: string }> | null }) => setRejectedTpl((data ?? []).map((t) => t.name).filter(Boolean)));
      void db.from("contacts").select("id", { count: "exact", head: true }).eq("business_id", businessId)
        .then(({ count }: { count: number | null }) => setContacts(count ?? 0));
    }

    void fetch("/api/whatsapp/config").then((r) => r.json()).then((j: WaConfigState) => setWa(j))
      .catch(() => setWa({ connected: false }));
  }, [businessId, businessLoading]);

  const data = useMemo<DashboardV3Data>(() => {
    // deep-ish copy so we never mutate the shared EMPTY_DASHBOARD object
    const d: DashboardV3Data = {
      ...EMPTY_DASHBOARD,
      sample: { ...EMPTY_DASHBOARD.sample },
      kpis: EMPTY_DASHBOARD.kpis.map((k) => ({ ...k })),
    };

    d.firstName = profile?.full_name?.split(" ")[0] ?? "there";

    // ── Campaigns (real) ──
    if (recent) {
      d.campaigns = recent.map((b) => ({
        id: b.id,
        name: b.name,
        template: b.template_name,
        sent: b.sent_count,
        total: b.total_recipients,
        deliveredPct: pct1(b.delivered_count, b.sent_count),
        readPct: pct1(b.read_count, b.sent_count),
        repliesPct: pct1(b.replied_count, b.sent_count),
        clicksPct: null,
        cost: null,
        status: statusOf(b),
        statusNote: b.status === "scheduled" && b.scheduled_at
          ? `Scheduled · ${new Date(b.scheduled_at).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}`
          : b.status === "failed" ? `${b.failed_count} failed` : undefined,
      }));
    }

    // ── Funnel from last-7-day broadcasts (real for the first four steps) ──
    if (week && week.length > 0) {
      const sum = (k: "sent_count" | "delivered_count" | "read_count" | "replied_count" | "failed_count") =>
        week.reduce((a, b) => a + (b[k] ?? 0), 0);
      d.funnel = { sent: sum("sent_count"), delivered: sum("delivered_count"), read: sum("read_count"), replied: sum("replied_count"), leads: 0, won: 0 };
      d.goalActuals = { ...d.goalActuals, sent: d.funnel.sent, replies: d.funnel.replied };
      d.attention = { ...d.attention, failed: sum("failed_count") };

      const unreplied = Math.max(d.funnel.read - d.funnel.replied, 0);
      if (unreplied > 0) {
        d.nextAction = {
          ...d.nextAction,
          title: "Biggest leak: read → reply.",
          detail: `${unreplied.toLocaleString("en-IN")} people read your messages in the last 7 days but did not reply.`,
          cta: "Create follow-up",
        };
      } else if (d.funnel.sent > 0) {
        d.nextAction = { ...d.nextAction, title: "Keep the conversation going.", detail: "Everyone who read your messages has replied." };
      }

      // KPI tiles 2-4 come straight from the same real counts (no comparison period yet).
      const f = d.funnel;
      const rate = (a: number, b: number) => (b > 0 ? `${(Math.round((a / b) * 1000) / 10).toFixed(1)}%` : "—");
      d.kpis[1] = { ...d.kpis[1], value: rate(f.delivered, f.sent), delta: "last 7 days" };
      d.kpis[2] = { ...d.kpis[2], value: rate(f.read, f.sent), delta: "last 7 days" };
      d.kpis[3] = { ...d.kpis[3], value: rate(f.replied, f.sent), delta: "last 7 days" };
    }

    // ── Volume: last 7 days, from broadcast counts bucketed by the day they were created ──
    if (week) {
      const days: { key: string; day: string; sent: number; read: number; failed: number }[] = [];
      for (let i = 6; i >= 0; i--) {
        const dt = new Date(Date.now() - i * 86400000);
        days.push({ key: dt.toDateString(), day: dt.toLocaleDateString("en-IN", { weekday: "short" }), sent: 0, read: 0, failed: 0 });
      }
      for (const b of week) {
        const slot = days.find((x) => x.key === new Date(b.created_at).toDateString());
        if (!slot) continue;
        slot.sent += b.sent_count ?? 0; slot.read += b.read_count ?? 0; slot.failed += b.failed_count ?? 0;
      }
      d.volume = days.map(({ day, sent, read, failed }) => ({ day, sent, read, failed }));
    }

    // ── KPI #1: messages sent, last 7 vs previous 7 days (real) ──
    if (series && series.length >= 14) {
      const last = series.slice(-7).map((s) => s.outgoing);
      const prev = series.slice(-14, -7).map((s) => s.outgoing);
      const a = last.reduce((x, y) => x + y, 0), b = prev.reduce((x, y) => x + y, 0);
      const delta = b > 0 ? Math.round(((a - b) / b) * 1000) / 10 : null;
      d.kpis[0] = {
        ...d.kpis[0],
        value: a.toLocaleString("en-IN"),
        delta: delta == null ? "no change data" : `${delta >= 0 ? "▲" : "▼"} ${Math.abs(delta)}%`,
        deltaTone: delta != null && delta < 0 ? "down" : "up",
        spark: last,
      };
    }

    // ── WhatsApp health (real quality, tier, 24h quota) ──
    if (wa) {
      if (wa.connected) {
        const tier = describeMessagingTier(wa.phone_info?.messaging_limit_tier);
        const q = wa.phone_info?.quality_rating ?? "Pending";
        d.health = {
          ...d.health,
          quality: q.charAt(0).toUpperCase() + q.slice(1).toLowerCase(),
          qualityNote: "As rated by Meta",
          limitUsed: quotaUsed ?? 0,
          limitMax: tier?.limit ?? null,
          tier: tier?.label ?? "Tier 1",
          resetsIn: "a rolling 24h window",
        };
      } else {
        d.health = { ...d.health, quality: "Offline", qualityNote: "Connect WhatsApp to see your rating", limitUsed: 0, limitMax: null, tier: "—", resetsIn: "—" };
      }
    }

    // ── Leads: new + open deals are real; qualified / won are not measured yet ──
    if (metrics) {
      d.leads = {
        ...d.leads,
        newLeads: metrics.newContactsToday.current,
        sourceNote: "added today",
        openValue: metrics.openDealsValue,
        openCount: metrics.openDealsCount,
      };
    }

    // ── Activity (real) ──
    if (activity) {
      d.activity = activity.map((a) => ({ text: a.text, when: ago(a.at) }));
    }

    // ── Setup checklist (real) ──
    if (wa && tpl && contacts != null && recent) {
      d.setup = {
        done: 0,
        steps: [
          { title: "Create workspace", sub: "Done", done: true },
          { title: "Connect WhatsApp", sub: wa.phone_info?.display_phone_number ?? (wa.connected ? "Connected" : "Not connected"), done: wa.connected, cta: "Connect →", href: "/settings" },
          { title: "Sync templates", sub: `${tpl.approved} approved`, done: tpl.approved > 0, cta: "Open studio →", href: "/settings?tab=templates" },
          { title: "Import contacts", sub: contacts > 0 ? `${contacts.toLocaleString("en-IN")} contacts` : "CSV or one at a time", done: contacts > 0, cta: "Import now →", href: "/contacts" },
          { title: "Send first broadcast", sub: recent.length ? "Sent" : "Needs contacts first", done: recent.length > 0, cta: "Create →", href: "/broadcasts/new" },
        ],
      };
      d.setup.done = d.setup.steps.filter((s) => s.done).length;
    }

    // Template counts and the real rejected names feed the "Templates" attention tile
    if (tpl) {
      d.attention = {
        ...d.attention,
        inReview: tpl.pending,
        rejectedTemplates: rejectedTpl.map((name) => ({ name, reason: "Rejected by Meta. Open Templates to edit and resubmit." })),
      };
    }

    // ── Wallet balance + plan name (real). Spend and invoices are not measured yet. ──
    if (org) {
      d.wallet = { balance: org.balance, toppedUp: "", daysLeft: 0, spark: [], cats: [] };
      d.billing = { ...d.billing, plan: `${org.plan.charAt(0).toUpperCase()}${org.plan.slice(1)} plan` };
      // Runway needs real daily spend; until then do not show a made-up number.
      d.attention = { ...d.attention, balance: org.balance, runwayDays: 0, perDay: 0 };
    }

    return d;
  }, [profile, recent, week, series, wa, quotaUsed, metrics, activity, tpl, rejectedTpl, contacts, org]);

  /** Called by the top-up modal so the card updates without a reload. */
  const setBalance = (b: number) => setOrg((o) => (o ? { ...o, balance: b } : o));

  return { data, businessId, loading: businessLoading, setBalance, orgBalance: org?.balance ?? 0 };
}
