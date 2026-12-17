import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  cleanPhone,
  dedupeByPhone,
  findExistingContact,
  isExactMatch,
  isUniqueViolation,
  isValidContactPhone,
  normalizeKey,
} from "./dedupe";

describe("isValidContactPhone (UX-011)", () => {
  it.each(["+51 987 654 321", "51987654321", "+1 (555) 123-4567", "(51) 987.654.321"])("acepta %s", (phone) => {
    expect(isValidContactPhone(phone)).toBe(true);
  });
  it.each(["", "Prueba UX", "abc51987654321", "1234567", "1234567890123456", "0987654321", "5.19988E+10"])(
    "rechaza «%s»",
    (phone) => expect(isValidContactPhone(phone)).toBe(false),
  );
  it("limpia las marcas invisibles de un número copiado", () => {
    expect(cleanPhone("\u202a+51 987 654 321\u202c ")).toBe("+51 987 654 321");
  });
});

describe("normalizeKey", () => {
  it("strips every non-digit", () => {
    expect(normalizeKey("+1 (555) 123-4567")).toBe("15551234567");
    expect(normalizeKey("15551234567")).toBe("15551234567");
  });

  it("collapses different formats of the same number to one key", () => {
    expect(normalizeKey("+44 7911 123456")).toBe(normalizeKey("447911123456"));
  });
});

describe("isExactMatch", () => {
  it("treats different formatting of the same digits as exact", () => {
    expect(isExactMatch({ id: "1", phone: "+1 555-123-4567" }, "15551234567")).toBe(
      true,
    );
  });

  it("is false for a trunk-variant (fuzzy) match", () => {
    // last-8 match but not the same full number
    expect(isExactMatch({ id: "1", phone: "37063949836" }, "370063949836")).toBe(
      false,
    );
  });
});

describe("isUniqueViolation", () => {
  it("detects Postgres 23505", () => {
    expect(isUniqueViolation({ code: "23505" })).toBe(true);
  });
  it("is false for other errors / non-objects", () => {
    expect(isUniqueViolation({ code: "23502" })).toBe(false);
    expect(isUniqueViolation(null)).toBe(false);
    expect(isUniqueViolation("boom")).toBe(false);
  });
});

describe("dedupeByPhone", () => {
  it("keeps the first occurrence and counts in-file duplicates", () => {
    const { unique, duplicates } = dedupeByPhone([
      { phone: "+1 555-1111", name: "A" },
      { phone: "15551111", name: "B" }, // same digits as #1
      { phone: "+1 555-2222", name: "C" },
    ]);
    expect(unique.map((r) => r.name)).toEqual(["A", "C"]);
    expect(duplicates).toBe(1);
  });

  it("drops rows with no digits", () => {
    const { unique, duplicates } = dedupeByPhone([
      { phone: "   " },
      { phone: "+1 555-3333" },
    ]);
    expect(unique).toHaveLength(1);
    expect(duplicates).toBe(1);
  });
});

describe("findExistingContact", () => {
  // Minimal SupabaseClient stub: resolves the .from().select().eq().like()
  // chain to a fixed candidate set.
  function stubDb(rows: Array<{ id: string; phone: string }>): SupabaseClient {
    const builder = {
      select: () => builder,
      eq: () => builder,
      like: () => Promise.resolve({ data: rows, error: null }),
    };
    return { from: () => builder } as unknown as SupabaseClient;
  }

  it("returns a trunk-variant match via phonesMatch", async () => {
    const db = stubDb([{ id: "c1", phone: "37063949836" }]);
    const hit = await findExistingContact(db, "acct", "+370 063 949 836");
    expect(hit?.id).toBe("c1");
  });

  it("returns null when no candidate matches", async () => {
    const db = stubDb([{ id: "c1", phone: "15559999999" }]);
    const hit = await findExistingContact(db, "acct", "+1 555-123-4567");
    expect(hit).toBeNull();
  });

  it("returns null for an empty phone without querying", async () => {
    const db = stubDb([{ id: "c1", phone: "15551234567" }]);
    expect(await findExistingContact(db, "acct", "   ")).toBeNull();
  });

  // Regression for the bug that dropped inbound WhatsApp messages
  // entirely: this stub honours the queried column and the LIKE suffix
  // semantics for real, instead of always handing back every row like
  // `stubDb` above. A contact saved through the manual form or CSV
  // import keeps its formatted `phone` ("+51 987 654 321") — only
  // `phone_normalized` is digits-only. `stubDb`'s always-return-rows
  // behavior would have made this test pass even against the buggy
  // `.like("phone", ...)` query, which is exactly why the bug shipped
  // unnoticed.
  function stubDbWithLikeSemantics(
    rows: Array<{ id: string; phone: string; phone_normalized: string }>,
  ): { db: SupabaseClient; queriedColumn: () => string | undefined } {
    let queriedColumn: string | undefined;
    const builder = {
      select: () => builder,
      eq: () => builder,
      like: (column: string, pattern: string) => {
        queriedColumn = column;
        const suffix = pattern.replace(/^%/, "");
        const data = rows.filter((r) =>
          String(r[column as keyof typeof r]).endsWith(suffix),
        );
        return Promise.resolve({ data, error: null });
      },
    };
    return {
      db: { from: () => builder } as unknown as SupabaseClient,
      queriedColumn: () => queriedColumn,
    };
  }

  it("matches a contact saved with a formatted phone against an unformatted inbound number", async () => {
    const { db } = stubDbWithLikeSemantics([
      { id: "c1", phone: "+51 987 654 321", phone_normalized: "51987654321" },
    ]);
    const hit = await findExistingContact(db, "acct", "51987654321");
    expect(hit?.id).toBe("c1");
  });

  it("filters on phone_normalized, not the raw formatted phone column", async () => {
    const { db, queriedColumn } = stubDbWithLikeSemantics([
      { id: "c1", phone: "+51 987 654 321", phone_normalized: "51987654321" },
    ]);
    await findExistingContact(db, "acct", "51987654321");
    expect(queriedColumn()).toBe("phone_normalized");
  });
});
