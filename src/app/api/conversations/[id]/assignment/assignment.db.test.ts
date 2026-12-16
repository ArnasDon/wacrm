import { afterAll, beforeAll, expect, test, vi } from "vitest";

import {
  admin, createChat, createCompany, dropCompany, must, type Company, type Role,
} from "@/test/db/harness";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => session.client }));
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: vi.fn(),
}));

import { PATCH } from "./route";

let a: Company;
let b: Company;
beforeAll(async () => {
  a = await createCompany("a");
  b = await createCompany("b");
});
afterAll(async () => {
  await dropCompany(a);
  await dropCompany(b);
});

async function assign(conversationId: string, assignedAgentId: string | null) {
  session.client = a.members.agent.client;
  const response = await PATCH(
    new Request("http://localhost/api", { method: "PATCH", body: JSON.stringify({ assignedAgentId }) }),
    { params: Promise.resolve({ id: conversationId }) },
  );
  return response.status;
}
const assignee = async (id: string) =>
  (await must(admin.from("conversations").select("assigned_agent_id").eq("id", id).single()))
    .assigned_agent_id;

test.each<Role>(["owner", "admin", "supervisor", "agent"])("un chat se asigna a %s", async (role) => {
  const { conversationId } = await createChat(a);
  expect(await assign(conversationId, a.members[role].userId)).toBe(204);
  expect(await assignee(conversationId)).toBe(a.members[role].userId);
  expect(await assign(conversationId, null)).toBe(204);
});

test("un chat no se asigna a un visor ni a otra empresa", async () => {
  const { conversationId } = await createChat(a);
  expect(await assign(conversationId, a.members.viewer.userId)).toBe(422);
  expect(await assign(conversationId, b.ownerId)).toBe(404);
  expect(await assignee(conversationId)).toBeNull();
});

test("tampoco a un rol al que la empresa quitó el permiso de responder", async () => {
  const { conversationId } = await createChat(a);
  await must(
    admin.from("workspace_role_permissions").insert({
      account_id: a.accountId, role: "supervisor", permission: "conversations.write", allowed: false,
    }).select(),
  );
  expect(await assign(conversationId, a.members.supervisor.userId)).toBe(422);
  await admin.from("workspace_role_permissions").delete().eq("account_id", a.accountId);
});
