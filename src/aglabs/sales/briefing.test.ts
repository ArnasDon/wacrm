import { describe, expect, it } from "vitest";
import { briefingItems, SPEECH_HREF, speechParts, speechText } from "./briefing";
import type { Insights } from "./insights";

const empty: Insights = {
  awaitingReply: 0,
  stalledCount: 0,
  stalled: [],
  followUps: [],
  leads: [],
  reactivation: [],
  stats: {
    windowDays: 30,
    won: 0,
    wonValue: 0,
    lost: 0,
    winRate: null,
    avgDaysToWin: null,
    openDeals: 0,
    openValue: 0,
    bottleneck: null,
    lostAt: [],
    currency: "BRL",
  },
};

const stalled = {
  dealId: "d1",
  title: "Site novo",
  value: 2500,
  currency: "BRL",
  contactId: "c1",
  contactName: "Ana",
  conversationId: "v1",
  stage: "Proposta",
  idleDays: 4,
  next: "Mandar um follow-up",
};

describe("speechText", () => {
  it("stays quiet when there is nothing to say", () => {
    expect(speechText(empty)).toBeNull();
  });

  it("says the day in one line, at most three things", () => {
    expect(speechText({ ...empty, stalledCount: 1, stalled: [stalled] })).toBe("Hoje tem 1 negócio parado.");
    expect(
      speechText({
        ...empty,
        awaitingReply: 2,
        stalledCount: 2,
        stalled: [stalled, { ...stalled, dealId: "d2" }],
        followUps: [{ conversationId: "v2", contactId: null, contactName: "Bia", silentDays: 3, lastMessage: null, openValue: 0 }],
        reactivation: [{ contactId: "c3", contactName: "Caio", conversationId: null, wonValue: 900, quietDays: 80 }],
      })
    ).toBe("Hoje tem 2 conversas esperando resposta, 2 negócios parados e 1 cliente sem retorno.");
  });
});

describe("speechParts", () => {
  it("leads each part to the screen that acts on it", () => {
    const parts = speechParts({
      ...empty,
      awaitingReply: 12,
      leads: [{ contactId: "c2", contactName: "Bia", conversationId: "v2", score: 80, heat: "quente", reasons: [] }],
    });
    expect(parts).toEqual([
      { text: "12 conversas esperando resposta", href: SPEECH_HREF.waiting },
      { text: "1 lead quente", href: SPEECH_HREF.briefing },
    ]);
    expect(SPEECH_HREF.waiting).toBe("/inbox?filter=waiting");
  });
});

describe("briefingItems", () => {
  it("puts money at risk first and keeps only hot leads", () => {
    const items = briefingItems({
      ...empty,
      stalled: [stalled],
      leads: [
        { contactId: "c2", contactName: "Bia", conversationId: "v2", score: 80, heat: "quente", reasons: ["pediu orçamento"] },
        { contactId: "c4", contactName: "Dani", conversationId: null, score: 20, heat: "frio", reasons: [] },
      ],
    });
    expect(items.map((i) => i.kind)).toEqual(["Parado", "Lead quente"]);
    expect(items[0].what).toMatch(/R\$\s?2\.500 · 4 dias/);
    expect(items[0].ask).toMatch(/Ana/);
  });
});
