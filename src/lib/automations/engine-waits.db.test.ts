import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";

import { admin, createChat, createCompany, dropCompany, must, provider, type Company } from "@/test/db/harness";

import { runAutomationsForTrigger } from "./engine";
import { resumeDueAutomations } from "./resume";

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
