import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

import { encrypt } from "@/lib/whatsapp/encryption";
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

describe("la transferencia de un flujo también calla a la IA (BIZ-007)", () => {
  const NODE = "handoff";
  beforeAll(async () => {
    await must(
      admin
        .from("ai_configs")
        .upsert(
          {
            account_id: company.accountId,
            provider: "openai",
            model: "m",
            api_key: encrypt("k"),
            is_active: true,
            auto_reply_enabled: true,
          },
          { onConflict: "account_id" },
        )
        .select("account_id"),
    );
  });

  async function handoffFlow(config: Record<string, unknown>) {
    const flow = await must(
      admin
        .from("flows")
        .insert({
          account_id: company.accountId,
          user_id: company.ownerId,
          name: NODE,
          status: "active",
          trigger_type: "keyword",
          trigger_config: { keywords: ["persona"] },
          entry_node_id: "fin",
        })
        .select("id")
        .single(),
    );
    await must(
      admin
        .from("flow_nodes")
        .insert({ flow_id: flow.id, node_key: "fin", node_type: NODE, config })
        .select(),
    );
  }
  const chatOf = (id: string) =>
    must(
      admin
        .from("conversations")
        .select("status, assigned_agent_id, ai_autoreply_disabled, ai_pause_reason, ai_handoff_summary")
        .eq("id", id)
        .single(),
    );
  const noticesOf = async (id: string) =>
    (await must(admin.from("notifications").select("type, user_id").eq("conversation_id", id))).map(
      (row) => `${row.type}:${row.user_id}`,
    );
  /** Después de transferir, la IA calla hasta que el equipo la reactive. */
  async function expectSilent(phone: string) {
    const before = provider.sentTo(phone).length;
    await write(phone, "sigo esperando");
    expect(provider.sentTo(phone)).toHaveLength(before);
  }

  test("sin destinatario: avisa a todo el equipo que puede atender", async () => {
    await handoffFlow({ note: "Quiere factura" });
    const { phone, conversationId } = await createChat(company);
    await write(phone, "persona");
    expect(await chatOf(conversationId)).toEqual({
      status: "pending",
      assigned_agent_id: null,
      ai_autoreply_disabled: true,
      ai_pause_reason: "needs_human",
      ai_handoff_summary: "Quiere factura",
    });
    const { owner, admin: manager, supervisor, agent } = company.members;
    expect((await noticesOf(conversationId)).sort()).toEqual(
      [owner, manager, supervisor, agent].map((m) => `ai_handoff:${m.userId}`).sort(),
    );
    await expectSilent(phone);
  });

  test("con destinatario: asigna, avisa solo a esa persona y sigue en pausa al liberarlo", async () => {
    const { userId } = company.members.agent;
    await handoffFlow({ assign_to: userId });
    const { phone, conversationId } = await createChat(company);
    await write(phone, "persona");
    expect(await chatOf(conversationId)).toMatchObject({ assigned_agent_id: userId, ai_autoreply_disabled: true });
    expect(await noticesOf(conversationId)).toEqual([`conversation_assigned:${userId}`]);
    await must(
      admin.from("conversations").update({ assigned_agent_id: null }).eq("id", conversationId).select("id"),
    );
    await expectSilent(phone);
  });

  test("un destinatario que ya no está en la empresa no deja el chat sin dueño: avisa al equipo", async () => {
    await handoffFlow({ assign_to: "00000000-0000-4000-8000-000000000000" });
    const { phone, conversationId } = await createChat(company);
    await write(phone, "persona");
    expect(await chatOf(conversationId)).toMatchObject({ assigned_agent_id: null, ai_pause_reason: "needs_human" });
    expect(await noticesOf(conversationId)).toHaveLength(4);
  });

  test("por intentos agotados", async () => {
    await createFlow("send_buttons");
    const { phone, conversationId } = await createChat(company);
    for (const text of ["menu", "no", "tampoco", "nada"]) await write(phone, text);
    expect(await chatOf(conversationId)).toMatchObject({ status: "pending", ai_pause_reason: "needs_human" });
    expect(await noticesOf(conversationId)).toHaveLength(4);
    await expectSilent(phone);
  });
});
