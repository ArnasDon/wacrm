// Guardar una automatización mientras hay contactos esperando en ella.
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

import { runAutomationsForTrigger } from "@/lib/automations/engine";
import { resumeDueAutomations } from "@/lib/automations/resume";
import {
  admin, createChat, createCompany, dropCompany, must, provider, type Company,
} from "@/test/db/harness";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => session.client }));

import { GET as cron } from "../cron/route";
import { GET, PATCH } from "./route";

let company: Company;
beforeAll(async () => {
  company = await createCompany("steps");
  session.client = company.members.admin.client;
});
afterAll(() => dropCompany(company));
beforeEach(() => provider.reset());
afterEach(async () => {
  await admin.from("automations").delete().eq("account_id", company.accountId);
});

const at = (id: string) => ({ params: Promise.resolve({ id }) });
const patch = (id: string, body: unknown) =>
  PATCH(new Request("http://localhost/api", { method: "PATCH", body: JSON.stringify(body) }), at(id));

async function waiting() {
  const { id } = await must(
    admin.from("automations").insert({
      account_id: company.accountId, user_id: company.members.agent.userId, name: "Prueba", is_active: true,
      trigger_type: "new_message_received", trigger_config: {},
    }).select("id").single(),
  );
  const condition = crypto.randomUUID();
  await must(
    admin.from("automation_steps").insert([
      {
        id: condition, automation_id: id, position: 0, parent_step_id: null, branch: null, step_type: "condition",
        step_config: { subject: "message_content", operand: "-", value: "" },
      },
      { id: crypto.randomUUID(), automation_id: id, position: 0, parent_step_id: condition, branch: "yes",
        step_type: "wait", step_config: { amount: 1, unit: "days" } },
      { id: crypto.randomUUID(), automation_id: id, position: 1, parent_step_id: condition, branch: "yes",
        step_type: "send_message", step_config: { text: "A" } },
      { id: crypto.randomUUID(), automation_id: id, position: 1, parent_step_id: null, branch: null,
        step_type: "send_message", step_config: { text: "B" } },
    ]).select("id"),
  );
  const chat = await createChat(company);
  await runAutomationsForTrigger({
    accountId: company.accountId, triggerType: "new_message_received", contactId: chat.contactId, context: {},
  });
  await must(
    admin.from("automation_pending_executions").update({ run_at: new Date(Date.now() - 3_600_000).toISOString() })
      .eq("automation_id", id).select("id"),
  );
  const { steps } = await (await GET(new Request("http://localhost/api"), at(id))).json();
  return { id: id as string, steps, chat };
}
const texts = (phone: string) => provider.sentTo(phone).map((body) => body.text?.body);

test("quien esperaba sigue desde su paso, con la versión guardada", async () => {
  const { id, steps, chat } = await waiting();
  const added = { step_type: "send_message", step_config: { text: "ANTES" }, branches: { yes: [], no: [] } };
  steps[0].branches.yes = [added, steps[0].branches.yes[0], { ...steps[0].branches.yes[1], step_config: { text: "A2" } }];
  expect((await patch(id, { steps })).status).toBe(200);

  expect(await resumeDueAutomations()).toMatchObject({ processed: 1, failed: 0 });
  expect(texts(chat.phone)).toEqual(["A2", "B"]);
});

test("si se quitó el paso donde esperaba, se cierra sin enviar lo que no toca", async () => {
  const { id, steps, chat } = await waiting();
  expect((await patch(id, { steps: [steps[1]] })).status).toBe(200);
  await resumeDueAutomations();
  expect(texts(chat.phone)).toEqual([]);
  const log = await must(admin.from("automation_logs").select("status, error_message").eq("automation_id", id).single());
  expect(log).toEqual({ status: "partial", error_message: "the step this run was waiting on was removed" });
});

test("la ruta que reserva la espera por su estado también retiene la rama", async () => {
  const { chat } = await waiting();
  const response = await cron(
    new Request("http://localhost/api", { headers: { "x-cron-secret": process.env.AUTOMATION_CRON_SECRET! } }),
  );
  expect(response.status).toBe(200);
  expect(texts(chat.phone)).toEqual(["A", "B"]);
});

test("un id de paso de otra automatización se trata como un paso nuevo", async () => {
  const [mine, other] = [await waiting(), await waiting()];
  expect((await patch(mine.id, { steps: [other.steps[1]] })).status).toBe(200);
  const rows = await must(
    admin.from("automation_steps").select("id, automation_id").in("automation_id", [mine.id, other.id]),
  );
  expect(rows.filter((row) => row.automation_id === mine.id)).toHaveLength(1);
  expect(rows.filter((row) => row.automation_id === other.id)).toHaveLength(4);
});

test("guardar los pasos deja anotado quién responde por ellos", async () => {
  const { id, steps } = await waiting();
  const author = () =>
    must(admin.from("automations").select("user_id, updated_by").eq("id", id).single());
  await patch(id, { is_active: false });
  expect((await author()).updated_by).toBeNull();
  await patch(id, { steps });
  expect(await author()).toEqual({
    user_id: company.members.agent.userId, updated_by: company.members.admin.userId,
  });
});
