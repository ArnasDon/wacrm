// src/v3/dashboard/dashboard-types.ts
//
// The ONE shape every Dashboard v3 section reads from.
//
//  - EMPTY_DASHBOARD : the zero state. No demo numbers live in the app.
//  - `sample` flags: kept for the "Sample data" chip. All false now, because
//                    the dashboard no longer ships any invented numbers.
//  - To wire a section, fill its fields from real queries in `dashboard-data.ts`.

export type SectionKey =
  | "flow" | "setup" | "attn" | "kpi" | "vol" | "money" | "camp"
  | "health" | "people" | "leads" | "best" | "act" | "learn";

export type SampleFlag = boolean | "partial";

export type Tone = "green" | "teal" | "blue" | "violet" | "amber" | "rose";

export interface FunnelData {
  sent: number; delivered: number; read: number; replied: number; leads: number; won: number;
}

export interface KpiTile {
  label: string; value: string; delta: string; deltaTone: "up" | "down"; tone: Tone; spark: number[];
}

export interface CampaignRow {
  id: string; name: string; template: string;
  sent: number; total: number;
  deliveredPct: number | null; readPct: number | null; repliesPct: number | null; clicksPct: number | null;
  cost: number | null;
  status: "Completed" | "Sending" | "Scheduled" | "Draft" | "Failed";
  statusNote?: string;
}

export interface DashboardV3Data {
  firstName: string;
  sample: Record<SectionKey, SampleFlag>;

  funnel: FunnelData;
  sources: { label: string; pct: number; color: string }[];
  /** Totals used by the goal ring (what has been achieved so far). */
  goalActuals: { revenue: number; leads: number; replies: number; deals: number; sent: number };
  wonDealsNote: string;
  ticker: { who: string; rest: string }[];
  nextAction: { title: string; detail: string; cta: string; href: string; segment: number; estReplies: number; estCost: number; costPerReply: number };

  setup: { done: number; steps: { title: string; sub: string; done: boolean; cta?: string; href?: string }[] };

  attention: {
    repliesPending: number; expiringSoon: number; hoursBars: { h: number; hot?: boolean }[];
    failed: number; failedCap: number; failedNotOnWa: number; failedPaused: number; failedOther: number;
    rejectedTemplates: { name: string; reason: string }[]; inReview: number;
    runwayDays: number; balance: number; perDay: number; plannedThisWeek: number; runsOutOn: string;
  };

  kpis: KpiTile[];
  volume: { day: string; sent: number; read: number; failed: number }[];

  wallet: { balance: number; toppedUp: string; daysLeft: number; spark: number[]; cats: { label: string; color: string; amount: number }[] };
  spend: {
    total: number; budget: number;
    rows: { label: string; color: string; amount: number; msgs: number | null; note?: string }[];
    avgDay: number; cpl: number; cpr: number;
  };
  billing: {
    plan: string; status: string; price: number; renews: string;
    usage: { label: string; used: number; max: number; warn?: boolean }[];
    payment: string; gst: string; lastInvoice: string; nextInvoice: string;
  };

  campaigns: CampaignRow[];

  health: { quality: string; qualityNote: string; limitUsed: number; limitMax: number | null; tier: string; resetsIn: string; optOut: number | null; block: number | null };

  queue: {
    waiting: { initials: string; name: string; preview: string; tag: string; tone: "a" | "r" | "g" }[];
    total: number; avgFirst: string; unassigned: number; resolved: number;
  };
  topTemplates: { name: string; meta: string; rate?: string; rejected?: string }[];

  leads: { newLeads: number; sourceNote: string; qualified: number; qualifiedPct: number; openValue: number; openCount: number; wonValue: number; wonCount: number };

  heat: number[][]; // 7 rows (Mon..Sun) x 12 cols (9am..8pm), values 0..1
  bestNote: string;

  activity: { text: string; when: string }[];
}

/** 7 rows (Mon..Sun) x 12 cols (9am..8pm) of zeros: "no data yet". */
export function emptyHeat(): number[][] {
  return Array.from({ length: 7 }, () => Array.from({ length: 12 }, () => 0));
}

/**
 * The starting point for the dashboard: real zeros, never made-up numbers.
 * `dashboard-data.ts` writes real values over it as each query returns.
 * Anything we cannot measure yet stays empty / "—" instead of being invented.
 */
export const EMPTY_DASHBOARD: DashboardV3Data = {
  firstName: "there",
  sample: {
    flow: false, setup: false, attn: false, kpi: false, vol: false, money: false, camp: false,
    health: false, people: false, leads: false, best: false, act: false, learn: false,
  },

  funnel: { sent: 0, delivered: 0, read: 0, replied: 0, leads: 0, won: 0 },
  sources: [],
  goalActuals: { revenue: 0, leads: 0, replies: 0, deals: 0, sent: 0 },
  wonDealsNote: "No deals won from these messages yet",
  ticker: [],
  nextAction: {
    title: "Send your first broadcast.", detail: "Ideas for your next step appear here once messages have gone out.",
    cta: "Create broadcast", href: "/broadcasts/new", segment: 0, estReplies: 0, estCost: 0, costPerReply: 0,
  },

  setup: { done: 0, steps: [] }, // filled from real data; hidden until then

  attention: {
    repliesPending: 0, expiringSoon: 0, hoursBars: [],
    failed: 0, failedCap: 0, failedNotOnWa: 0, failedPaused: 0, failedOther: 0,
    rejectedTemplates: [], inReview: 0,
    runwayDays: 0, balance: 0, perDay: 0, plannedThisWeek: 0, runsOutOn: "",
  },

  kpis: [
    { label: "Messages sent", value: "—", delta: "", deltaTone: "up", tone: "green", spark: [] },
    { label: "Delivered", value: "—", delta: "", deltaTone: "up", tone: "teal", spark: [] },
    { label: "Read", value: "—", delta: "", deltaTone: "up", tone: "blue", spark: [] },
    { label: "Reply rate", value: "—", delta: "", deltaTone: "up", tone: "violet", spark: [] },
    { label: "Cost per reply", value: "—", delta: "", deltaTone: "up", tone: "amber", spark: [] },
  ],
  volume: [],

  wallet: { balance: 0, toppedUp: "", daysLeft: 0, spark: [], cats: [] },
  spend: { total: 0, budget: 0, rows: [], avgDay: 0, cpl: 0, cpr: 0 },
  billing: {
    plan: "—", status: "", price: 0, renews: "", usage: [],
    payment: "", gst: "", lastInvoice: "", nextInvoice: "",
  },

  campaigns: [],

  health: { quality: "—", qualityNote: "", limitUsed: 0, limitMax: null, tier: "—", resetsIn: "—", optOut: null, block: null },

  queue: { waiting: [], total: 0, avgFirst: "—", unassigned: 0, resolved: 0 },
  topTemplates: [],

  leads: { newLeads: 0, sourceNote: "", qualified: 0, qualifiedPct: 0, openValue: 0, openCount: 0, wonValue: 0, wonCount: 0 },

  heat: emptyHeat(),
  bestNote: "",

  activity: [],
};

// ── formatting helpers shared by sections ──────────────────────────────────
export const inr = (n: number) => n.toLocaleString("en-IN");
export const rupee = (n: number) => `₹${n.toLocaleString("en-IN")}`;
export const pct1 = (n: number) => `${n.toFixed(1)}%`;
