import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it } from "vitest";
import { ConversationList } from "./conversation-list";
import type { Conversation } from "@/types";
import messages from "../../../messages/en.json";

function conversation(
  id: string,
  unread: number,
  role?: string,
): Conversation {
  return {
    id,
    user_id: "u1",
    contact_id: `ct-${id}`,
    status: "open",
    unread_count: unread,
    created_at: "",
    updated_at: "",
    contact: {
      id: `ct-${id}`,
      user_id: "u1",
      account_id: "a1",
      phone: "123",
      created_at: "",
      updated_at: "",
      custom_field_values: role ? { role } : {},
    },
  };
}

const render = (conversations: Conversation[]) =>
  renderToStaticMarkup(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <ConversationList
        activeConversationId={null}
        onSelect={() => {}}
        conversations={conversations}
        onConversationsLoaded={() => {}}
      />
    </NextIntlClientProvider>,
  );

describe("ConversationList header", () => {
  it("shows Students and Teachers tabs with Students selected", () => {
    const html = render([]);
    expect(html).toMatch(/role="tab" aria-selected="true"[^>]*>Students/);
    expect(html).toMatch(/role="tab" aria-selected="false"[^>]*>Teachers/);
  });

  it("badges each tab with its unread conversations", () => {
    const html = render([
      conversation("a", 2, "מורה מקצועי"),
      conversation("b", 1),
      conversation("c", 4),
      conversation("d", 0),
    ]);
    expect(html).toMatch(/>Students<span[^>]*>2<\/span>/);
    expect(html).toMatch(/>Teachers<span[^>]*>1<\/span>/);
  });

  it("starts on the Open status filter", () => {
    const html = render([]);
    expect(html).toMatch(/aria-haspopup="menu"[^>]*>Open</);
  });
});
