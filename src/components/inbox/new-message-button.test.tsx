import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import messages from "../../../messages/en.json";
import { NewMessageButton } from "./new-message-button";

const permission = vi.hoisted(() => ({ allowed: true }));
vi.mock("@/hooks/use-can", () => ({ useCan: () => permission.allowed }));

function render() {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <NewMessageButton onClick={() => undefined} />
    </NextIntlClientProvider>,
  );
}

describe("NewMessageButton", () => {
  it("shows a labeled new-message action instead of only an icon", () => {
    permission.allowed = true;
    const html = render();
    expect(html).toContain("New message");
    expect(html).toContain('type="button"');
    expect(html).not.toMatch(/<button[^>]*\sdisabled(?:=|\s|>)/);
  });

  it("disables sending for roles without message permission", () => {
    permission.allowed = false;
    expect(render()).toMatch(/<button[^>]*\sdisabled(?:=|\s|>)/);
  });
});
