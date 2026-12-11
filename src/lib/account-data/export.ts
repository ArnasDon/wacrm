import type { SupabaseClient } from "@supabase/supabase-js";

import type { StorageObjectPath } from "@/lib/storage/account-objects";

export const EXPORT_FORMAT_VERSION = 1;
export const EXPORT_PAGE_SIZE = 500;
export const EXPORT_PARENT_BATCH_SIZE = 100;

export const ACCOUNT_EXPORT_FORMATS = ["json", "contacts-csv"] as const;
export type AccountExportFormat = (typeof ACCOUNT_EXPORT_FORMATS)[number];

export type ExportRow = Record<string, unknown>;

export type ExportScope =
  | { kind: "account"; column: "id" | "account_id" }
  | { kind: "child"; parent: string; column: string };

export interface ExportTable {
  name: string;
  source?: string;
  columns: string;
  scope: ExportScope;
}

export interface ExportPageRequest {
  table: string;
  columns: string;
  filter: { column: string; values: readonly string[] };
  afterId: string | null;
  limit: number;
}

export type ExportReader = (request: ExportPageRequest) => Promise<ExportRow[]>;

export class AccountExportError extends Error {
  constructor(readonly table: string) {
    super(`export read failed for ${table}`);
    this.name = "AccountExportError";
  }
}

const OWN_ACCOUNT = { kind: "account", column: "account_id" } as const;

function childOf(parent: string, column: string): ExportScope {
  return { kind: "child", parent, column };
}

export const EXPORT_TABLES: readonly ExportTable[] = [
  {
    name: "accounts",
    columns: "id, name, default_currency, reply_target_minutes, created_at, updated_at",
    scope: { kind: "account", column: "id" },
  },
  {
    name: "members",
    source: "profiles",
    columns: "id, user_id, full_name, email, account_role, avatar_url, created_at",
    scope: OWN_ACCOUNT,
  },
  { name: "contacts", columns: "*", scope: OWN_ACCOUNT },
  { name: "contact_tags", columns: "*", scope: childOf("contacts", "contact_id") },
  { name: "contact_custom_values", columns: "*", scope: childOf("contacts", "contact_id") },
  { name: "contact_notes", columns: "*", scope: OWN_ACCOUNT },
  { name: "tags", columns: "*", scope: OWN_ACCOUNT },
  { name: "custom_fields", columns: "*", scope: OWN_ACCOUNT },
  { name: "conversations", columns: "*", scope: OWN_ACCOUNT },
  { name: "messages", columns: "*", scope: childOf("conversations", "conversation_id") },
  { name: "pipelines", columns: "*", scope: OWN_ACCOUNT },
  { name: "pipeline_stages", columns: "*", scope: childOf("pipelines", "pipeline_id") },
  { name: "deals", columns: "*", scope: OWN_ACCOUNT },
  { name: "automations", columns: "*", scope: OWN_ACCOUNT },
  { name: "automation_steps", columns: "*", scope: childOf("automations", "automation_id") },
  { name: "flows", columns: "*", scope: OWN_ACCOUNT },
  { name: "flow_nodes", columns: "*", scope: childOf("flows", "flow_id") },
  { name: "message_templates", columns: "*", scope: OWN_ACCOUNT },
  { name: "quick_replies", columns: "*", scope: OWN_ACCOUNT },
  { name: "broadcasts", columns: "*", scope: OWN_ACCOUNT },
  { name: "broadcast_recipients", columns: "*", scope: childOf("broadcasts", "broadcast_id") },
  {
    name: "ai_configs",
    columns:
      "id, provider, model, base_url, system_prompt, is_active, auto_reply_enabled, auto_reply_max_per_conversation, handoff_agent_id, created_at, updated_at",
    scope: OWN_ACCOUNT,
  },
  { name: "ai_knowledge_documents", columns: "*", scope: OWN_ACCOUNT },
  {
    name: "webhook_endpoints",
    columns: "id, url, events, is_active, last_delivery_at, failure_count, created_at",
    scope: OWN_ACCOUNT,
  },
];

const CONTACTS_CSV_TABLE: ExportTable = {
  name: "contacts",
  columns: "id, name, phone, email, company, created_at, updated_at",
  scope: OWN_ACCOUNT,
};

export const CONTACTS_CSV_COLUMNS = ["id", "name", "phone", "email", "company", "created_at", "updated_at"] as const;

const SECRET_COLUMN = /secret|token|password|api_key|key_hash|encrypted/i;

const PARENT_TABLES = new Set(
  EXPORT_TABLES.flatMap((table) => (table.scope.kind === "child" ? [table.scope.parent] : [])),
);

export function isAccountExportFormat(value: unknown): value is AccountExportFormat {
  return typeof value === "string" && (ACCOUNT_EXPORT_FORMATS as readonly string[]).includes(value);
}

export function redactSecretColumns(row: ExportRow): ExportRow {
  return Object.fromEntries(Object.entries(row).filter(([column]) => !SECRET_COLUMN.test(column)));
}

function isExportRow(value: unknown): value is ExportRow {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function supabaseExportReader(supabase: SupabaseClient): ExportReader {
  return async ({ table, columns, filter, afterId, limit }) => {
    let query = supabase
      .from(table)
      .select(columns)
      .in(filter.column, [...filter.values])
      .order("id", { ascending: true })
      .limit(limit);
    if (afterId) query = query.gt("id", afterId);
    const { data, error } = await query;
    if (error) throw new AccountExportError(table);
    const rows: unknown[] = data ?? [];
    return rows.filter(isExportRow);
  };
}

function* chunked<T>(items: readonly T[], size: number): Generator<T[]> {
  for (let start = 0; start < items.length; start += size) {
    yield items.slice(start, start + size);
  }
}

async function* readPages(
  reader: ExportReader,
  table: ExportTable,
  column: string,
  values: readonly string[],
): AsyncGenerator<ExportRow[]> {
  for (const batch of chunked(values, EXPORT_PARENT_BATCH_SIZE)) {
    let afterId: string | null = null;
    for (;;) {
      const rows = await reader({
        table: table.source ?? table.name,
        columns: table.columns,
        filter: { column, values: batch },
        afterId,
        limit: EXPORT_PAGE_SIZE,
      });
      if (rows.length > 0) yield rows;
      const lastId = rows.at(-1)?.id;
      if (rows.length < EXPORT_PAGE_SIZE || typeof lastId !== "string") break;
      afterId = lastId;
    }
  }
}

function scopeValues(
  table: ExportTable,
  accountId: string,
  parentIds: ReadonlyMap<string, string[]>,
): { column: string; values: readonly string[] } {
  if (table.scope.kind === "account") return { column: table.scope.column, values: [accountId] };
  return { column: table.scope.column, values: parentIds.get(table.scope.parent) ?? [] };
}

export interface AccountExportInput {
  reader: ExportReader;
  accountId: string;
  mediaObjects: () => AsyncIterable<StorageObjectPath>;
  now: Date;
}

export async function* streamAccountExport({
  reader,
  accountId,
  mediaObjects,
  now,
}: AccountExportInput): AsyncGenerator<string> {
  yield `{"format":"wacrm-account-export","version":${EXPORT_FORMAT_VERSION},"exported_at":${JSON.stringify(now.toISOString())},"account_id":${JSON.stringify(accountId)},"tables":{`;
  const parentIds = new Map<string, string[]>();
  for (const [index, table] of EXPORT_TABLES.entries()) {
    yield `${index === 0 ? "" : ","}${JSON.stringify(table.name)}:[`;
    const { column, values } = scopeValues(table, accountId, parentIds);
    const ids: string[] = [];
    let written = 0;
    for await (const rows of readPages(reader, table, column, values)) {
      for (const row of rows) {
        if (typeof row.id === "string") ids.push(row.id);
      }
      const body = rows.map((row) => JSON.stringify(redactSecretColumns(row))).join(",");
      yield written === 0 ? body : `,${body}`;
      written += rows.length;
    }
    if (PARENT_TABLES.has(table.name)) parentIds.set(table.name, ids);
    yield "]";
  }
  yield `},"media":{"binaries_included":false,"objects":[`;
  let first = true;
  for await (const object of mediaObjects()) {
    yield `${first ? "" : ","}${JSON.stringify(object)}`;
    first = false;
  }
  yield "]}}";
}

const PHONE_LIKE = /^\+[\d\s().-]+$/;
const FORMULA_PREFIX = /^[=+\-@\t\r]/;
const NEEDS_QUOTES = /[",\r\n]/;

export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const text = typeof value === "string" ? value : String(value);
  const safe = FORMULA_PREFIX.test(text) && !PHONE_LIKE.test(text) ? `'${text}` : text;
  return NEEDS_QUOTES.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export async function* streamContactsCsv(
  reader: ExportReader,
  accountId: string,
): AsyncGenerator<string> {
  yield `${CONTACTS_CSV_COLUMNS.join(",")}\r\n`;
  for await (const rows of readPages(reader, CONTACTS_CSV_TABLE, "account_id", [accountId])) {
    yield rows
      .map((row) => `${CONTACTS_CSV_COLUMNS.map((column) => csvCell(row[column])).join(",")}\r\n`)
      .join("");
  }
}

export function toByteStream(
  chunks: AsyncIterator<string>,
  onError: (err: unknown) => void,
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { value, done } = await chunks.next();
        if (done) controller.close();
        else controller.enqueue(encoder.encode(value));
      } catch (err) {
        onError(err);
        controller.error(err);
      }
    },
    async cancel() {
      await chunks.return?.(undefined);
    },
  });
}

export function exportFileName(format: AccountExportFormat, now: Date): string {
  const day = now.toISOString().slice(0, 10);
  return format === "json" ? `wacrm-export-${day}.json` : `wacrm-contacts-${day}.csv`;
}
