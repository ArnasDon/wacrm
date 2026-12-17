import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

import { generateApiKey } from "@/lib/api-keys/keys";
import { requireApiKey } from "@/lib/auth/api-context";
import { admin, createChat, createCompany, dropCompany, must, type Company } from "@/test/db/harness";

import { DELETE } from "./route";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => session.client }));

let a: Company;
let b: Company;
beforeAll(async () => {
  b = await createCompany("b");
});
beforeEach(async () => {
  a = await createCompany("a");
  return async () => {
    // Quien sale estrena empresa propia, que impide borrar su usuario.
    await admin.from("accounts").delete().in("owner_user_id", Object.values(a.members).map((member) => member.userId));
    await dropCompany(a);
  };
});
afterAll(() => dropCompany(b));

const remove = (client: SupabaseClient, userId: string) => {
  session.client = client;
  return DELETE(new Request("http://localhost", { method: "DELETE" }), {
    params: Promise.resolve({ userId }),
  });
};

/** Clave viva creada por una persona, y cómo responde la API con ella. */
async function createKey(company: Company, createdBy: string) {
  const { plaintext, prefix, hash } = generateApiKey();
  const row = await must(
    admin.from("api_keys").insert({
      account_id: company.accountId, created_by: createdBy, name: "Integración",
      key_prefix: prefix, key_hash: hash, scopes: ["contacts:read"],
    }).select("id").single(),
  );
  const status = () =>
    requireApiKey(new Request("http://localhost", { headers: { authorization: `Bearer ${plaintext}` } })).then(
      () => 200,
      (error: { status?: number }) => error.status,
    );
  return { id: row.id as string, status };
}

async function assign(company: Company, userId: string) {
  const { conversationId } = await createChat(company);
  await must(admin.from("conversations").update({ assigned_agent_id: userId }).eq("id", conversationId).select("id"));
  return async () =>
    (await must(admin.from("conversations").select("assigned_agent_id").eq("id", conversationId).single())).assigned_agent_id;
}

describe("baja de un miembro", () => {
  test("sus claves API dejan de valer y las de los demás siguen (AUTHZ-008)", async () => {
    const leaving = await createKey(a, a.members.admin.userId);
    const staying = await createKey(a, a.ownerId);
    expect([await leaving.status(), await staying.status()]).toEqual([200, 200]);

    expect((await remove(a.members.owner.client, a.members.admin.userId)).status).toBe(200);

    expect([await leaving.status(), await staying.status()]).toEqual([401, 200]);
    // Se conserva la fila: quién la creó y cuándo dejó de valer.
    const row = await must(admin.from("api_keys").select("created_by, revoked_at").eq("id", leaving.id).single());
    expect(row).toEqual({ created_by: a.members.admin.userId, revoked_at: expect.any(String) });
  });

  test("una clave revocada antes conserva su fecha", async () => {
    const key = await createKey(a, a.members.admin.userId);
    const revokedAt = "2026-01-01T00:00:00+00:00";
    await must(admin.from("api_keys").update({ revoked_at: revokedAt }).eq("id", key.id).select("id"));
    await remove(a.members.owner.client, a.members.admin.userId);
    const row = await must(admin.from("api_keys").select("revoked_at").eq("id", key.id).single());
    expect(row.revoked_at).toBe(revokedAt);
  });

  test("sus chats quedan sin asignar y los de los demás no cambian", async () => {
    const leaving = await assign(a, a.members.agent.userId);
    const staying = await assign(a, a.members.admin.userId);

    expect((await remove(a.members.owner.client, a.members.agent.userId)).status).toBe(200);

    expect(await leaving()).toBeNull();
    expect(await staying()).toBe(a.members.admin.userId);
  });

  test("pasa a ser propietario de una empresa vacía y su sesión ya no ve la anterior (TEST-006)", async () => {
    await createChat(a);
    const { client, userId } = a.members.agent;
    expect(await must(client.from("contacts").select("id"))).toHaveLength(1);

    const response = await remove(a.members.owner.client, userId);
    const { newPersonalAccountId } = await response.json();

    const profile = await must(client.from("profiles").select("account_id, account_role").eq("user_id", userId).single());
    expect(profile).toEqual({ account_id: newPersonalAccountId, account_role: "owner" });
    expect(newPersonalAccountId).not.toBe(a.accountId);
    expect(await must(client.from("contacts").select("id"))).toEqual([]);
    expect(await must(client.from("conversations").select("id"))).toEqual([]);
  });

  test.each([
    ["un agente", () => a.members.agent.client, () => a.members.viewer.userId],
    ["el propietario de otra empresa", () => b.members.owner.client, () => a.members.agent.userId],
  ])("%s no puede dar de baja a nadie, y nada cambia", async (_who, client, target) => {
    const key = await createKey(a, target());
    const assignee = await assign(a, target());

    expect((await remove(client(), target())).status).toBe(403);

    expect(await key.status()).toBe(200);
    expect(await assignee()).toBe(target());
    const profile = await must(admin.from("profiles").select("account_id").eq("user_id", target()).single());
    expect(profile.account_id).toBe(a.accountId);
  });
});
