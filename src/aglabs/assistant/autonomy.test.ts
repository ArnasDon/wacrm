import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AUTONOMOUS_KINDS, parseAction } from "./protocol";
import { restoreMessages } from "./chat";
import { insightTargets, insightsForPrompt, type Insights } from "@/aglabs/sales/insights";

const DEAL = "22222222-2222-4222-8222-222222222222";
const STAGE = "33333333-3333-4333-8333-333333333333";
const OTHER = "44444444-4444-4444-8444-444444444444";

describe("Tom's autonomy (#47)", () => {
  it("acts alone only on internal, undoable kinds", () => {
    expect([...AUTONOMOUS_KINDS].sort()).toEqual(["contact", "contact_edit", "deal", "note", "stage"]);
  });

  it("parses a stage move only with valid ids", () => {
    expect(parseAction({ kind: "stage", dealId: DEAL, dealTitle: "Plano", stageId: STAGE, stageName: "Proposta" })).toEqual({
      kind: "stage",
      dealId: DEAL,
      dealTitle: "Plano",
      stageId: STAGE,
      stageName: "Proposta",
    });
    expect(parseAction({ kind: "stage", dealId: "x", stageId: STAGE })).toBeNull();
  });

  it("lets a deal move only to stages of its own pipeline", () => {
    const insights = {
      awaitingReply: 0,
      stalledCount: 0,
      stalled: [],
      followUps: [], leads: [], reactivation: [],
      stats: { windowDays: 90, won: 0, wonValue: 0, lost: 0, winRate: null, avgDaysToWin: null, openDeals: 1, openValue: 100, bottleneck: null, lostAt: [], currency: "BRL" },
      openDeals: [{ dealId: DEAL, title: "Plano", contactName: "Ana", pipelineId: "p1", stage: "Novo" }],
      pipelines: [
        { id: "p1", name: "Vendas", stages: [{ id: STAGE, name: "Proposta" }] },
        { id: "p2", name: "Pós-venda", stages: [{ id: OTHER, name: "Onboarding" }] },
      ],
    } as Insights;
    const targets = insightTargets(insights);
    expect(targets.deals.get(DEAL)?.has(STAGE)).toBe(true);
    expect(targets.deals.get(DEAL)?.has(OTHER)).toBe(false);
    const prompt = insightsForPrompt(insights);
    expect(prompt).toContain(`[negócio ${DEAL}]`);
    expect(prompt).toContain(`"Proposta" [etapa ${STAGE}]`);
  });

  it("keeps undone and self-applied cards when restoring the chat", () => {
    const [m] = restoreMessages([
      {
        id: "c",
        role: "assistant",
        content: "Movi",
        actions: [
          { id: "11111111-1111-4111-8111-111111111111", action: { kind: "stage", dealId: DEAL, stageId: STAGE }, status: "undone", auto: true },
        ],
      },
    ]);
    expect(m.actions?.[0]).toMatchObject({ status: "undone", auto: true });
  });

  it("migration 9016 records undo data and reverts only an unchanged deal", () => {
    const sql = readFileSync(join(process.cwd(), "supabase/migrations/9016_aglabs_assistant_autonomy.sql"), "utf8");
    expect(sql).toMatch(/CHECK \(autonomy IN \('ask', 'internal'\)\)/);
    expect(sql).toMatch(/'quick_reply', 'automation', 'note', 'flow', 'stage'/);
    expect(sql).toMatch(/status IN \('running', 'done', 'undone'\)/);
    expect(sql).toMatch(/AND stage_id = \(v\.undo->>'to_stage_id'\)::uuid/);
    expect(sql).toMatch(/pipeline_id = v_pipeline/);
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION aglabs_undo_assistant_action\(UUID, UUID\) FROM PUBLIC, anon, authenticated/);
  });
  it("migration 9020 keeps every earlier kind and undoes contacts and deals only when untouched", () => {
    const sql = readFileSync(join(process.cwd(), "supabase/migrations/9020_aglabs_assistant_contacts_deals.sql"), "utf8");
    expect(sql).toMatch(/'quick_reply', 'automation', 'note', 'flow', 'stage', 'contact', 'contact_edit', 'deal'/);
    // Earlier branches survive the redefinition.
    for (const piece of ["INSERT INTO quick_replies", "INSERT INTO contact_notes", "INSERT INTO flow_nodes", "INSERT INTO automation_steps"]) {
      expect(sql).toContain(piece);
    }
    expect(sql).toMatch(/AND stage_id = \(v\.undo->>'to_stage_id'\)::uuid/);
    expect(sql).toMatch(/NOT EXISTS \(SELECT 1 FROM conversations WHERE contact_id = c\.id\)/);
    expect(sql).toMatch(/name IS NOT DISTINCT FROM v\.undo->'after'->>'name'/);
    expect(sql).toMatch(/AND status = 'open'\s+AND updated_at = \(v\.undo->>'revision'\)::timestamptz;\s+IF NOT FOUND/);
    expect(sql).toMatch(/WHERE t\.account_id = p_account_id/);
    for (const fn of ["aglabs_apply_assistant_action(UUID, UUID, UUID, TEXT, JSONB, JSONB)", "aglabs_undo_assistant_action(UUID, UUID)", "aglabs_assistant_add_tags(UUID, UUID, JSONB)"]) {
      expect(sql).toContain(`REVOKE ALL ON FUNCTION ${fn} FROM PUBLIC, anon, authenticated`);
    }
  });
});
