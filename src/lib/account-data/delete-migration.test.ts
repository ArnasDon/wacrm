import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const migrationsDir = join(process.cwd(), "supabase", "migrations");

const migrations = readdirSync(migrationsDir)
  .filter((name) => name.endsWith(".sql"))
  .sort()
  .map((name) => ({ name, sql: readFileSync(join(migrationsDir, name), "utf8") }));

const DEFINITION = /create\s+or\s+replace\s+function\s+public\.delete_account\s*\(/i;

function latestDefinition(): string {
  const latest = migrations.filter(({ sql }) => DEFINITION.test(sql)).at(-1);
  if (!latest) throw new Error("delete_account is not defined in any migration");
  return latest.sql;
}

function functionBody(sql: string): string {
  const start = sql.search(DEFINITION);
  const bodyStart = sql.indexOf("$$", start);
  return sql.slice(bodyStart + 2, sql.indexOf("$$", bodyStart + 2));
}

function tablesWithCascadingUserId(): Set<string> {
  const tables = new Set<string>();
  const createTable = /create\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?(\w+)\s*\(([\s\S]*?)\n\);/gi;
  for (const { sql } of migrations) {
    for (const match of sql.matchAll(createTable)) {
      if (/\buser_id\s+uuid[^,\n]*references\s+auth\.users\s*\(\s*id\s*\)\s+on\s+delete\s+cascade/i.test(match[2])) {
        tables.add(match[1].toLowerCase());
      }
    }
  }
  return tables;
}

const OWNER_SCOPED_TABLES = new Set(["profiles", "notifications", "member_presence"]);

describe("delete_account migration", () => {
  const sql = latestDefinition();
  const body = functionBody(sql);

  it("runs as definer with an empty search_path", () => {
    expect(sql).toMatch(/security\s+definer\s+set\s+search_path\s*=\s*''/i);
  });

  it("is callable by the service role only", () => {
    expect(sql).toMatch(
      /revoke\s+all\s+on\s+function\s+public\.delete_account\(uuid,\s*uuid\)\s+from\s+public,\s*anon,\s*authenticated/i,
    );
    const grants = [...sql.matchAll(/grant\s+execute\s+on\s+function\s+public\.delete_account\([^)]*\)\s+to\s+([\w,\s]+);/gi)];
    expect(grants.map((grant) => grant[1].trim())).toEqual(["service_role"]);
  });

  it("refuses unless the caller owns the account it deletes", () => {
    const ownerCheck = body.search(/v_owner_user_id\s*<>\s*p_owner_user_id/i);
    const profileCheck = body.search(/account_role\s*=\s*'owner'/i);
    const deletion = body.search(/delete\s+from\s+public\.accounts\s+where\s+id\s*=\s*p_account_id\s*;/i);
    expect(ownerCheck).toBeGreaterThan(-1);
    expect(profileCheck).toBeGreaterThan(ownerCheck);
    expect(deletion).toBeGreaterThan(profileCheck);
  });

  it("deletes exactly one account by id and nothing else directly", () => {
    const deletes = [...body.matchAll(/delete\s+from\s+([\w.]+)\s+where\s+([^;]+);/gi)];
    expect(deletes.map((match) => [match[1], match[2].trim()])).toEqual([
      ["public.accounts", "id = p_account_id"],
    ]);
  });

  it("detaches other members before the account is deleted", () => {
    const detach = body.search(/detach_member_to_personal_account\(v_member_user_id,\s*p_account_id\)/i);
    const deletion = body.search(/delete\s+from\s+public\.accounts/i);
    expect(detach).toBeGreaterThan(-1);
    expect(detach).toBeLessThan(deletion);
  });

  it("hands every other-account row authored by the owner to that account's owner", () => {
    const listed = new Set(
      [...body.matchAll(/'(\w+)'/g)].map((match) => match[1]).filter((name) => name !== "owner"),
    );
    const expected = [...tablesWithCascadingUserId()].filter((table) => !OWNER_SCOPED_TABLES.has(table));
    expect(expected.length).toBeGreaterThan(10);
    for (const table of expected) expect(listed).toContain(table);
    expect(body).toMatch(/t\.account_id\s*<>\s*\$2/);
    const reassign = body.search(/execute\s+format/i);
    expect(reassign).toBeLessThan(body.search(/delete\s+from\s+public\.accounts/i));
  });
});
