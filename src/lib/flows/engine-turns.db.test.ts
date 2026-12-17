import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";

import {
  admin, createChat, createCompany, dropCompany, inboundPayload, must, provider, textMessage, type Company,
} from "@/test/db/harness";
import { processWebhook } from "@/lib/whatsapp/webhook-processing";

import { dispatchInboundToFlows } from "./engine";
import { sweepStaleFlowRuns } from "./sweep";

let company: Company;
beforeAll(async () => {
  company = await createCompany("turns");
});
afterAll(() => dropCompany(company));
beforeEach(() => provider.reset());
afterEach(async () => {
  provider.reset();
  await admin.from("flows").delete().eq("account_id", company.accountId);
});

type Node = [key: string, type: string, config?: Record<string, unknown>];
const say = (key: string, text: string, next: string): Node => [key, "send_message", { text, next_node_key: next }];
const menu = (key: string, text: string, options: Record<string, string>): Node => [
  key, "send_buttons",
  { text, buttons: Object.entries(options).map(([id, next]) => ({ reply_id: id, title: id, next_node_key: next })) },
];
const end: Node = ["fin", "end"];

async function createFlow(nodes: Node[], fields: Record<string, unknown> = {}) {
  const flow = await must(
    admin.from("flows").insert({
      account_id: company.accountId, user_id: company.ownerId, name: "Prueba", status: "active",
      trigger_type: "keyword", trigger_config: { keywords: ["menu"] }, entry_node_id: nodes[0][0], ...fields,
    }).select("id").single(),
  );
  await must(
    admin.from("flow_nodes").insert(
      nodes.map(([node_key, node_type, config = {}]) => ({ flow_id: flow.id, node_key, node_type, config })),
    ).select("id"),
  );
  return flow.id as string;
}

type Chat = Awaited<ReturnType<typeof createChat>>;
let seq = 0;
const dispatch = (chat: Chat, message: { text: string } | { tap: string }, id = `wamid.X${Date.now()}${++seq}`) =>
  dispatchInboundToFlows({
    accountId: company.accountId, userId: company.ownerId,
    contactId: chat.contactId, conversationId: chat.conversationId, isFirstInboundMessage: false,
    message: "tap" in message
      ? { kind: "interactive_reply", reply_id: message.tap, reply_title: message.tap, meta_message_id: id }
      : { kind: "text", text: message.text, meta_message_id: id },
  });
const sent = (chat: Chat) =>
  provider.sentTo(chat.phone).map((body) => body.text?.body ?? body.interactive?.body?.text);
const runs = (flowId: string) =>
  must(admin.from("flow_runs").select("*").eq("flow_id", flowId).order("started_at"));
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
const slow = () => new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 400));

const twoBranches: Node[] = [
  menu("m1", "MENÚ 1", { a: "ra", b: "rb" }),
  say("ra", "RAMA A", "m2"), say("rb", "RAMA B", "m2"),
  menu("m2", "MENÚ 2", { c: "rc", d: "fin" }),
  say("rc", "RAMA C", "fin"), end,
];

describe("un mensaje del cliente mueve el flujo a la vez (BIZ-006)", () => {
  test("dos toques simultáneos: una rama y un solo menú siguiente", async () => {
    const flowId = await createFlow(twoBranches);
    const chat = await createChat(company);
    await dispatch(chat, { text: "menu" });
    provider.meta = slow;
    const results = await Promise.all([dispatch(chat, { tap: "a" }), dispatch(chat, { tap: "b" })]);

    expect(sent(chat)).toHaveLength(3);
    expect(sent(chat).filter((text) => /RAMA/.test(text))).toHaveLength(1);
    expect(results.every((r) => r.consumed)).toBe(true);
    expect(await runs(flowId)).toMatchObject([{ status: "active", current_node_key: "m2", lease_token: null }]);
  });

  test("un toque que llega durante el envío del menú se atiende después", async () => {
    const flowId = await createFlow(twoBranches);
    const chat = await createChat(company);
    await dispatch(chat, { text: "menu" });
    let early: Promise<unknown> | undefined;
    provider.meta = async (call) => {
      // Al cliente ya le llegó MENÚ 2 y responde antes de que Meta nos conteste.
      if (call.body?.interactive?.body?.text === "MENÚ 2" && !early) {
        early = dispatch(chat, { tap: "c" });
        await slow();
      }
      return undefined;
    };
    await dispatch(chat, { tap: "a" });
    await early;
    expect(sent(chat)).toEqual(["MENÚ 1", "RAMA A", "MENÚ 2", "RAMA C"]);
    expect(await runs(flowId)).toMatchObject([{ status: "completed" }]);
  });

  test("con los mismos ids en dos menús, el segundo toque no responde al menú siguiente", async () => {
    await createFlow([
      menu("m1", "MENÚ 1", { a: "m2", b: "m2" }),
      menu("m2", "MENÚ 2", { a: "ra", b: "rb" }),
      say("ra", "RAMA A", "fin"), say("rb", "RAMA B", "fin"), end,
    ]);
    const chat = await createChat(company);
    await processWebhook(inboundPayload(company, textMessage(chat.phone, "menu")) as never);
    const prompt = await must(
      admin.from("messages").select("message_id").eq("conversation_id", chat.conversationId)
        .eq("sender_type", "bot").single(),
    );
    const tap = (id: string) =>
      processWebhook(
        inboundPayload(company, {
          ...textMessage(chat.phone, ""), type: "interactive", text: undefined, context: { id: prompt.message_id },
          interactive: { type: "button_reply", button_reply: { id, title: id } },
        }) as never,
      );
    provider.meta = slow;
    await Promise.all([tap("a"), tap("b")]);
    expect(sent(chat)).toEqual(["MENÚ 1", "MENÚ 2"]);
  });

  test("el segundo toque de un menú que cerró el flujo no pasa a las automatizaciones", async () => {
    await createFlow([menu("m1", "MENÚ 1", { a: "ra", b: "rb" }), say("ra", "A", "fin"), say("rb", "B", "fin"), end]);
    const chat = await createChat(company);
    await dispatch(chat, { text: "menu" });
    provider.meta = slow;
    const results = await Promise.all([dispatch(chat, { tap: "a" }), dispatch(chat, { tap: "b" })]);
    expect(sent(chat)).toHaveLength(2);
    expect(results.map((r) => r.consumed)).toEqual([true, true]);
  });

  test("el mismo mensaje entregado dos veces a la vez cuenta una, también al empezar", async () => {
    const flowId = await createFlow([say("a", "HOLA", "fin"), end]);
    const chat = await createChat(company);
    await dispatch(chat, { text: "menu" }, "wamid.REP");
    await dispatch(chat, { text: "menu" }, "wamid.REP");
    expect(sent(chat)).toEqual(["HOLA"]);
    expect(await runs(flowId)).toHaveLength(1);
  });

  test("si el proceso murió tras enviar, el siguiente mensaje sigue sin repetir", async () => {
    const flowId = await createFlow(twoBranches);
    const chat = await createChat(company);
    await dispatch(chat, { text: "menu" });
    await must(
      admin.from("flow_runs").update({ current_node_key: "ra", lease_token: crypto.randomUUID(), lease_until: ago(1) })
        .eq("flow_id", flowId).select("id"),
    );
    await dispatch(chat, { text: "¿hola?" });
    expect(sent(chat)).toEqual(["MENÚ 1", "MENÚ 2"]);
  });

  test("guardar el flujo con una ejecución activa no la rompe", async () => {
    const flowId = await createFlow(twoBranches);
    const chat = await createChat(company);
    await dispatch(chat, { text: "menu" });
    const nodes = [...twoBranches.slice(0, 1), say("ra", "RAMA NUEVA", "fin"), say("rb", "B", "fin"), end].map(
      ([node_key, node_type, config = {}]) => ({ node_key, node_type, config }),
    );
    const { data } = await admin.rpc("save_flow", {
      p_flow: flowId, p_account: company.accountId, p_expected_status: "active", p_patch: {}, p_nodes: nodes,
    });
    expect(data).toBe("saved");
    await dispatch(chat, { tap: "a" });
    expect(sent(chat)).toEqual(["MENÚ 1", "RAMA NUEVA"]);
  });
});

describe("un flujo que pierde su ejecución a mitad no envía nada más (BIZ-006)", () => {
  test.each([
    ["un agente toma el chat", { status: "handed_off", ended_at: new Date().toISOString() }],
    ["otro proceso la reserva", { lease_token: crypto.randomUUID() }],
  ])("%s mientras sale el primer mensaje", async (_why, change) => {
    const flowId = await createFlow([say("a", "UNO", "b"), say("b", "DOS", "c"), menu("c", "MENÚ", { x: "fin" }), end]);
    const chat = await createChat(company);
    provider.meta = async () => {
      await must(admin.from("flow_runs").update(change).eq("flow_id", flowId).select("id"));
      return undefined;
    };
    await dispatch(chat, { text: "menu" });
    expect(sent(chat)).toEqual(["UNO"]);
    expect(await runs(flowId)).toMatchObject([{ ...("status" in change ? { status: change.status } : change), current_node_key: "a" }]);
  });
});

describe("ningún flujo envía sin parar (COV-001)", () => {
  test("un bucle ya activo manda cada mensaje una vez y se detiene", async () => {
    const flowId = await createFlow([say("a", "A", "b"), say("b", "B", "a")]);
    const chat = await createChat(company);
    await dispatch(chat, { text: "menu" });
    expect(sent(chat)).toEqual(["A", "B"]);
    expect(await runs(flowId)).toMatchObject([{ status: "failed", end_reason: "loop_without_reply" }]);
  });

  test("un menú que vuelve a sí mismo se puede repetir cuanto quiera el cliente", async () => {
    await createFlow([menu("m", "MENÚ", { otra: "m", salir: "fin" }), end]);
    const chat = await createChat(company);
    await dispatch(chat, { text: "menu" });
    for (let n = 0; n < 3; n += 1) await dispatch(chat, { tap: "otra" });
    expect(sent(chat)).toEqual(["MENÚ", "MENÚ", "MENÚ", "MENÚ"]);
  });
});

describe("un menú abandonado no captura mensajes nuevos (BIZ-014)", () => {
  test("pasado el plazo, el mensaje empieza de nuevo aunque el cron no corra", async () => {
    const flowId = await createFlow([
      ["q", "collect_input", { prompt_text: "¿Nombre?", var_key: "name", next_node_key: "fin" }], end,
    ]);
    const chat = await createChat(company);
    await dispatch(chat, { text: "menu" });
    await must(admin.from("flow_runs").update({ last_advanced_at: ago(25) }).eq("flow_id", flowId).select("id"));

    expect(await dispatch(chat, { text: "buenas tardes" })).toMatchObject({ consumed: false });
    expect(await runs(flowId)).toMatchObject([{ status: "timed_out", vars: {} }]);
    expect(await dispatch(chat, { text: "menu" })).toMatchObject({ outcome: "started" });
  });

  test("el barrido cierra las vencidas según el plazo de su flujo y deja las demás", async () => {
    const flowId = await createFlow([menu("m", "MENÚ", { a: "fin" }), end]);
    const patient = await createFlow([menu("m", "MENÚ", { a: "fin" }), end], {
      trigger_config: { keywords: ["lento"] }, fallback_policy: { on_timeout_hours: 72 },
    });
    const [old, recent, other] = [await createChat(company), await createChat(company), await createChat(company)];
    await dispatch(old, { text: "menu" });
    await dispatch(recent, { text: "menu" });
    await dispatch(other, { text: "lento" });
    await must(
      admin.from("flow_runs").update({ last_advanced_at: ago(25) })
        .in("contact_id", [old.contactId, other.contactId]).select("id"),
    );
    expect(await sweepStaleFlowRuns()).toEqual({ processed: 1, failed: 0, oldestPendingAt: null });
    expect((await runs(flowId)).map((r) => [r.contact_id, r.status])).toEqual([
      [old.contactId, "timed_out"], [recent.contactId, "active"],
    ]);
    expect(await runs(patient)).toMatchObject([{ status: "active" }]);
    const [closed] = await runs(flowId);
    const events = await must(
      admin.from("flow_run_events").select("payload").eq("flow_run_id", closed.id).eq("event_type", "timeout"),
    );
    expect(events).toMatchObject([{ payload: { age_hours: 25, policy_hours: 24 } }]);
  });
});

test("si no se puede leer la etiqueta, no elige una rama (OBS-003)", async () => {
  const flowId = await createFlow([
    ["c", "condition", {
      subject: "tag", subject_key: crypto.randomUUID(), operator: "present", true_next: "si", false_next: "no",
    }],
    say("si", "SÍ", "fin"), say("no", "NO", "fin"), end,
  ]);
  const chat = await createChat(company);
  provider.dbFail = (url) => url.includes("/contact_tags");
  await dispatch(chat, { text: "menu" });
  expect(sent(chat)).toEqual([]);
  expect(await runs(flowId)).toMatchObject([{ status: "failed", end_reason: "condition_evaluation_failed" }]);
});

test("borrar el contacto cierra su ejecución y vacía sus respuestas (PRIV-003)", async () => {
  const flowId = await createFlow([
    ["q", "collect_input", { prompt_text: "¿Nombre?", var_key: "name", next_node_key: "m" }],
    menu("m", "MENÚ", { a: "fin" }), end,
  ]);
  const chat = await createChat(company);
  await dispatch(chat, { text: "menu" });
  await dispatch(chat, { text: "Ana" });
  expect(await runs(flowId)).toMatchObject([{ vars: { name: "Ana" } }]);
  await must(admin.from("contacts").delete().eq("id", chat.contactId).select("id"));
  expect(await runs(flowId)).toMatchObject([{ status: "failed", end_reason: "contact_deleted", vars: {} }]);
});
