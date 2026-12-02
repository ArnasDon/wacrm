import { describe, expect, it } from "vitest";
import { computeInsights, insightsForPrompt, type ConversationRow, type DealRow } from "./insights";

const now = new Date("2026-12-01T12:00:00Z");
const ago = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();
const ana = { id: "c-ana", name: "Ana", phone: "5511999990001" };
const bia = { id: "c-bia", name: "Bia", phone: "5511999990002" };
const caio = { id: "c-caio", name: null, phone: "5511999990003" };

function deal(p: Partial<DealRow>): DealRow {
  return {
    id: "d",
    title: "Negócio",
    value: 100,
    currency: "BRL",
    status: "open",
    stage: { name: "Proposta", position: 2, total: 4 },
    contact: ana,
    conversationId: null,
    createdAt: ago(20),
    updatedAt: ago(1),
    closedAt: null,
    expectedCloseDate: null,
    ...p,
  };
}

function conv(p: Partial<ConversationRow>): ConversationRow {
  return {
    id: "v",
    contact: ana,
    status: "open",
    lastMessageText: "Oi",
    lastMessageAt: ago(1),
    lastInboundAt: ago(1),
    lastReplyAt: ago(1),
    ...p,
  };
}

describe("computeInsights", () => {
  it("lists stalled deals by value, with the next step from the conversation", () => {
    const i = computeInsights({
      now,
      deals: [
        deal({ id: "small", value: 50, updatedAt: ago(10), contact: bia }),
        deal({ id: "big", value: 5000, updatedAt: ago(4), conversationId: "v-ana" }),
        deal({ id: "fresh", value: 9000, updatedAt: ago(1) }),
      ],
      conversations: [
        conv({ id: "v-ana", lastInboundAt: ago(6), lastReplyAt: ago(5) }),
        conv({ id: "v-bia", contact: bia, lastInboundAt: ago(3), lastReplyAt: ago(9) }),
      ],
      intentConversationIds: [],
    });
    expect(i.stalled.map((s) => s.dealId)).toEqual(["big", "small"]);
    expect(i.stalled[0].next).toMatch(/follow-up/);
    expect(i.stalled[1].next).toMatch(/Responder/);
    expect(i.stalled[1].conversationId).toBe("v-bia");
    expect(i.stats.bottleneck).toEqual({ stage: "Proposta", deals: 2 });
  });

  it("finds customers who went quiet after our message, within the window", () => {
    const i = computeInsights({
      now,
      deals: [deal({ contact: bia, value: 700 })],
      conversations: [
        conv({ id: "quiet", contact: bia, lastInboundAt: ago(8), lastReplyAt: ago(4) }),
        conv({ id: "too-old", contact: caio, lastInboundAt: ago(60), lastReplyAt: ago(45) }),
        conv({ id: "waiting", lastInboundAt: ago(3), lastReplyAt: ago(5) }),
        conv({ id: "closed", status: "closed", lastInboundAt: ago(8), lastReplyAt: ago(4) }),
      ],
      intentConversationIds: [],
    });
    expect(i.followUps.map((f) => f.conversationId)).toEqual(["quiet"]);
    expect(i.followUps[0]).toMatchObject({ contactName: "Bia", silentDays: 4, openValue: 700 });
    expect(i.awaitingReply).toBe(1);
  });

  it("scores leads with readable reasons", () => {
    const i = computeInsights({
      now,
      deals: [deal({ contact: ana, value: 1000, stage: { name: "Negociação", position: 3, total: 4 } })],
      conversations: [conv({ id: "v-ana", lastInboundAt: ago(0), lastReplyAt: ago(1) }), conv({ id: "v-caio", contact: caio, lastInboundAt: ago(10), lastReplyAt: ago(9) })],
      intentConversationIds: ["v-ana"],
    });
    expect(i.leads[0]).toMatchObject({ contactName: "Ana", heat: "quente" });
    expect(i.leads[0].score).toBeGreaterThanOrEqual(90);
    expect(i.leads[0].reasons.join(" ")).toMatch(/preço/);
    expect(i.leads.find((l) => l.contactId === "c-caio")).toBeUndefined();
  });

  it("suggests reactivating former customers gone quiet, and analyses wins and losses", () => {
    const i = computeInsights({
      now,
      deals: [
        deal({ id: "w1", status: "won", contact: caio, value: 300, createdAt: ago(130), updatedAt: ago(120), closedAt: ago(120) }),
        deal({ id: "w2", status: "won", contact: bia, value: 200, createdAt: ago(40), updatedAt: ago(30), closedAt: ago(30) }),
        deal({ id: "l1", status: "lost", contact: ana, stage: { name: "Proposta", position: 2, total: 4 }, closedAt: ago(5) }),
      ],
      conversations: [conv({ id: "v-caio", contact: caio, lastMessageAt: ago(100) })],
      intentConversationIds: [],
    });
    expect(i.reactivation).toEqual([{ contactId: "c-caio", contactName: "5511999990003", conversationId: "v-caio", wonValue: 300, quietDays: 100 }]);
    expect(i.stats).toMatchObject({ won: 1, lost: 1, winRate: 50, avgDaysToWin: 10, lostAt: [{ stage: "Proposta", deals: 1 }] });
  });

  it("writes the facts for the assistant", () => {
    const i = computeInsights({ now, deals: [deal({ updatedAt: ago(5) })], conversations: [], intentConversationIds: [] });
    const text = insightsForPrompt(i);
    expect(text).toMatch(/Negócios parados/);
    expect(text).toMatch(/parado há 5 dias/);
    expect(text).toMatch(/Clientes antigos para reativar: nenhum/);
  });
});
