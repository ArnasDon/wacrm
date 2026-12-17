import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";

import { admin, createCompany, dropCompany, must, type Company, type Role } from "@/test/db/harness";

import { GET, PATCH } from "./route";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => session.client }));

let a: Company;
beforeAll(async () => {
  a = await createCompany("perm");
});
afterAll(() => dropCompany(a));
beforeEach(async () => {
  await admin.from("workspace_role_permissions").delete().eq("account_id", a.accountId);
});

const set = async (as: Role, role: Role, permission: string, allowed: boolean | null) => {
  session.client = a.members[as].client;
  return (
    await PATCH(
      new Request("http://localhost/api/account/permissions", {
        method: "PATCH", body: JSON.stringify({ role, permission, allowed }),
      }),
    )
  ).status;
};
const has = (role: Role, permission: string) =>
  must(a.members[role].client.rpc("has_account_permission", { target_account_id: a.accountId, target_permission: permission }));

const OWNER_ONLY = ["members.manage", "contacts.export"];

test.each(OWNER_ONLY)("un admin no concede %s a ningún rol (AUTHZ-007)", async (permission) => {
  for (const role of ["admin", "supervisor"] as const) {
    expect(await set("admin", role, permission, true)).toBe(403);
    expect(await has(role, permission)).toBe(false);
  }
});

test.each(OWNER_ONLY)("el propietario sí delega %s, y un admin no lo cambia (AUTHZ-007)", async (permission) => {
  expect(await set("owner", "supervisor", permission, true)).toBe(204);
  expect(await has("supervisor", permission)).toBe(true);
  expect(await set("admin", "supervisor", permission, null)).toBe(403);
  expect(await has("supervisor", permission)).toBe(true);
});

test("un admin sigue configurando los demás permisos", async () => {
  expect(await set("admin", "agent", "contacts.write", false)).toBe(204);
  expect(await has("agent", "contacts.write")).toBe(false);
});

test("la pantalla ofrece a cada uno solo lo que puede cambiar", async () => {
  const offered = async (as: Role) => {
    session.client = a.members[as].client;
    const { settings } = await (await GET(new Request("http://localhost/api/account/permissions?settings=1"))).json();
    return (settings as Array<{ permission: string; role: string; configurable: boolean }>)
      .filter((entry) => entry.role === "admin" && entry.configurable).map((entry) => entry.permission);
  };
  const byAdmin = await offered("admin");
  expect(byAdmin).toContain("contacts.write");
  for (const permission of OWNER_ONLY) expect(byAdmin).not.toContain(permission);
  expect(await offered("owner")).toEqual(expect.arrayContaining(OWNER_ONLY));
});
