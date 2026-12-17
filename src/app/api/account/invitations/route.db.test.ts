import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";

import { admin, createCompany, dropCompany, must, type Company, type Role } from "@/test/db/harness";

import { POST } from "./route";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => session.client }));

let a: Company;
beforeAll(async () => {
  a = await createCompany("invite");
});
afterAll(() => dropCompany(a));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const invite = async (role: Role, headers: Record<string, string> = { host: "crm.example.test" }) => {
  session.client = a.members[role].client;
  const response = await POST(
    new Request("https://crm.example.test/api/account/invitations", {
      method: "POST", headers, body: JSON.stringify({ role: "agent" }),
    }),
  );
  return { status: response.status, body: await response.json() };
};
const pending = async () =>
  (await must(admin.from("account_invitations").select("id").eq("account_id", a.accountId))).length;

test("el enlace apunta a esta instalación (LIC-002)", async () => {
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");
  const { status, body } = await invite("owner");
  expect(status).toBe(201);
  expect(new URL(body.url).origin).toBe("https://crm.example.test");
});

test("con un host no admitido, el enlace sigue apuntando a esta instalación (LIC-002)", async () => {
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");
  vi.stubEnv("ALLOWED_INVITE_HOSTS", "crm.example.test");
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const { status, body } = await invite("owner", { host: "otro.example.test" });
  expect(status).toBe(201);
  expect(new URL(body.url).origin).toBe("https://crm.example.test");
});

test("un agente no invita (TEST-003)", async () => {
  const before = await pending();
  expect((await invite("agent")).status).toBe(403);
  expect(await pending()).toBe(before);
});
