import { describe, expect, it } from "vitest";

import { getFlowTemplate, listFlowTemplates } from "./templates";
import { validateFlowForActivation } from "./validate";

/** Every text someone reads, in order. */
function readable(value: unknown, key = ""): string[] {
  if (typeof value === "string") {
    return /^(name|description|keywords|text|header_text|footer_text|title|button_label|note|prompt_text)$/.test(key)
      ? [value]
      : [];
  }
  if (Array.isArray(value)) return value.flatMap((item) => readable(item, key));
  if (value && typeof value === "object") return Object.entries(value).flatMap(([k, v]) => readable(v, k));
  return [];
}

describe("las plantillas se crean en el idioma de la aplicación (UI-004)", () => {
  it.each(["es", "ko"])("%s: ningún texto queda en inglés y todas se pueden activar", (locale) => {
    const english = listFlowTemplates("en");
    listFlowTemplates(locale).forEach((template, i) => {
      const original = readable(english[i]);
      const own = readable(template);
      expect(own).toHaveLength(original.length);
      expect(own.filter((text, n) => text === original[n])).toEqual([]);
      expect(template.nodes.map((n) => n.node_key)).toEqual(english[i].nodes.map((n) => n.node_key));
      expect(validateFlowForActivation(template as never, template.nodes as never)).toEqual([]);
    });
  });

  it("un idioma sin traducción usa el inglés", () => {
    expect(getFlowTemplate("faq_bot", "fr")?.name).toBe("FAQ bot");
    expect(getFlowTemplate("nada", "es")).toBeNull();
  });
});
