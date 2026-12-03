import { describe, expect, it } from "vitest";
import { PROMPT_TEMPLATES, fillTemplate, templateBlanks } from "./prompt-templates";

describe("prompt templates", () => {
  const beleza = PROMPT_TEMPLATES[0];

  it("opens with the company summary when there is one", () => {
    const text = fillTemplate(beleza, "Barbearia do Zé: cortes em Rio Verde");
    expect(text.startsWith("Barbearia do Zé: cortes em Rio Verde\n")).toBe(true);
    expect(text).not.toContain("[nome]");
  });

  it("keeps the intro with blanks when there is no summary", () => {
    expect(fillTemplate(beleza)).toContain("Somos [nome]");
  });

  it("finds the blanks left to fill", () => {
    expect(templateBlanks("Somos [nome] em [cidade].")).toEqual(["[nome]", "[cidade]"]);
    expect(templateBlanks("Corte R$ 40. Atendemos de terça a sábado.")).toEqual([]);
    for (const t of PROMPT_TEMPLATES) expect(templateBlanks(fillTemplate(t)).length).toBeGreaterThan(0);
  });
});
