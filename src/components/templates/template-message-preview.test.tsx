import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it } from "vitest";
import messages from "../../../messages/en.json";
import type { MessageTemplate } from "@/types";
import { TemplateMessagePreview } from "./template-message-preview";

const template: MessageTemplate = {
  created_at: "2026-12-10T00:00:00Z",
  id: "template", user_id: "owner", name: "ops_welcome", category: "Utility",
  body_text: "Hello {{1}}", header_type: "text", header_content: "Welcome",
  footer_text: "Footer text", buttons: [{ type: "QUICK_REPLY", text: "Reply" }],
};

function render(selected: MessageTemplate | null, bodyText?: string) {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={messages}>
      <TemplateMessagePreview template={selected} bodyText={bodyText} />
    </NextIntlClientProvider>,
  );
}

describe("TemplateMessagePreview", () => {
  it("shows the complete long message inside a keyboard-accessible scroll region", () => {
    const body = "Long message ".repeat(1000) + "Final line";
    const html = render({ ...template, body_text: body });
    expect(html).toContain(body);
    expect(html).toContain('role="region"');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain("overflow-y-auto");
    expect(html).not.toContain("line-clamp");
  });

  it("shows resolved content, header, footer and non-interactive button labels", () => {
    const html = render(template, "Hello Alice");
    for (const text of ["Hello Alice", "Welcome", "Footer text", "Reply"]) {
      expect(html).toContain(text);
    }
    expect(html).not.toContain("{{1}}");
    expect(html).not.toContain("<button");
  });

  it("renders a selection hint when nothing is selected", () => {
    const html = render(null);
    expect(html).toContain(messages.Inbox.templatePicker.pickTemplate);
    expect(html).not.toContain("ops_welcome");
  });
});
