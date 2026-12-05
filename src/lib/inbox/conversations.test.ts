import { describe, it, expect } from "vitest";
import {
  conversationAudience,
  countUnreadByAudience,
  matchesContactFilters,
  parseStoredAudience,
  normalizeConversation,
} from "./conversations";
import type { Conversation } from "@/types";

function makeConversation(
  contact: Partial<Conversation["contact"]> | null,
): Conversation {
  return {
    id: "c1",
    user_id: "u1",
    contact_id: "ct1",
    status: "open",
    unread_count: 0,
    created_at: "",
    updated_at: "",
    contact: contact
      ? {
          id: "ct1",
          user_id: "u1",
          account_id: "a1",
          phone: "123",
          created_at: "",
          updated_at: "",
          ...contact,
        }
      : undefined,
  };
}

const tag = (id: string, name = id) => ({
  id,
  user_id: "u1",
  name,
  color: "#fff",
  created_at: "",
});

describe("matchesContactFilters", () => {
  it("matches everything when no filters are set", () => {
    const conv = makeConversation({ company: "Acme", tags: [tag("t1")] });
    expect(matchesContactFilters(conv, { tagIds: [], company: null })).toBe(
      true,
    );
    expect(makeConversation(null)).toBeDefined();
    expect(
      matchesContactFilters(makeConversation(null), {
        tagIds: [],
        company: null,
      }),
    ).toBe(true);
  });

  it("uses OR logic across tags", () => {
    const conv = makeConversation({ tags: [tag("t1"), tag("t2")] });
    expect(
      matchesContactFilters(conv, { tagIds: ["t2", "t9"], company: null }),
    ).toBe(true);
    expect(
      matchesContactFilters(conv, { tagIds: ["t9"], company: null }),
    ).toBe(false);
  });

  it("excludes conversations whose contact has no tags when a tag filter is active", () => {
    const conv = makeConversation({ tags: [] });
    expect(
      matchesContactFilters(conv, { tagIds: ["t1"], company: null }),
    ).toBe(false);
    expect(
      matchesContactFilters(makeConversation(null), {
        tagIds: ["t1"],
        company: null,
      }),
    ).toBe(false);
  });

  it("matches company exactly, trimming whitespace", () => {
    const conv = makeConversation({ company: "  Acme  " });
    expect(
      matchesContactFilters(conv, { tagIds: [], company: "Acme" }),
    ).toBe(true);
    expect(
      matchesContactFilters(conv, { tagIds: [], company: "Other" }),
    ).toBe(false);
  });

  it("requires both tag and company to match when both are set (AND across facets)", () => {
    const conv = makeConversation({ company: "Acme", tags: [tag("t1")] });
    expect(
      matchesContactFilters(conv, { tagIds: ["t1"], company: "Acme" }),
    ).toBe(true);
    expect(
      matchesContactFilters(conv, { tagIds: ["t1"], company: "Other" }),
    ).toBe(false);
    expect(
      matchesContactFilters(conv, { tagIds: ["tX"], company: "Acme" }),
    ).toBe(false);
  });
});

describe("normalizeConversation", () => {
  it("flattens embedded contact_tags into contact.tags", () => {
    const raw = {
      id: "c1",
      user_id: "u1",
      contact_id: "ct1",
      status: "open" as const,
      unread_count: 0,
      created_at: "",
      updated_at: "",
      contact: {
        id: "ct1",
        user_id: "u1",
        account_id: "a1",
        phone: "123",
        created_at: "",
        updated_at: "",
        contact_tags: [{ tags: tag("t1", "VIP") }, { tags: null }],
      },
    };
    const normalized = normalizeConversation(raw);
    expect(normalized.contact?.tags).toEqual([tag("t1", "VIP")]);
    // The raw join key is dropped from the flattened contact.
    expect(
      (normalized.contact as unknown as Record<string, unknown>).contact_tags,
    ).toBeUndefined();
  });

  it("passes through a conversation with no contact", () => {
    const raw = {
      id: "c1",
      user_id: "u1",
      contact_id: "ct1",
      status: "open" as const,
      unread_count: 0,
      created_at: "",
      updated_at: "",
      contact: null,
    };
    // A contactless row passes through untouched (consumers use `?.`).
    expect(normalizeConversation(raw).contact).toBeNull();
  });

  it("flattens embedded contact_custom_values into contact.custom_field_values", () => {
    const raw = {
      id: "c1",
      user_id: "u1",
      contact_id: "ct1",
      status: "open" as const,
      unread_count: 0,
      created_at: "",
      updated_at: "",
      contact: {
        id: "ct1",
        user_id: "u1",
        account_id: "a1",
        phone: "123",
        created_at: "",
        updated_at: "",
        contact_custom_values: [
          { value: "מנהל", custom_fields: { field_name: "role" } },
          { value: "x", custom_fields: { field_name: "town" } },
          { value: null, custom_fields: { field_name: "school" } },
          { value: "orphan", custom_fields: null },
        ],
      },
    };
    const normalized = normalizeConversation(raw);
    expect(normalized.contact?.custom_field_values).toEqual({
      role: "מנהל",
      town: "x",
    });
    expect(
      (normalized.contact as unknown as Record<string, unknown>)
        .contact_custom_values,
    ).toBeUndefined();
  });
});

describe("conversationAudience", () => {
  it("treats a contact with a role as a teacher", () => {
    expect(
      conversationAudience(
        makeConversation({ custom_field_values: { role: "מורה מקצועי" } }),
      ),
    ).toBe("teachers");
  });

  it("treats a blank role as a student", () => {
    expect(
      conversationAudience(
        makeConversation({ custom_field_values: { role: "  " } }),
      ),
    ).toBe("students");
  });

  it("treats a contact without a role as a student", () => {
    expect(
      conversationAudience(
        makeConversation({ custom_field_values: { town: "x" } }),
      ),
    ).toBe("students");
    expect(conversationAudience(makeConversation({}))).toBe("students");
  });

  it("treats a conversation without a contact as a student", () => {
    expect(conversationAudience(makeConversation(null))).toBe("students");
  });
});

describe("countUnreadByAudience", () => {
  it("counts conversations with unread messages per tab, whatever their status", () => {
    const teacher = (unread: number, status: "open" | "closed" = "open") => ({
      ...makeConversation({ custom_field_values: { role: "מנהלת" } }),
      unread_count: unread,
      status,
    });
    const student = (unread: number) => ({
      ...makeConversation({}),
      unread_count: unread,
    });
    expect(
      countUnreadByAudience([
        teacher(3),
        teacher(1, "closed"),
        teacher(0),
        student(2),
        student(0),
      ]),
    ).toEqual({ teachers: 2, students: 1 });
  });
});

describe("parseStoredAudience", () => {
  it("restores a stored tab", () => {
    expect(parseStoredAudience("teachers")).toBe("teachers");
    expect(parseStoredAudience("students")).toBe("students");
  });

  it("falls back to students for a missing or unknown value", () => {
    expect(parseStoredAudience(null)).toBe("students");
    expect(parseStoredAudience("all")).toBe("students");
  });
});
