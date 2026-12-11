import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import {
  AccountExportError,
  csvCell,
  EXPORT_PAGE_SIZE,
  EXPORT_TABLES,
  exportFileName,
  isAccountExportFormat,
  redactSecretColumns,
  streamAccountExport,
  streamContactsCsv,
  supabaseExportReader,
  toByteStream,
} from "./export";
import { accountMediaPrefixes, listObjectPaths } from "@/lib/storage/account-objects";
import { createFakeSupabase, emptyFakeState, type FakeSupabaseState } from "./fake-supabase.test-helper";

const A = "acc-a";
const B = "acc-b";
const AI_KEY = "enc:sk-live-provider-key";
const EMBED_KEY = "enc:embeddings-key";
const HOOK_SECRET = "enc:webhook-signing-secret";
const META_TOKEN = "enc:meta-access-token";

function pad(n: number): string {
  return String(n).padStart(4, "0");
}

function seededState(): FakeSupabaseState {
  const state = emptyFakeState();
  const contactsA = Array.from({ length: EXPORT_PAGE_SIZE + 3 }, (_, i) => ({
    id: `ca-${pad(i)}`,
    account_id: A,
    name: `Contact ${i}`,
    phone: `+1555${pad(i)}`,
  }));
  state.tables = {
    accounts: [
      { id: A, name: "Alpha", owner_user_id: "user-a" },
      { id: B, name: "Beta", owner_user_id: "user-b" },
    ],
    profiles: [
      { id: "p-a", user_id: "user-a", account_id: A, email: "a@example.com", beta_features: ["x"] },
      { id: "p-b", user_id: "user-b", account_id: B, email: "b@example.com" },
    ],
    contacts: [...contactsA, { id: "cb-1", account_id: B, name: "Other tenant", phone: "+44" }],
    contact_tags: [
      { id: "ct-a", contact_id: "ca-0001", tag_id: "t-a" },
      { id: "ct-b", contact_id: "cb-1", tag_id: "t-b" },
    ],
    conversations: [
      { id: "cv-a", account_id: A, contact_id: "ca-0001" },
      { id: "cv-b", account_id: B, contact_id: "cb-1" },
    ],
    messages: [
      { id: "m-a", conversation_id: "cv-a", content: "hello from alpha" },
      { id: "m-b", conversation_id: "cv-b", content: "hello from beta" },
    ],
    ai_configs: [
      { id: "ai-a", account_id: A, provider: "openai", api_key: AI_KEY, embeddings_api_key: EMBED_KEY },
    ],
    webhook_endpoints: [{ id: "wh-a", account_id: A, url: "https://hooks.example.com", secret: HOOK_SECRET }],
    whatsapp_config: [{ id: "wa-a", account_id: A, access_token: META_TOKEN }],
  };
  state.objects = {
    "chat-media": [`account-${A}/1-photo.jpg`, `account-${A}/inbound/2-doc.pdf`, `account-${B}/3-other.jpg`],
    "flow-media": [`account-${A}/4-flow.png`],
  };
  return state;
}

async function collect(chunks: AsyncIterable<string>): Promise<string> {
  let text = "";
  for await (const chunk of chunks) text += chunk;
  return text;
}

function exportFor(state: FakeSupabaseState, accountId: string) {
  const client = createFakeSupabase(state);
  return streamAccountExport({
    reader: supabaseExportReader(client as unknown as SupabaseClient),
    accountId,
    now: new Date("2026-12-11T10:00:00Z"),
    mediaObjects: async function* () {
      for (const prefix of accountMediaPrefixes(accountId)) {
        yield* listObjectPaths(client.storage, prefix);
      }
    },
  });
}

describe("streamAccountExport", () => {
  it("produces one valid JSON document with every exported table", async () => {
    const doc = JSON.parse(await collect(exportFor(seededState(), A)));
    expect(doc.format).toBe("wacrm-account-export");
    expect(doc.account_id).toBe(A);
    expect(Object.keys(doc.tables)).toEqual(EXPORT_TABLES.map((table) => table.name));
  });

  it("pages through tables larger than one page", async () => {
    const doc = JSON.parse(await collect(exportFor(seededState(), A)));
    expect(doc.tables.contacts).toHaveLength(EXPORT_PAGE_SIZE + 3);
  });

  it("never includes another account's rows, children or media", async () => {
    const text = await collect(exportFor(seededState(), A));
    const doc = JSON.parse(text);
    expect(doc.tables.accounts).toEqual([expect.objectContaining({ id: A })]);
    expect(doc.tables.members.map((m: { user_id: string }) => m.user_id)).toEqual(["user-a"]);
    expect(doc.tables.contacts.every((c: { account_id: string }) => c.account_id === A)).toBe(true);
    expect(doc.tables.contact_tags.map((t: { id: string }) => t.id)).toEqual(["ct-a"]);
    expect(doc.tables.messages.map((m: { id: string }) => m.id)).toEqual(["m-a"]);
    expect(text).not.toContain("Other tenant");
    expect(text).not.toContain("hello from beta");
    expect(text).not.toContain(B);
    expect(doc.media.binaries_included).toBe(false);
    expect(doc.media.objects).toEqual(
      expect.arrayContaining([
        { bucket: "chat-media", path: `account-${A}/1-photo.jpg` },
        { bucket: "chat-media", path: `account-${A}/inbound/2-doc.pdf` },
        { bucket: "flow-media", path: `account-${A}/4-flow.png` },
      ]),
    );
    expect(doc.media.objects).toHaveLength(3);
  });

  it("leaves every secret, key and token out of the export", async () => {
    const text = await collect(exportFor(seededState(), A));
    for (const secret of [AI_KEY, EMBED_KEY, HOOK_SECRET, META_TOKEN]) {
      expect(text).not.toContain(secret);
    }
    const doc = JSON.parse(text);
    expect(doc.tables.ai_configs[0]).not.toHaveProperty("api_key");
    expect(doc.tables.ai_configs[0]).not.toHaveProperty("embeddings_api_key");
    expect(doc.tables.webhook_endpoints[0]).not.toHaveProperty("secret");
    expect(doc.tables).not.toHaveProperty("whatsapp_config");
    expect(doc.tables).not.toHaveProperty("api_keys");
  });

  it("filters every account-scoped query by the caller's account", async () => {
    const state = seededState();
    await collect(exportFor(state, A));
    const accountScoped = EXPORT_TABLES.filter((table) => table.scope.kind === "account");
    for (const table of accountScoped) {
      const source = table.source ?? table.name;
      const queries = state.queries.filter((query) => query.table === source);
      expect(queries.length).toBeGreaterThan(0);
      for (const query of queries) {
        expect(query.filters[0]).toMatch(/^(id|account_id) in 1$/);
      }
    }
  });

  it("fails the stream when a table cannot be read", async () => {
    const state = seededState();
    state.failTable = "deals";
    await expect(collect(exportFor(state, A))).rejects.toBeInstanceOf(AccountExportError);
  });
});

describe("export column lists", () => {
  it("never select a secret column explicitly", () => {
    for (const table of EXPORT_TABLES) {
      expect(table.columns).not.toMatch(/secret|token|password|api_key|key_hash|encrypted/i);
    }
  });

  it("do not export secret-only tables", () => {
    const names = EXPORT_TABLES.map((table) => table.source ?? table.name);
    for (const forbidden of ["whatsapp_config", "api_keys", "account_invitations", "pending_message_statuses"]) {
      expect(names).not.toContain(forbidden);
    }
  });
});

describe("redactSecretColumns", () => {
  it("drops secret-looking columns and keeps the rest", () => {
    expect(
      redactSecretColumns({
        id: "1",
        url: "https://x",
        secret: "s",
        api_key: "k",
        embeddings_api_key: "k2",
        access_token: "t",
        key_hash: "h",
        password: "p",
      }),
    ).toEqual({ id: "1", url: "https://x" });
  });
});

describe("streamContactsCsv", () => {
  it("writes a header and only the caller's contacts", async () => {
    const state = seededState();
    const reader = supabaseExportReader(createFakeSupabase(state) as unknown as SupabaseClient);
    const csv = await collect(streamContactsCsv(reader, A));
    const lines = csv.trimEnd().split("\r\n");
    expect(lines[0]).toBe("id,name,phone,email,company,created_at,updated_at");
    expect(lines).toHaveLength(EXPORT_PAGE_SIZE + 4);
    expect(csv).not.toContain("Other tenant");
  });
});

describe("csvCell", () => {
  it("quotes commas, quotes and newlines", () => {
    expect(csvCell('a,"b"\nc')).toBe('"a,""b""\nc"');
  });

  it("neutralises spreadsheet formulas", () => {
    expect(csvCell("=HYPERLINK(\"x\")")).toBe("\"'=HYPERLINK(\"\"x\"\")\"");
    expect(csvCell("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(csvCell("-2+3")).toBe("'-2+3");
  });

  it("keeps international phone numbers intact", () => {
    expect(csvCell("+1 555 0100")).toBe("+1 555 0100");
  });

  it("writes empty cells for null values", () => {
    expect(csvCell(null)).toBe("");
    expect(csvCell(undefined)).toBe("");
  });
});

describe("toByteStream", () => {
  it("encodes chunks and reports a failing source", async () => {
    const errors: unknown[] = [];
    async function* source() {
      yield "ok";
      throw new AccountExportError("contacts");
    }
    const reader = toByteStream(source(), (err) => errors.push(err)).getReader();
    const first = await reader.read();
    expect(new TextDecoder().decode(first.value)).toBe("ok");
    await expect(reader.read()).rejects.toBeInstanceOf(AccountExportError);
    expect(errors).toHaveLength(1);
  });
});

describe("format helpers", () => {
  it("accepts only the known formats", () => {
    expect(isAccountExportFormat("json")).toBe(true);
    expect(isAccountExportFormat("contacts-csv")).toBe(true);
    expect(isAccountExportFormat("zip")).toBe(false);
    expect(isAccountExportFormat(null)).toBe(false);
  });

  it("names files by date without account details", () => {
    const now = new Date("2026-12-11T23:00:00Z");
    expect(exportFileName("json", now)).toBe("wacrm-export-2026-12-11.json");
    expect(exportFileName("contacts-csv", now)).toBe("wacrm-contacts-2026-12-11.csv");
  });
});
