import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const dir = join(process.cwd(), "supabase", "migrations");
const HEADER = /create\s+or\s+replace\s+function\s+(?:public\.)?redeem_invitation\s*\(/i;
const isAglabs = (f: string) => /^9\d{3}_aglabs_/.test(f);

function functionBody(sql: string): string {
  const start = sql.search(HEADER);
  const end = sql.indexOf("$$;", start);
  return sql.slice(start, end);
}

/** Our copy without the AG LABS lines, whitespace-normalised. The block
 *  runs from the "-- AG LABS" comment to the line marked "/AG LABS"
 *  (9004, the first copy, ended on the old default color instead). */
function withoutAglabs(body: string): string {
  const lines = body.split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].includes("-- AG LABS")) {
      while (i < lines.length && !lines[i].includes("/AG LABS") && !lines[i].trimEnd().endsWith("'#2F6FED')")) i++;
      continue;
    }
    out.push(lines[i]);
  }
  return out.join("\n").replace(/\s+/g, " ").trim();
}

describe("redeem_invitation keeps a filled-in assistant", () => {
  const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  const redefining = files.filter((f) => HEADER.test(readFileSync(join(dir, f), "utf8")));
  const upstream = redefining.filter((f) => !isAglabs(f));
  const ours = redefining.filter(isAglabs);
  const latestUpstream = functionBody(readFileSync(join(dir, upstream.at(-1)!), "utf8"));
  const latestOurs = functionBody(readFileSync(join(dir, ours.at(-1)!), "utf8"));

  it("our latest copy is upstream's latest definition plus the AG LABS check", () => {
    expect(withoutAglabs(latestOurs)).toBe(latestUpstream.replace(/\s+/g, " ").trim());
  });

  it("our copy comes after upstream's latest one", () => {
    expect(ours.at(-1)! > upstream.at(-1)!).toBe(true);
  });

  it("counts a filled-in assistant as data and both defaults as disposable", () => {
    expect(latestOurs).toMatch(/FROM aglabs_assistant WHERE account_id = v_old_account_id/);
    expect(latestOurs).toMatch(/business_summary/);
    expect(latestOurs).toMatch(/cardinality\(goals\) > 0/);
    expect(latestOurs).toMatch(/\('bubble', '#6366F1'\)/);
    expect(latestOurs).toMatch(/\('squircle', '#2F6FED'\)/);
  });
});
