import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it } from "vitest";
import messages from "../../../messages/en.json";
import { TemplateVariableInput, templateContactFieldValue } from "./template-variable-input";

describe("template contact-field values", () => {
  it("resolves a selected field and never invents a missing value", () => {
    expect(templateContactFieldValue({ name: " Alice " }, "name")).toBe("Alice");
    expect(templateContactFieldValue({ phone: "+919876543210" }, "phone")).toBe("+919876543210");
    expect(templateContactFieldValue({ name: "Alice" }, "email")).toBe("");
    expect(templateContactFieldValue({ name: "Alice" }, "1")).toBe("");
    expect(templateContactFieldValue(null, "name")).toBe("");
  });

  it("offers manual values and available contact fields with a required input", () => {
    const html = renderToStaticMarkup(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <TemplateVariableInput label="Body {{1}}" value="" onChange={() => undefined}
          recipient={{ name: "Alice", phone: "+919876543210" }} placeholder="Enter value" />
      </NextIntlClientProvider>,
    );
    expect(html).toContain("Static Value");
    expect(html).toContain('value="name"');
    expect(html).toContain('value="phone"');
    expect(html).toMatch(/<option[^>]*value="email"[^>]*disabled/);
    expect(html).toMatch(/<input[^>]*required/);
    expect(html).toContain("Body {{1}}");
  });
});
