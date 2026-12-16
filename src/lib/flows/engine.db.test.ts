import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

import {
  admin,
  createChat,
  createCompany,
  dropCompany,
  inboundPayload,
  must,
  provider,
  textMessage,
  type Company,
} from "@/test/db/harness";

const delivered: string[] = [];
vi.mock("@/lib/webhooks/deliver", () => ({
  dispatchWebhookEvent: async (_db: unknown, _account: string, event: string) => {
    delivered.push(event);
  },
}));

const { processWebhook } = await import("@/lib/whatsapp/webhook-processing");

let company: Company;
beforeAll(async () => {
  company = await createCompany("flows");
});
afterAll(() => dropCompany(company));
beforeEach(() => {
  provider.reset();
  delivered.length = 0;
});
afterEach(async () => {
  await admin.from("flows").delete().eq("account_id", company.accountId);
});

const down = () => Response.json({ error: { message: "caído" } }, { status: 503 });

const prompts = {
  send_buttons: {
    text: "Elige",
    buttons: [{ reply_id: "a", title: "A", next_node_key: "fin" }],
  },
  send_list: {
    text: "Elige",
    button_label: "Ver",
    sections: [{ title: "S", rows: [{ reply_id: "a", title: "A", next_node_key: "fin" }] }],
  },
};
type Prompt = keyof typeof prompts;

async function createFlow(type: Prompt) {
  const flow = await must(
    admin
      .from("flows")
      .insert({
        account_id: company.accountId,
        user_id: company.ownerId,
        name: type,
        status: "active",
        trigger_type: "keyword",
        trigger_config: { keywords: ["menu"] },
        entry_node_id: "menu",
      })
      .select("id")
      .single(),
  );
  await must(
    admin
      .from("flow_nodes")
      .insert([
        { flow_id: flow.id, node_key: "menu", node_type: type, config: prompts[type] },
        { flow_id: flow.id, node_key: "fin", node_type: "end", config: {} },
      ])
      .select(),
  );
  return flow.id as string;
}

const write = (phone: string, text: string) =>
  processWebhook(inboundPayload(company, textMessage(phone, text)) as never);

async function runOf(flowId: string) {
  const run = await must(
    admin.from("flow_runs").select("id, status, end_reason").eq("flow_id", flowId).single(),
  );
  const errors = await must(
    admin
      .from("flow_run_events")
      .select("payload")
      .eq("flow_run_id", run.id)
      .eq("event_type", "error"),
  );
  return {
    status: run.status,
    reason: run.end_reason,
    errors: errors.map((e) => (e.payload as { reason: string }).reason),
  };
}

const cases: [Prompt, string][] = [
  ["send_buttons", "send_buttons_failed"],
  ["send_list", "send_list_failed"],
];

test.each(cases)(
  "%s: si Meta falla, el flujo se cierra con su error y el mensaje sigue su curso",
  async (type, reason) => {
    const flowId = await createFlow(type);
    const { phone } = await createChat(company);
    provider.meta = down;

    await write(phone, "menu");

    expect(await runOf(flowId)).toEqual({ status: "failed", reason, errors: [reason] });
    expect(delivered).toContain("message.received");
  },
);

test.each(cases)(
  "%s: si falla al repetir la pregunta, ocurre lo mismo",
  async (type, reason) => {
    const flowId = await createFlow(type);
    const { phone } = await createChat(company);
    await write(phone, "menu");
    expect((await runOf(flowId)).status).toBe("active");
    delivered.length = 0;
    provider.meta = down;

    await write(phone, "otra cosa");

    expect(await runOf(flowId)).toEqual({ status: "failed", reason, errors: [reason] });
    expect(delivered).toContain("message.received");
  },
);
