import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const dir = join(process.cwd(), "supabase", "migrations");
const OURS = "9004_aglabs_assistant_keep_on_redeem.sql";
const HEADER = /create\s+or\s+replace\s+function\s+(?:public\.)?redeem_invitation\s*\(/i;

function functionBody(sql: string): string {
  const start = sql.search(HEADER);
  const end = sql.indexOf("$$;", start);
  return sql.slice(start, end);
}

/** Our copy without the AG LABS lines, whitespace-normalised. */
function withoutAglabs(body: string): string {
  const lines = body.split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].includes("-- AG LABS")) {
      // comment line(s), then the aglabs_assistant check up to its closing paren
      while (i < lines.length && !lines[i].includes("FROM aglabs_assistant")) i++;
      while (i < lines.length && !lines[i].trimEnd().endsWith("'#2F6FED')")) i++;
      continue;
    }
    if (lines[i].trim().startsWith("--") && lines[i].includes("a row with only default values")) continue;
    out.push(lines[i]);
  }
  return out.join("\n").replace(/\s+/g, " ").trim();
}

describe("9004 redeem_invitation", () => {
  const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  const upstream = files.filter((f) => !/^9\d{3}_aglabs_/.test(f)).filter((f) => HEADER.test(readFileSync(join(dir, f), "utf8")));
  const latestUpstream = functionBody(readFileSync(join(dir, upstream.at(-1)!), "utf8"));
  const ours = functionBody(readFileSync(join(dir, OURS), "utf8"));

  it("is upstream's latest definition plus the AG LABS check", () => {
    expect(withoutAglabs(ours)).toBe(latestUpstream.replace(/\s+/g, " ").trim());
  });

  it("counts a filled-in assistant as data and ignores a default one", () => {
    expect(ours).toMatch(/FROM aglabs_assistant WHERE account_id = v_old_account_id/);
    expect(ours).toMatch(/business_summary/);
    expect(ours).toMatch(/cardinality\(goals\) > 0/);
  });

  it("is the only AG LABS migration that redefines it", () => {
    const aglabs = files.filter((f) => /^9\d{3}_aglabs_/.test(f) && HEADER.test(readFileSync(join(dir, f), "utf8")));
    expect(aglabs).toEqual([OURS]);
  });
});
