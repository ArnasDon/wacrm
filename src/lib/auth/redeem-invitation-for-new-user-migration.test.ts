import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const sql = readFileSync(
  join(process.cwd(), "supabase", "migrations", "070_redeem_invitation_for_new_user.sql"),
  "utf8",
);
const signature = "public\\.redeem_invitation_for_new_user\\(TEXT, UUID\\)";

describe("redeem_invitation_for_new_user migration", () => {
  it("is a SECURITY DEFINER function with an empty search_path", () => {
    expect(sql).toMatch(/SECURITY DEFINER\s+SET search_path = ''/);
  });

  it("revokes execute from PUBLIC, anon and authenticated", () => {
    expect(sql).toMatch(
      new RegExp(`REVOKE ALL ON FUNCTION ${signature} FROM PUBLIC, anon, authenticated;`),
    );
  });

  it("grants execute to service_role only", () => {
    const grants = sql.match(/GRANT EXECUTE ON FUNCTION[^;]+;/g) ?? [];
    expect(grants).toEqual([
      "GRANT EXECUTE ON FUNCTION public.redeem_invitation_for_new_user(TEXT, UUID) TO service_role;",
    ]);
  });

  it("locks the invitation row and refuses accepted or expired invites", () => {
    expect(sql).toMatch(/WHERE token_hash = p_token_hash\s+FOR UPDATE;/);
    expect(sql).toContain("v_inv.accepted_at IS NOT NULL");
    expect(sql).toContain("v_inv.expires_at <= now()");
  });

  it("only acts on an unconfirmed user who owns a personal account alone", () => {
    expect(sql).toContain("u.email_confirmed_at IS NULL");
    expect(sql).toContain("a.owner_user_id = p_user_id");
    expect(sql).toMatch(/user_id <> p_user_id/);
  });

  it("schema-qualifies every table it touches", () => {
    const body = sql.slice(sql.indexOf("$$"), sql.lastIndexOf("$$"));
    const unqualified = body.match(/\b(?:FROM|UPDATE|JOIN|INTO)\s+(?!public\.|auth\.|v_|OF\b)\w+/g) ?? [];
    expect(unqualified).toEqual([]);
  });

  it("moves the profile, marks the invite accepted and deletes the personal account", () => {
    expect(sql).toMatch(/UPDATE public\.profiles\s+SET account_id = v_inv\.account_id,\s+account_role = v_inv\.role/);
    expect(sql).toMatch(/accepted_by_user_id = p_user_id/);
    expect(sql).toMatch(/DELETE FROM public\.accounts WHERE id = v_old_account_id;\s+RETURN 'redeemed';/);
  });
});
