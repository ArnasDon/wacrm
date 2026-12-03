import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./select";

describe("Select", () => {
  it("shows the label of the chosen option, not its raw value", () => {
    const html = renderToStaticMarkup(
      <Select value="static">
        <SelectTrigger>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="static">Valor fixo</SelectItem>
          <SelectItem value="field">Campo do contato</SelectItem>
        </SelectContent>
      </Select>,
    );
    expect(html).toContain("Valor fixo");
    expect(html).not.toMatch(/>static</);
  });

  it("finds options rendered from a list", () => {
    const options = [
      { value: "7", label: "Últimos 7 dias" },
      { value: "30", label: "Últimos 30 dias" },
    ];
    const html = renderToStaticMarkup(
      <Select value="30">
        <SelectTrigger>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>,
    );
    expect(html).toContain("Últimos 30 dias");
  });
});
