import { describe, expect, it } from "vitest";
import { lookupForPrompt, lookupTerms, namePatterns } from "./lookup";

describe("lookupTerms", () => {
  it("takes names and numbers of the last turns, without common words", () => {
    const terms = lookupTerms([
      { role: "user", content: "salva o contato da Maria Souza, 64 99999-1234" },
    ]);
    expect(terms.phones).toEqual(["64999991234"]);
    expect(terms.words).toEqual(["maria", "souza"]);
  });

  it("keeps a named contact across several short follow-ups", () => {
    const terms = lookupTerms([
      { role: "user", content: "Maria Souza" },
      { role: "assistant", content: "Qual valor?" },
      { role: "user", content: "80 reais" },
      { role: "assistant", content: "Qual etapa?" },
      { role: "user", content: "a primeira" },
    ]);
    expect(terms.words).toContain("maria");
    expect(terms.words).toContain("souza");
  });

  it("folds accents and skips ids and links", () => {
    const terms = lookupTerms([
      { role: "user", content: "abre um negócio pro João em /inbox?c=11111111-1111-4111-8111-111111111111" },
    ]);
    expect(terms.words).toEqual(["joao"]);
    expect(terms.phones).toEqual([]);
  });

  it("looks at the newest turns first", () => {
    const terms = lookupTerms([
      { role: "user", content: "Carla" },
      { role: "assistant", content: "Pronto" },
      { role: "user", content: "Bruno" },
    ]);
    expect(terms.words.slice(0, 2)).toEqual(["bruno", "carla"]);
  });
});

describe("namePatterns", () => {
  it("matches the start of any word, with or without accents", () => {
    expect(namePatterns("joao")).toEqual(["j___%", "% j___%"]);
    expect(namePatterns("goncalves")).toEqual(["g_n__lv_s%", "% g_n__lv_s%"]);
  });
});

describe("lookupForPrompt", () => {
  it("says when nothing was found", () => {
    expect(lookupForPrompt([], { phones: [], words: [] })).toBe("");
    expect(lookupForPrompt([], { phones: [], words: ["maria"] })).toMatch(/Nenhum contato/);
  });

  it("lists ids, number, tags and open deals", () => {
    const text = lookupForPrompt(
      [
        {
          id: "c1",
          name: "Maria",
          phone: "5564999991234",
          email: null,
          tags: ["VIP"],
          conversationId: "v1",
          deals: [{ id: "d1", title: "Corte", stage: "Novo", pipelineId: "p1" }],
        },
      ],
      { phones: [], words: ["maria"] }
    );
    expect(text).toContain("Maria [contato c1; conversa v1]");
    expect(text).toContain("telefone +5564999991234");
    expect(text).toContain("tags: VIP");
    expect(text).toContain('"Corte" [negócio d1], etapa Novo');
  });
});
