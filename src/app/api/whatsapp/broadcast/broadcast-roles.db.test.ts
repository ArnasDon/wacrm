// Quién lanza una campaña: predicado, API y base responden lo mismo a cada rol.
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";

import { admin, createCompany, dropCompany, must, provider, ROLES, type Company } from "@/test/db/harness";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => session.client }));

import * as roles from "@/lib/auth/roles";
import { POST } from "./route";

let company: Company;
let contactId: string;
beforeAll(async () => {
  company = await createCompany("roles");
  const contact = await must(
    admin
      .from("contacts")
      .insert({ account_id: company.accountId, user_id: company.ownerId, phone: "51961000001", name: "Cliente" })
      .select("id")
      .single(),
  );
  contactId = contact.id;
});
afterAll(() => dropCompany(company));
beforeEach(() => provider.reset());

const allowed = (role: string) => role === "owner" || role === "admin";

const campaign = (userId: string) => ({
  account_id: company.accountId,
  user_id: userId,
  name: "Campaña",
  template_name: "promo",
  template_language: "es",
  status: "sending",
});

test.each(ROLES)("lanzar una campaña como %s", async (role) => {
  const { client, userId } = company.members[role];

  expect(roles.canLaunchBroadcasts(role)).toBe(allowed(role));

  session.client = client;
  const response = await POST(
    new Request("http://localhost/api/whatsapp/broadcast", {
      method: "POST",
      body: JSON.stringify({ recipients: [{ phone: "51961000001" }], template_name: "promo", template_language: "es" }),
    }),
  );
  expect(response.status).toBe(allowed(role) ? 200 : 403);
  expect(provider.calls).toHaveLength(allowed(role) ? 1 : 0);

  const created = await client.from("broadcasts").insert(campaign(userId)).select("id");
  expect(created.error?.code).toBe(allowed(role) ? undefined : "42501");
});

test.each(ROLES)("cambiar una campaña ajena como %s", async (role) => {
  const { client } = company.members[role];
  const broadcast = await must(admin.from("broadcasts").insert(campaign(company.ownerId)).select("id").single());

  const recipient = await client
    .from("broadcast_recipients")
    .insert({ broadcast_id: broadcast.id, contact_id: contactId, status: "pending" })
    .select("id");
  expect(recipient.error?.code).toBe(allowed(role) ? undefined : "42501");

  const touched = allowed(role) ? [{ id: broadcast.id }] : [];
  expect(await must(client.from("broadcasts").select("id").eq("id", broadcast.id))).toEqual([{ id: broadcast.id }]);
  expect(await must(client.from("broadcasts").update({ status: "draft" }).eq("id", broadcast.id).select("id"))).toEqual(touched);
  expect(await must(client.from("broadcasts").delete().eq("id", broadcast.id).select("id"))).toEqual(touched);
});
