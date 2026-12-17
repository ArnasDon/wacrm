import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";

import { admin, createChat, createCompany, dropCompany, must, provider, type Company } from "@/test/db/harness";

import { runAutomationsForTrigger } from "./engine";
import { resumeDueAutomations } from "./resume";
import { loadStepsTree, replaceSteps } from "./steps-tree";

let a: Company;
beforeAll(async () => {
  a = await createCompany("waits");
});
afterAll(() => dropCompany(a));
beforeEach(() => provider.reset());
afterEach(async () => {
  provider.reset();
  await admin.from("automations").delete().eq("account_id", a.accountId);
});

interface Step {
  type: string;
  config?: Record<string, unknown>;
  yes?: Step[];
  no?: Step[];
}
const say = (text: string): Step => ({ type: "send_message", config: { text } });
const wait: Step = { type: "wait", config: { amount: 1, unit: "days" } };
const ifPromo = (yes: Step[], no: Step[] = []): Step => ({
  type: "condition", config: { subject: "message_content", operand: "-", value: "promo" }, yes, no,
});

async function automation(steps: Step[], fields: Record<string, unknown> = {}) {
  const { id } = await must(
    admin.from("automations").insert({
      account_id: a.accountId, user_id: a.ownerId, name: "Prueba", is_active: true,
      trigger_type: "new_message_received", trigger_config: {}, ...fields,
    }).select("id").single(),
  );
  const rows: Record<string, unknown>[] = [];
  const add = (list: Step[], parent: string | null, branch: string | null) =>
    list.forEach((step, position) => {
      const stepId = crypto.randomUUID();
      rows.push({
        id: stepId, automation_id: id, parent_step_id: parent, branch, position,
        step_type: step.type, step_config: step.config ?? {},
      });
      add(step.yes ?? [], stepId, "yes");
      add(step.no ?? [], stepId, "no");
    });
  add(steps, null, null);
  if (rows.length) await must(admin.from("automation_steps").insert(rows).select("id"));
  return { id: id as string, rows };
}

const write = (contactId: string, text = "promo") =>
  runAutomationsForTrigger({
    accountId: a.accountId, triggerType: "new_message_received", contactId, context: { message_text: text },
  });
const texts = (phone: string) => provider.sentTo(phone).map((body) => body.text?.body);
const waitsOf = (id: string) =>
  must(admin.from("automation_pending_executions").select("*").eq("automation_id", id).order("created_at"));
const logsOf = (id: string) =>
  must(admin.from("automation_logs").select("*").eq("automation_id", id).order("created_at"));
const makeDue = (id: string) =>
  must(
    admin.from("automation_pending_executions").update({ run_at: hourAgo })
      .eq("automation_id", id).eq("status", "pending").select("id"),
  );
// Lejos de «ahora»: el reloj del contenedor puede no ir igual.
const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
const long = new Date(Date.now() - 3 * 86_400_000).toISOString();

describe("una espera por contacto y paso (BIZ-008)", () => {
  test("tres mensajes dejan una espera y un seguimiento", async () => {
    const { id } = await automation([wait, say("¿Sigues ahí?")]);
    const { contactId, phone } = await createChat(a);
    for (const n of [1, 2, 3]) await write(contactId, `mensaje ${n}`);

    expect((await waitsOf(id)).map((row) => row.status)).toEqual(["cancelled", "cancelled", "pending"]);
    expect((await logsOf(id)).map((row) => row.error_message)).toEqual([
      "replaced by a newer wait for the same contact", "replaced by a newer wait for the same contact", null,
    ]);

    await makeDue(id);
    expect(await resumeDueAutomations()).toMatchObject({ processed: 1, failed: 0, oldestPendingAt: null });
    expect(texts(phone)).toEqual(["¿Sigues ahí?"]);
    expect((await logsOf(id)).at(-1)).toMatchObject({ status: "success" });
    expect((await waitsOf(id)).every((row) => JSON.stringify(row.context) === "{}")).toBe(true);
  });

  test("a la vez también queda una, y cada contacto tiene la suya", async () => {
    const { id } = await automation([wait, say("Hola")]);
    const [one, two] = [await createChat(a), await createChat(a)];
    await Promise.all([write(one.contactId), write(one.contactId), write(one.contactId), write(two.contactId)]);
    const open = (await waitsOf(id)).filter((row) => row.status === "pending");
    expect(open.map((row) => row.contact_id).sort()).toEqual([one.contactId, two.contactId].sort());
  });

  test("dos tareas programadas a la vez no repiten el envío", async () => {
    const { id } = await automation([wait, say("Hola")]);
    const { contactId, phone } = await createChat(a);
    await write(contactId);
    await makeDue(id);
    await Promise.all([resumeDueAutomations(), resumeDueAutomations()]);
    expect(texts(phone)).toEqual(["Hola"]);
  });

  test("al unir dos fichas vale la espera más nueva", async () => {
    const { id } = await automation([wait, say("Hola")]);
    const [kept, merged] = [await createChat(a), await createChat(a)];
    await write(kept.contactId);
    await write(merged.contactId);
    await must(
      admin.from("automation_pending_executions").update({ contact_id: kept.contactId })
        .eq("contact_id", merged.contactId).select("id"),
    );
    await makeDue(id);
    await resumeDueAutomations();
    expect(texts(kept.phone)).toEqual(["Hola"]);
  });

  test("borrar el contacto cancela su espera y vacía lo que escribió (PRIV-003)", async () => {
    const { id } = await automation([wait, say("Hola")]);
    const { contactId } = await createChat(a);
    await write(contactId, "mi dirección es secreta");
    await must(a.members.owner.client.from("contacts").delete().eq("id", contactId).select("id"));
    expect(await waitsOf(id)).toMatchObject([{ status: "cancelled", contact_id: null, context: {} }]);
  });
});

describe("esperas que alguien dejó a medias (BIZ-008)", () => {
  /** Una espera tomada hace tres días por un proceso que ya no existe. */
  async function interrupted(steps: Step[], running: number | null, fields: Record<string, unknown> = {}) {
    const { id, rows } = await automation(steps);
    const { contactId, phone } = await createChat(a);
    await write(contactId);
    await must(
      admin.from("automation_pending_executions").update({
        status: "running", run_at: long, claimed_at: long, claim_token: crypto.randomUUID(),
        running_step_id: running === null ? null : rows[running].id, ...fields,
      }).eq("automation_id", id).select("id"),
    );
    return { id, phone, contactId };
  }

  test("si no había empezado ningún paso, continúa", async () => {
    const { id, phone } = await interrupted([wait, say("Hola")], null);
    expect(await resumeDueAutomations()).toMatchObject({ processed: 1, failed: 0 });
    expect(texts(phone)).toEqual(["Hola"]);
    expect(await waitsOf(id)).toMatchObject([{ status: "done" }]);
  });

  test("si estaba enviando, no repite el envío y lo dice", async () => {
    const { id, phone } = await interrupted([wait, say("Hola"), say("Adiós")], 1);
    expect(await resumeDueAutomations()).toMatchObject({ processed: 0, failed: 1 });
    expect(texts(phone)).toEqual([]);
    expect(await waitsOf(id)).toMatchObject([{ status: "failed" }]);
    const [log] = await logsOf(id);
    expect(log.status).toBe("failed");
    expect(log.error_message).toContain("may already have gone out");
  });

  test("un paso que se puede repetir se repite", async () => {
    const { phone } = await interrupted([wait, { type: "close_conversation" }, say("Cerrado")], 1);
    await resumeDueAutomations();
    expect(texts(phone)).toEqual(["Cerrado"]);
  });

  test("lo que dejó a medias la versión anterior se cierra sin enviar nada", async () => {
    const { id, phone } = await interrupted([wait, say("Hola")], null, {
      claim_token: null, claimed_at: null, resume_after_step_id: null,
    });
    await resumeDueAutomations();
    expect(texts(phone)).toEqual([]);
    expect(await waitsOf(id)).toMatchObject([{ status: "failed" }]);
  });

  test("una reserva reciente no se toca", async () => {
    const { id } = await interrupted([wait, say("Hola")], null, { claimed_at: new Date().toISOString() });
    expect(await resumeDueAutomations()).toMatchObject({ processed: 0, failed: 0 });
    expect(await waitsOf(id)).toMatchObject([{ status: "running" }]);
  });

  test("una ejecución cortada antes de su primera espera figura como fallida", async () => {
    const { id } = await automation([say("Hola")]);
    await must(
      admin.from("automation_logs").insert({
        automation_id: id, account_id: a.accountId, user_id: a.ownerId, trigger_event: "new_message_received",
        status: "running", created_at: long,
      }).select("id"),
    );
    expect(await resumeDueAutomations()).toMatchObject({ failed: 1 });
    expect(await logsOf(id)).toMatchObject([{ status: "failed" }]);
  });
});

describe("una rama retiene lo que va debajo (BIZ-013)", () => {
  test("esperar dentro de la rama: primero A y después B", async () => {
    const { id } = await automation([ifPromo([wait, say("A")]), say("B")]);
    const { contactId, phone } = await createChat(a);
    await write(contactId);
    expect(texts(phone)).toEqual([]);
    expect(await logsOf(id)).toMatchObject([{ status: "partial" }]);

    await makeDue(id);
    await resumeDueAutomations();
    expect(texts(phone)).toEqual(["A", "B"]);
    const [log] = await logsOf(id);
    expect(log.status).toBe("success");
    expect(log.steps_executed.map((s: { step_type: string }) => s.step_type)).toEqual([
      "condition", "wait", "send_message", "send_message",
    ]);
  });

  test("también en el segundo nivel, y la otra rama no espera", async () => {
    const { id } = await automation([ifPromo([ifPromo([wait, say("A")]), say("B")], [say("N")]), say("C")]);
    const { contactId, phone } = await createChat(a);
    await write(contactId);
    await makeDue(id);
    await resumeDueAutomations();
    expect(texts(phone)).toEqual(["A", "B", "C"]);

    const other = await createChat(a);
    await write(other.contactId, "otra cosa");
    expect(texts(other.phone)).toEqual(["N", "C"]);
  });

  test.each([
    ["primer", (inner: Step[]) => [ifPromo(inner), say("B")]],
    ["segundo", (inner: Step[]) => [ifPromo([ifPromo(inner)]), say("B")]],
  ])("un fallo en el %s nivel figura como fallido y detiene lo de debajo", async (_level, build) => {
    const { id } = await automation(build([{ type: "send_message", config: { text: " " } }]));
    const { contactId, phone } = await createChat(a);
    await write(contactId);
    expect(texts(phone)).toEqual([]);
    expect(await logsOf(id)).toMatchObject([{ status: "failed", error_message: "send_message has empty text" }]);
  });

  test("una espera anterior a la 080 no repite lo que ya salió", async () => {
    const { id } = await automation([ifPromo([wait, say("A")]), say("B")]);
    const { contactId, phone } = await createChat(a);
    await write(contactId);
    await must(
      admin.from("automation_pending_executions").update({ resume_after_step_id: null, run_at: long })
        .eq("automation_id", id).select("id"),
    );
    await resumeDueAutomations();
    expect(texts(phone)).toEqual(["A"]);
  });
});

// ---------------------------------------------------------------- PR-3 y PR-4
/**
 * Recorre los pasos como la versión anterior: al esperar dentro de una rama
 * aparca solo esa rama y sigue por debajo en el acto. Las condiciones cumplen.
 */
const previous = {
  async walk(flow: Flow, logId: string, contactId: string, parent: string | null, branch: string | null, from: number) {
    const said: string[] = [];
    const results: object[] = [];
    let status = "success";
    const scope = flow.rows
      .filter((row) => row.parent_step_id === parent && row.branch === branch && (row.position as number) >= from)
      .sort((x, y) => (x.position as number) - (y.position as number));
    for (const step of scope) {
      const result = { step_id: step.id, step_type: step.step_type, status: "success" };
      const text = (step.step_config as { text?: string }).text ?? "";
      if (step.step_type === "wait") {
        await must(
          admin.from("automation_pending_executions").insert({
            automation_id: flow.id, account_id: a.accountId, user_id: a.ownerId, contact_id: contactId, log_id: logId,
            parent_step_id: parent, branch, next_step_position: (step.position as number) + 1,
            context: { message_text: "promo" }, run_at: hourAgo, status: "pending",
          }).select("id"),
        );
        results.push(result);
        status = "partial";
        break;
      }
      if (step.step_type === "condition") {
        results.push(result);
        said.push(...(await previous.walk(flow, logId, contactId, step.id as string, "yes", 0)));
        continue;
      }
      if (!text.trim()) {
        results.push({ ...result, status: "failed", detail: "send_message has empty text" });
        status = "failed";
        break;
      }
      results.push(result);
      said.push(text);
    }
    const log = await must(admin.from("automation_logs").select("steps_executed").eq("id", logId).single());
    await must(
      admin.from("automation_logs").update({
        steps_executed: [...log.steps_executed, ...results], ...(parent === null ? { status } : {}),
      }).eq("id", logId).select("id"),
    );
    return said;
  },
  async start(flow: Flow, contactId: string) {
    const log = await must(
      admin.from("automation_logs").insert({
        automation_id: flow.id, account_id: a.accountId, user_id: a.ownerId, contact_id: contactId,
        trigger_event: "new_message_received", status: "success",
      }).select("id").single(),
    );
    return previous.walk(flow, log.id, contactId, null, null, 0);
  },
  async resume(flow: Flow) {
    const said: string[] = [];
    for (const row of await waitsOf(flow.id)) {
      if (row.status !== "pending") continue;
      said.push(...(await previous.walk(
        flow, row.log_id, row.contact_id, row.parent_step_id, row.branch, row.next_step_position,
      )));
      await must(admin.from("automation_pending_executions").update({ status: "done" }).eq("id", row.id).select("id"));
    }
    return said;
  },
};
type Flow = Awaited<ReturnType<typeof automation>>;

/** Deja pasar el tiempo hasta que no queda ninguna espera. */
async function finish(id: string) {
  for (let round = 0; round < 6 && (await makeDue(id)).length > 0; round += 1) {
    await resumeDueAutomations();
    const open = (await waitsOf(id)).some((row) => row.status === "pending");
    if (open) expect((await logsOf(id))[0].status).not.toBe("success");
  }
  expect((await waitsOf(id)).filter((row) => row.status === "pending")).toEqual([]);
}

const shapes: [name: string, steps: Step[], all: string][] = [
  ["sin condición, dos esperas", [wait, say("A"), wait, say("B")], "AB"],
  ["antes de una condición", [wait, ifPromo([say("A")]), say("B")], "AB"],
  ["después de una condición", [ifPromo([say("A")]), wait, say("B")], "AB"],
  ["dentro de una rama", [ifPromo([wait, say("A")]), say("B")], "AB"],
  ["al final de una rama", [ifPromo([say("A"), wait]), say("B")], "AB"],
  ["dos en la misma rama", [ifPromo([wait, say("A"), wait, say("B")]), say("C")], "ABC"],
  ["en la rama y debajo", [ifPromo([wait, say("A")]), wait, say("B")], "AB"],
  ["en la rama, y debajo otra condición", [ifPromo([wait, say("A")]), say("B"), wait, ifPromo([say("C")]), say("D")], "ABCD"],
  ["antes de una rama con espera", [wait, ifPromo([wait, say("A")]), say("B")], "AB"],
  ["antes de una rama con dos esperas", [wait, ifPromo([wait, say("A"), wait, say("B")]), say("C")], "ABC"],
  ["en el segundo nivel", [ifPromo([ifPromo([wait, say("A")]), say("B")]), say("C")], "ABC"],
  ["antes de una condición anidada", [ifPromo([wait, ifPromo([say("A")]), say("B")]), say("C")], "ABC"],
  ["antes y dentro de una condición anidada", [ifPromo([wait, ifPromo([wait, say("A")]), say("B")]), say("C")], "ABC"],
  ["en todos los niveles", [
    ifPromo([ifPromo([wait, say("A"), wait, say("B")]), say("C"), wait, say("D")]), say("E"), wait, say("F"),
  ], "ABCDEF"],
  ["rama sin pasos", [wait, ifPromo([], [say("N")]), say("A")], "A"],
  ["rama anidada sin pasos", [ifPromo([wait, ifPromo([], [say("N")]), say("A")]), say("B")], "AB"],
];

describe("esperas guardadas por PR-3 y continuadas por PR-4 (BIZ-008, BIZ-013)", () => {
  describe.each([0, 1])("tras %i vueltas de PR-3", (rounds) => {
    test.each(shapes)("%s: cada paso sale una vez", async (_name, steps, all) => {
      const flow = await automation(steps);
      const { contactId, phone } = await createChat(a);
      const before = await previous.start(flow, contactId);
      for (let n = 0; n < rounds; n += 1) before.push(...(await previous.resume(flow)));
      await finish(flow.id);
      expect([...before, ...texts(phone)].sort().join("")).toBe(all);
      const [log] = await logsOf(flow.id);
      expect(log).toMatchObject({ status: "success", error_message: null });
    });
  });

  const parked = async (steps: Step[]) => {
    const flow = await automation(steps);
    const { contactId, phone } = await createChat(a);
    return { flow, id: flow.id, phone, before: await previous.start(flow, contactId) };
  };

  test("si no consta que saliera lo de debajo, no se envía y queda dicho", async () => {
    const { id, phone } = await parked([ifPromo([wait, say("A")]), say("B")]);
    // El proceso murió antes de escribir el historial.
    await must(admin.from("automation_logs").update({ steps_executed: [] }).eq("automation_id", id).select("id"));
    await finish(id);
    expect(texts(phone)).toEqual(["A"]);
    const [log] = await logsOf(id);
    expect(log.status).toBe("partial");
    expect(log.error_message).toContain("below the condition");
  });

  test("el fallo de otra parte de la misma ejecución no se borra del historial", async () => {
    const { id, phone } = await parked([ifPromo([wait, say("A")]), say(" "), say("B")]);
    await finish(id);
    expect(texts(phone)).toEqual(["A"]);
    expect(await logsOf(id)).toMatchObject([{ status: "failed", error_message: "send_message has empty text" }]);
  });

  test("una espera sustituida no acaba en éxito porque termine la otra", async () => {
    const { id, phone } = await parked([ifPromo([wait, say("A")]), wait, say("B")]);
    const [branch] = await waitsOf(id);
    await must(admin.from("automation_pending_executions").update({ status: "cancelled" }).eq("id", branch.id).select("id"));
    await must(
      admin.from("automation_logs").update({ status: "partial", error_message: "replaced" }).eq("automation_id", id).select("id"),
    );
    await finish(id);
    expect(texts(phone)).toEqual(["B"]);
    expect(await logsOf(id)).toMatchObject([{ status: "partial", error_message: "replaced" }]);
  });

  test("guardar la automatización durante la espera no la saca de su rama", async () => {
    const { id, phone, before } = await parked([ifPromo([wait, say("A"), wait, say("B")]), say("C"), say("D")]);
    expect(await replaceSteps(id, await loadStepsTree(id))).toBeNull();
    await finish(id);
    expect(before).toEqual(["C", "D"]);
    expect(texts(phone)).toEqual(["A", "B"]);
    expect(await logsOf(id)).toMatchObject([{ status: "success" }]);
  });

  test("si al guardarla se quitó la espera, no se adivina por dónde seguir", async () => {
    const { id, phone } = await parked([wait, say("A"), say("B")]);
    const tree = await loadStepsTree(id);
    expect(await replaceSteps(id, tree.slice(1))).toBeNull();
    await finish(id);
    expect(texts(phone)).toEqual([]);
    const [log] = await logsOf(id);
    expect(log.status).toBe("partial");
    expect(log.error_message).toContain("changed");
  });

  test("retomada tras otro corte sigue sin salir de su rama", async () => {
    const { id, phone, flow } = await parked([
      ifPromo([wait, say("A"), { type: "close_conversation" }, say("B")]), say("C"),
    ]);
    // El corte llega entre A y el cierre.
    const { steps_executed } = (await logsOf(id))[0];
    provider.dbFail = (url, init) => url.includes("/conversations?") && init?.method === "PATCH";
    await makeDue(id);
    await resumeDueAutomations();
    provider.dbFail = undefined;
    await must(
      admin.from("automation_pending_executions").update({ status: "running", claimed_at: long })
        .eq("automation_id", flow.id).select("id"),
    );
    await must(
      admin.from("automation_logs").update({ status: "partial", error_message: null, steps_executed })
        .eq("automation_id", id).select("id"),
    );
    await resumeDueAutomations();
    expect(texts(phone)).toEqual(["A", "B"]);
    expect(await logsOf(id)).toMatchObject([{ status: "success" }]);
  });
});

describe("volver a PR-3 con esperas de PR-4", () => {
  // Lo de debajo de la rama no sale: PR-3 supone que ya salió.
  test.each([
    ["sin condición", [wait, say("A"), wait, say("B")], "AB", "success"],
    ["antes de una condición", [wait, ifPromo([say("A")]), say("B")], "AB", "success"],
    ["después de una condición", [ifPromo([say("A")]), wait, say("B")], "AB", "success"],
    ["dentro de una rama", [ifPromo([wait, say("A")]), say("B")], "A", "partial"],
    ["dos en la misma rama", [ifPromo([wait, say("A"), wait, say("B")]), say("C")], "AB", "partial"],
    ["en el segundo nivel", [ifPromo([ifPromo([wait, say("A")]), say("B")]), say("C")], "A", "partial"],
  ] as [string, Step[], string, string][])("%s: nada se repite y lo omitido no figura como éxito", async (_n, steps, all, status) => {
    const flow = await automation(steps);
    const { contactId, phone } = await createChat(a);
    await write(contactId);
    const after: string[] = [];
    for (let round = 0; round < 3; round += 1) after.push(...(await previous.resume(flow)));
    expect([...texts(phone), ...after].sort().join("")).toBe(all);
    expect(await logsOf(flow.id)).toMatchObject([{ status }]);
  });

  test("y al desplegar PR-4 otra vez, lo que faltó queda dicho", async () => {
    const flow = await automation([ifPromo([wait, say("A"), wait, say("B")]), say("C")]);
    const { contactId, phone } = await createChat(a);
    await write(contactId);
    expect(await previous.resume(flow)).toEqual(["A"]);
    await finish(flow.id);
    expect(texts(phone)).toEqual(["B"]);
    const [log] = await logsOf(flow.id);
    expect(log.status).toBe("partial");
    expect(log.error_message).toContain("below the condition");
  });
});

describe("el historial no muestra éxitos falsos (OBS-003)", () => {
  test("si la espera no se guarda, el paso falla", async () => {
    const { id } = await automation([wait, say("Hola")]);
    const { contactId } = await createChat(a);
    provider.dbFail = (url) => url.includes("schedule_automation_wait");
    await write(contactId);
    expect(await waitsOf(id)).toHaveLength(0);
    const [log] = await logsOf(id);
    expect(log.status).toBe("failed");
    expect(log.steps_executed).toMatchObject([{ step_type: "wait", status: "failed" }]);
  });

  test("si el negocio no se crea, tampoco", async () => {
    const { id } = await automation([
      { type: "create_deal", config: { pipeline_id: crypto.randomUUID(), stage_id: crypto.randomUUID(), title: "N" } },
      say("Creado"),
    ]);
    const { contactId, phone } = await createChat(a);
    await write(contactId);
    expect(await logsOf(id)).toMatchObject([{ status: "failed" }]);
    expect(texts(phone)).toEqual([]);
  });

  test("si la condición no se puede leer, no elige una rama al azar", async () => {
    const { id } = await automation([
      { type: "condition", config: { subject: "contact_field", operand: "email", value: "x" }, no: [say("No")] },
    ]);
    const { contactId, phone } = await createChat(a);
    provider.dbFail = (url) => url.includes("/contacts?select=email");
    await write(contactId);
    expect(texts(phone)).toEqual([]);
    expect(await logsOf(id)).toMatchObject([{ status: "failed" }]);
  });

  test("mientras corre figura como «running»", async () => {
    const { id } = await automation([say("Hola")]);
    const { contactId } = await createChat(a);
    let during: string | undefined;
    provider.meta = async () => {
      during = (await logsOf(id))[0].status;
      return undefined;
    };
    await write(contactId);
    expect(during).toBe("running");
    expect(await logsOf(id)).toMatchObject([{ status: "success" }]);
  });
});

describe("un mensaje atendido otra vez no repite lo ya lanzado", () => {
  const again = (contactId: string, sourceId?: string) =>
    runAutomationsForTrigger({
      accountId: a.accountId, triggerType: "new_message_received", contactId, sourceId, context: {},
    });

  test("solo corre la automatización que no había empezado", async () => {
    const first = await automation([say("UNO")]);
    const { contactId, phone } = await createChat(a);
    await again(contactId, "wamid.A");
    // El corte llegó antes de la segunda: en el otro intento es la única nueva.
    await automation([say("DOS")]);
    await again(contactId, "wamid.A");
    expect(texts(phone)).toEqual(["UNO", "DOS"]);
    expect(await logsOf(first.id)).toMatchObject([{ status: "success", source_id: "wamid.A" }]);
  });

  test("a la vez tampoco, y otro mensaje o uno sin identificador sí cuenta", async () => {
    await automation([say("HOLA")]);
    const { contactId, phone } = await createChat(a);
    await Promise.all([again(contactId, "wamid.B"), again(contactId, "wamid.B")]);
    expect(texts(phone)).toHaveLength(1);
    await again(contactId, "wamid.C");
    await again(contactId);
    await again(contactId);
    expect(texts(phone)).toHaveLength(4);
  });
});

test("la condición por hora usa la zona de la empresa (BIZ-009)", async () => {
  const hour = (zone: string) =>
    Number(new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "numeric", hourCycle: "h23" }).format());
  const account = await must(admin.from("accounts").select("timezone").eq("id", a.accountId).single());
  expect(account.timezone).toBe("America/Lima");

  const now = hour("Asia/Tokyo");
  const operand = `${now}:00-${(now + 1) % 24}:00`;
  await automation([
    { type: "condition", config: { subject: "time_of_day", operand }, yes: [say("DENTRO")], no: [say("FUERA")] },
  ]);
  const { contactId, phone } = await createChat(a);
  await write(contactId);
  await must(admin.from("accounts").update({ timezone: "Asia/Tokyo" }).eq("id", a.accountId).select("id"));
  await write(contactId);
  await must(admin.from("accounts").update({ timezone: "America/Lima" }).eq("id", a.accountId).select("id"));
  expect(texts(phone)).toEqual(["FUERA", "DENTRO"]);

  const { error } = await admin.from("accounts").update({ timezone: "Lima" }).eq("id", a.accountId);
  expect(error?.code).toBe("22023");
});

test("los permisos que cuentan son los de quien guardó los pasos", async () => {
  const { userId: viewer } = a.members.viewer;
  const { id } = await automation([say("Hola")], { user_id: viewer });
  const { contactId, phone } = await createChat(a);
  await write(contactId);
  expect(texts(phone)).toEqual([]);
  await must(admin.from("automations").update({ updated_by: a.ownerId }).eq("id", id).select("id"));
  await write(contactId);
  expect(texts(phone)).toEqual(["Hola"]);
});

test("sin autor, porque se borró su cuenta, la automatización sigue enviando", async () => {
  const { id } = await automation([say("Hola")]);
  await must(admin.from("automations").update({ user_id: null, updated_by: null }).eq("id", id).select("id"));
  const { contactId, phone } = await createChat(a);
  await write(contactId);
  expect(texts(phone)).toEqual(["Hola"]);
});
