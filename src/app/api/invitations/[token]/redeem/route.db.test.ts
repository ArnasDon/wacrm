import { randomUUID } from "node:crypto";

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { hashInviteToken } from "@/lib/auth/invitations";
import { admin, anonClient, createCompany, dropCompany, must, type Company } from "@/test/db/harness";

import { POST } from "./route";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => session.client }));

let host: Company;
let guest: Company;
beforeEach(async () => {
  host = await createCompany("host");
  guest = await createCompany("guest");
  // Sin datos propios: solo importa quién hay dentro.
  await must(admin.from("whatsapp_config").delete().eq("account_id", guest.accountId).select("id"));
});
afterEach(async () => {
  await dropCompany(host);
  await dropCompany(guest);
});

async function redeem() {
  const token = randomUUID();
  const invitation = await must(
    admin.from("account_invitations").insert({
      account_id: host.accountId, token_hash: hashInviteToken(token), role: "agent",
      created_by_user_id: host.ownerId, expires_at: new Date(Date.now() + 3_600_000).toISOString(),
    }).select("id").single(),
  );
  session.client = guest.members.owner.client;
  const response = await POST(new Request("http://localhost", { method: "POST" }), {
    params: Promise.resolve({ token }),
  });
  const { accepted_at } = await must(
    admin.from("account_invitations").select("accepted_at").eq("id", invitation.id).single(),
  );
  return { status: response.status, body: await response.json(), used: accepted_at !== null };
}

const members = async (accountId: string) =>
  (await must(admin.from("profiles").select("user_id").eq("account_id", accountId))).map((row) => row.user_id).sort();

describe("canje de una invitación (AUTHZ-002)", () => {
  test("con compañeros en la empresa actual se rechaza y no se borra nada", async () => {
    const before = await members(guest.accountId);
    const { status, body, used } = await redeem();

    expect([status, used]).toEqual([409, false]);
    expect(body.error).toMatch(/other members/);
    expect(before).toHaveLength(5);
    expect(await members(guest.accountId)).toEqual(before);
    expect(await members(host.accountId)).toHaveLength(5);
  });

  test("quien está solo y sin datos se une, y su empresa vacía desaparece", async () => {
    for (const member of Object.values(guest.members)) {
      if (member.userId !== guest.ownerId) await admin.auth.admin.deleteUser(member.userId);
    }

    const { status, body, used } = await redeem();

    expect([status, used]).toEqual([200, true]);
    expect(body.accountId).toBe(host.accountId);
    expect(await members(host.accountId)).toContain(guest.ownerId);
    expect(await must(admin.from("accounts").select("id").eq("id", guest.accountId))).toEqual([]);
    const own = await must(
      guest.members.owner.client.from("profiles").select("account_role").eq("user_id", guest.ownerId).single(),
    );
    expect(own.account_role).toBe("agent");
  });
});

describe("el perfil lo crea el alta (AUTHZ-001)", () => {
  test("una sesión sin perfil no se inserta uno", async () => {
    const { client, userId, email } = guest.members.viewer;
    await must(admin.from("profiles").delete().eq("user_id", userId).select("id"));

    for (const account_role of ["owner", "viewer"]) {
      const { error } = await client.from("profiles").insert({
        user_id: userId, full_name: "x", email, account_id: host.accountId, account_role,
      });
      expect(error?.code).toBe("42501");
    }
    expect(await must(admin.from("profiles").select("id").eq("user_id", userId))).toEqual([]);
  });

  test("un alta nueva recibe su perfil de propietario y puede editar su nombre", async () => {
    const email = `t-alta-${randomUUID()}@local.test`;
    const password = "synthetic-Pass-1!";
    const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (error) throw error;
    const client = anonClient();
    await client.auth.signInWithPassword({ email, password });

    const profile = await must(client.from("profiles").select("account_id, account_role").eq("user_id", data.user.id).single());
    expect(profile.account_role).toBe("owner");
    const renamed = await must(
      client.from("profiles").update({ full_name: "Nombre nuevo" }).eq("user_id", data.user.id).select("full_name").single(),
    );
    expect(renamed.full_name).toBe("Nombre nuevo");

    await admin.from("accounts").delete().eq("id", profile.account_id);
    await admin.auth.admin.deleteUser(data.user.id);
  });
});
