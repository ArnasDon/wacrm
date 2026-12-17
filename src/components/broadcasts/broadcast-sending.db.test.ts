// @vitest-environment jsdom
//
// Campañas de punta a punta: el hook del asistente, la ruta y su limitador
// reales, PostgREST con su tope de 1.000 filas y Meta simulada. Se comprueba el
// resultado (filas y mensajes), no cómo se reparte el trabajo.
import { act, cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { createElement } from "react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

import messages from "../../../messages/es.json";
import { drainJobs } from "@/lib/jobs";
import { admin, createCompany, dropCompany, must, provider, type Company } from "@/test/db/harness";
import type { MessageTemplate } from "@/types";

const session = vi.hoisted(() => ({ client: null as unknown }));
const background = vi.hoisted(() => ({ tasks: [] as Array<() => Promise<unknown>> }));
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: (task: () => Promise<unknown>) => void background.tasks.push(task),
}));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => session.client }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => session.client }));

import { POST as control } from "@/app/api/whatsapp/broadcast/campaigns/[id]/route";
import { PATCH } from "@/app/api/whatsapp/broadcast/campaigns/[id]/route";
import { POST } from "@/app/api/whatsapp/broadcast/campaigns/route";
import { Step4ScheduleSend } from "@/components/broadcasts/step4-schedule-send";
import {
  CampaignAlreadyLaunchedError, CampaignUnconfirmedError, useBroadcastSending,
} from "@/hooks/use-broadcast-sending";
import { campaignPace, driveCampaign } from "@/lib/whatsapp/broadcast-core";
import { MetaTimeoutError } from "@/lib/whatsapp/meta-api-request";

const template = { name: "promo", language: "es" } as MessageTemplate;
const realFetch = globalThis.fetch;
const URL_BASE = "http://localhost/api/whatsapp/broadcast/campaigns";

beforeEach(() => {
  provider.reset();
  background.tasks = [];
  // Sin ritmo: aquí se prueba a quién llega, no cuánto tarda.
  Object.assign(campaignPace, { perSecond: 10_000, sliceSize: 50, sliceMs: 8_000 });
  for (const level of ["log", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) =>
    input === "/api/whatsapp/broadcast/campaigns"
      ? POST(new Request(URL_BASE, init))
      : realFetch(input, init)) as typeof fetch;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  globalThis.fetch = realFetch;
});

/** Lo que el servidor sigue haciendo después de responder. */
const runBackground = async () => {
  while (background.tasks.length > 0) await background.tasks.shift()!();
};

// -------------------------------------------------------------------- datos
async function inBlocks<T>(rows: T[], run: (block: T[]) => Promise<unknown>) {
  for (let i = 0; i < rows.length; i += 400) await run(rows.slice(i, i + 400));
}

async function addContacts(company: Company, count: number, prefix: string) {
  const rows = Array.from({ length: count }, (_, i) => ({
    account_id: company.accountId,
    user_id: company.ownerId,
    phone: `51${prefix}${String(i).padStart(7, "0")}`,
    name: `Cliente ${i}`,
  }));
  const created: { id: string; phone: string }[] = [];
  await inBlocks(rows, async (block) => {
    created.push(...(await must(admin.from("contacts").insert(block).select("id, phone"))));
  });
  return created;
}

async function addTag(company: Company, name: string, contacts: { id: string }[]) {
  const tag = await must(
    admin
      .from("tags")
      .insert({ account_id: company.accountId, user_id: company.ownerId, name })
      .select("id")
      .single(),
  );
  await inBlocks(contacts, (block) =>
    must(admin.from("contact_tags").insert(block.map((c) => ({ contact_id: c.id, tag_id: tag.id }))).select("id")),
  );
  return tag.id as string;
}

async function addField(company: Company, name: string, values: { id: string; value: string }[]) {
  const field = await must(
    admin
      .from("custom_fields")
      .insert({ account_id: company.accountId, user_id: company.ownerId, field_name: name })
      .select("id")
      .single(),
  );
  await inBlocks(values, (block) =>
    must(
      admin
        .from("contact_custom_values")
        .insert(block.map((v) => ({ contact_id: v.id, custom_field_id: field.id, value: v.value })))
        .select("id"),
    ),
  );
  return field.id as string;
}

type SendPayload = Parameters<ReturnType<typeof useBroadcastSending>["createAndSendBroadcast"]>[0];

/** Lanza la campaña y cierra la pestaña: el servidor aún no ha enviado nada. */
async function launch(company: Company, payload: Partial<SendPayload> = {}): Promise<string> {
  session.client = company.members.admin.client;
  const { result, unmount } = renderHook(() => useBroadcastSending());
  let id = "";
  await act(async () => {
    id = await result.current.createAndSendBroadcast({
      name: "Campaña",
      template,
      audience: { type: "all" },
      variables: {},
      ...payload,
    });
  });
  unmount();
  return id;
}

const read = (id: string) =>
  must(
    admin.from("broadcasts").select("id, status, total_recipients, sent_count, failed_count, pause_reason").eq("id", id).single(),
  );

async function send(company: Company, payload: Partial<SendPayload>) {
  const id = await launch(company, payload);
  await runBackground();
  return read(id);
}

const change = async (company: Company, id: string, action: string) => {
  session.client = company.members.admin.client;
  return (
    await PATCH(new Request(`${URL_BASE}/${id}`, { method: "PATCH", body: JSON.stringify({ action }) }), {
      params: Promise.resolve({ id }),
    })
  ).status;
};
const byStatus = async (id: string) => {
  const rows = await must(admin.from("broadcast_recipients").select("status, outcome_code").eq("broadcast_id", id));
  const tally: Record<string, number> = {};
  for (const row of rows) tally[row.status] = (tally[row.status] ?? 0) + 1;
  return tally;
};

const countBroadcasts = async (company: Company) =>
  (await must(admin.from("broadcasts").select("id").eq("account_id", company.accountId))).length;

const messagedPhones = () => provider.calls.filter((c) => c.body?.to).map((c) => c.body.to as string);

// ------------------------------------------------------------------ pruebas
describe("120 contactos", () => {
  let company: Company;
  let contacts: { id: string; phone: string }[];
  beforeAll(async () => {
    company = await createCompany("bc");
    contacts = await addContacts(company, 120, "961");
  });
  afterAll(() => dropCompany(company));

  test("hay un intento por contacto y ningún fallo por ritmo", async () => {
    const broadcast = await send(company, {});
    expect(broadcast).toMatchObject({ status: "sent", total_recipients: 120, sent_count: 120, failed_count: 0 });
    expect(messagedPhones().sort()).toEqual(contacts.map((c) => c.phone).sort());
  });

  test("la lista se guarda entera antes de responder y sin enviar nada todavía", async () => {
    const id = await launch(company);
    expect(await read(id)).toMatchObject({ status: "sending", total_recipients: 120, sent_count: 0 });
    expect(await byStatus(id)).toEqual({ pending: 120 });
    expect(messagedPhones()).toEqual([]);
    await runBackground();
    expect(await byStatus(id)).toEqual({ sent: 120 });
  });

  // El proceso muere con el mensaje 60 en manos de Meta: ni su respuesta ni lo
  // que venía detrás llegan a ejecutarse.
  test("si el proceso muere a mitad, otro continúa y nadie recibe dos mensajes", async () => {
    const id = await launch(company);
    background.tasks = [];
    let dead = false;
    let died: () => void = () => {};
    const death = new Promise<void>((resolve) => (died = resolve));
    provider.meta = () => {
      if (messagedPhones().length < 60) return undefined;
      dead = true;
      died();
      return new Promise<Response>(() => {});
    };
    void driveCampaign(company.accountId, id);
    await death;
    expect(dead).toBe(true);
    provider.meta = undefined;

    // Caduca la reserva del proceso muerto y lo retoma el siguiente.
    await must(
      admin.from("background_jobs").update({ lease_until: new Date(0).toISOString() })
        .eq("account_id", company.accountId).eq("status", "running").select("id"),
    );
    await drainJobs({ kinds: ["campaign.send"] });

    expect(messagedPhones()).toHaveLength(120);
    expect(new Set(messagedPhones()).size).toBe(120);
    expect(await byStatus(id)).toEqual({ sent: 119, unconfirmed: 1 });
    expect(await read(id)).toMatchObject({ status: "sent", sent_count: 119, failed_count: 0 });
  });

  test("dos procesos a la vez no repiten a nadie", async () => {
    const id = await launch(company);
    background.tasks = [];
    const drain = () => drainJobs({ kinds: ["campaign.send"] });
    await Promise.all([drain(), drain(), drain()]);
    expect(messagedPhones()).toHaveLength(120);
    expect(new Set(messagedPhones()).size).toBe(120);
    expect(await read(id)).toMatchObject({ status: "sent", sent_count: 120 });
  });

  test("en pausa no sale nada más; al reanudar solo van los pendientes", async () => {
    const id = await launch(company);
    provider.meta = async () => {
      if (messagedPhones().length === 30) expect(await change(company, id, "pause")).toBe(200);
      return undefined;
    };
    await runBackground();
    expect(messagedPhones()).toHaveLength(30);
    expect(await byStatus(id)).toEqual({ sent: 30, pending: 90 });
    expect(await read(id)).toMatchObject({ status: "paused", pause_reason: "user" });

    expect(await change(company, id, "resume")).toBe(200);
    await runBackground();
    expect(new Set(messagedPhones()).size).toBe(120);
    expect(messagedPhones()).toHaveLength(120);
    expect(await read(id)).toMatchObject({ status: "sent", sent_count: 120 });
    expect(await change(company, id, "resume")).toBe(409);
  });

  test("cancelada, los pendientes no la reciben y no se puede reanudar", async () => {
    const id = await launch(company);
    provider.meta = async () => {
      if (messagedPhones().length === 10) await change(company, id, "cancel");
      return undefined;
    };
    await runBackground();
    expect(messagedPhones()).toHaveLength(10);
    expect(await byStatus(id)).toEqual({ sent: 10, skipped: 110 });
    expect(await change(company, id, "resume")).toBe(409);
    expect(await read(id)).toMatchObject({ status: "cancelled" });
  });

  test("un envío sin respuesta queda sin confirmar y no se repite", async () => {
    provider.meta = () => {
      if (messagedPhones().length === 5) throw new MetaTimeoutError("send", 15);
      return undefined;
    };
    const broadcast = await send(company, {});
    expect(await byStatus(broadcast.id)).toEqual({ sent: 119, unconfirmed: 1 });
    expect(messagedPhones()).toHaveLength(120);
  });

  test("si Meta bloquea la línea, se detiene sin dar por fallidos a los demás", async () => {
    provider.meta = () =>
      messagedPhones().length > 20
        ? Response.json({ error: { message: "Invalid OAuth access token", code: 190 } }, { status: 401 })
        : undefined;
    const broadcast = await send(company, {});
    expect(broadcast).toMatchObject({ status: "paused", pause_reason: "meta_blocked", failed_count: 0 });
    expect(await byStatus(broadcast.id)).toEqual({ sent: 20, pending: 100 });
  });

  test("quien mira una campaña parada por un reinicio la pone en marcha", async () => {
    const id = await launch(company);
    background.tasks = [];
    await must(admin.from("background_jobs").delete().eq("account_id", company.accountId).select("id"));
    session.client = company.members.viewer.client;
    await control(new Request(`${URL_BASE}/${id}`, { method: "POST" }), { params: Promise.resolve({ id }) });
    await runBackground();
    expect(await read(id)).toMatchObject({ status: "sent", sent_count: 120 });
  });

  test("anotar el resultado no pisa un estado de entrega que llegó antes", async () => {
    const early = "51961" + "0000000";
    provider.meta = async (call) => {
      if (call.body?.to !== early) return undefined;
      const { data: recipient } = await admin
        .from("broadcast_recipients")
        .select("id, contacts!inner(phone, account_id)")
        .eq("contacts.account_id", company.accountId)
        .eq("contacts.phone", early)
        .eq("status", "sending")
        .single();
      await admin.from("broadcast_recipients").update({ status: "delivered" }).eq("id", recipient!.id);
      return undefined;
    };
    const broadcast = await send(company, {});
    const delivered = await must(
      admin.from("broadcast_recipients").select("id").eq("broadcast_id", broadcast.id).eq("status", "delivered"),
    );
    expect(delivered).toHaveLength(1);
  });

  test("un fallo al anotar el resultado no deja destinatarios pendientes", async () => {
    let failures = 2;
    provider.dbFail = (url, init) =>
      url.includes("/broadcast_recipients") && String(init?.body).includes('"sent"') && failures-- > 0;
    const broadcast = await send(company, {});
    expect(broadcast).toMatchObject({ sent_count: 120, failed_count: 0 });
    const pending = await must(
      admin.from("broadcast_recipients").select("id").eq("broadcast_id", broadcast.id).eq("status", "pending"),
    );
    expect(pending).toEqual([]);
  });
});

describe("pulsar «Enviar» otra vez (API-005)", () => {
  let company: Company;
  beforeAll(async () => {
    company = await createCompany("again");
    await addContacts(company, 3, "964");
  });
  afterAll(() => dropCompany(company));

  /** El asistente abierto: cada llamada es una pulsación. */
  const wizard = () => {
    session.client = company.members.admin.client;
    const { result } = renderHook(() => useBroadcastSending());
    const click = (payload: Partial<SendPayload> = {}): Promise<unknown> =>
      result.current
        .createAndSendBroadcast({ name: "Campaña", template, audience: { type: "all" }, variables: {}, ...payload })
        .catch((error: unknown) => error);
    // Un solo `act` a la vez: dos solapados dejan a React sin pintar en las
    // pruebas siguientes.
    const during = async <T>(run: () => Promise<T>) => {
      let outcome!: T;
      await act(async () => {
        outcome = await run();
      });
      return outcome;
    };
    return Object.assign((payload?: Partial<SendPayload>) => during(() => click(payload)), {
      twice: () => during(() => Promise.all([click(), click()])),
    });
  };
  /** El servidor trabaja, pero su respuesta no llega. */
  const loseAnswers = (how: () => Promise<Response>) => {
    const connected = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const response = await connected(input, init);
      return input === "/api/whatsapp/broadcast/campaigns" ? how() : response;
    }) as typeof fetch;
    return () => void (globalThis.fetch = connected);
  };

  test.each([
    ["se corta la red", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["responde el proxy", async () => new Response("<html>502</html>", { status: 502 })],
  ])("si %s tras crearla, repetir lleva a la misma y cada persona recibe un mensaje", async (_how, how) => {
    const before = await countBroadcasts(company);
    const press = wizard();
    const reconnect = loseAnswers(how);
    expect(await press()).toBeInstanceOf(CampaignUnconfirmedError);
    expect(await press()).toBeInstanceOf(CampaignUnconfirmedError);
    reconnect();
    const id = await press();
    expect(await read(id as string)).toMatchObject({ total_recipients: 3 });
    expect(await countBroadcasts(company)).toBe(before + 1);
    await runBackground();
    expect(messagedPhones()).toHaveLength(3);
  });

  test("con el formulario cambiado tampoco sale otra, y se dice cuál salió", async () => {
    const before = await countBroadcasts(company);
    const press = wizard();
    const reconnect = loseAnswers(() => Promise.reject(new TypeError("Failed to fetch")));
    await press();
    reconnect();
    const outcome = await press({ name: "Otro nombre" });
    expect(outcome).toBeInstanceOf(CampaignAlreadyLaunchedError);
    const { broadcastId } = outcome as CampaignAlreadyLaunchedError;
    const { name } = await must(admin.from("broadcasts").select("name").eq("id", broadcastId).single());
    expect(name).toBe("Campaña");
    expect(await countBroadcasts(company)).toBe(before + 1);
  });

  test("una campaña nueva con los mismos datos sí se lanza, en el mismo asistente o en otro", async () => {
    const before = await countBroadcasts(company);
    const press = wizard();
    const ids = [await press(), await press(), await wizard()()];
    expect(new Set(ids).size).toBe(3);
    expect(await countBroadcasts(company)).toBe(before + 3);
  });

  test("si no se llegó a crear, se puede corregir y enviar", async () => {
    const before = await countBroadcasts(company);
    const press = wizard();
    expect(await press({ confirmedRecipients: 99 })).toBeInstanceOf(Error);
    expect(await press({ confirmedRecipients: 3 })).toEqual(expect.any(String));
    expect(await countBroadcasts(company)).toBe(before + 1);
  });

  test("dos pulsaciones a la vez, o un borrador en dos pestañas, dejan una campaña", async () => {
    const before = await countBroadcasts(company);
    const draft = await must(
      admin.from("broadcasts").insert({
        account_id: company.accountId, user_id: company.ownerId, name: "B", template_name: "promo",
        template_language: "es", status: "draft",
      }).select("id").single(),
    );
    const [one, two] = [wizard(), wizard()];
    const ids = [await one({ draftId: draft.id }), await two({ draftId: draft.id })];
    expect(ids[1]).toBe(ids[0]);
    // El borrador desaparece al lanzarse.
    expect(await countBroadcasts(company)).toBe(before + 1);

    const both = await wizard().twice();
    expect(both[1]).toBe(both[0]);
    expect(await countBroadcasts(company)).toBe(before + 2);
  });
});

describe("contactos sin teléfono", () => {
  let company: Company;
  let withPhone: { id: string; phone: string }[];
  let hidden: string;
  beforeAll(async () => {
    company = await createCompany("nophone");
    withPhone = await addContacts(company, 3, "963");
    const contact = await must(
      admin.from("contacts")
        .insert({ account_id: company.accountId, user_id: company.ownerId, phone: "", name: "@cliente" })
        .select("id").single(),
    );
    hidden = await addTag(company, "Sin número", [contact]);
  });
  afterAll(() => dropCompany(company));

  test("no cuentan como destinatarios", async () => {
    const broadcast = await send(company, { confirmedRecipients: 3 });
    expect(broadcast).toMatchObject({ status: "sent", total_recipients: 3, sent_count: 3, failed_count: 0 });
    expect(messagedPhones().sort()).toEqual(withPhone.map((c) => c.phone).sort());
  });

  test("si no hay nadie más, no se crea la campaña", async () => {
    const before = await countBroadcasts(company);
    await expect(send(company, { audience: { type: "tags", tagIds: [hidden] } })).rejects.toThrow();
    expect(await countBroadcasts(company)).toBe(before);
  });
});

describe("1.202 contactos", () => {
  let company: Company;
  let contacts: { id: string; phone: string }[];
  let everyone: string;
  let doNotContact: string;
  let order: string;
  beforeAll(async () => {
    company = await createCompany("big");
    contacts = await addContacts(company, 1202, "962");
    everyone = await addTag(company, "Clientes", contacts);
    doNotContact = await addTag(company, "No contactar", contacts.slice(0, 1100));
    order = await addField(company, "Pedido", contacts.map((c) => ({ id: c.id, value: `P-${c.phone}` })));
  }, 120_000);
  afterAll(() => dropCompany(company));

  test("todos reciben la campaña, cada uno con su dato", async () => {
    const broadcast = await send(company, { variables: { "1": { type: "custom_field", value: order } } });
    expect(broadcast).toMatchObject({ status: "sent", total_recipients: 1202, sent_count: 1202, failed_count: 0 });
    const sent = provider.calls.filter((c) => c.body?.to);
    expect(new Set(sent.map((c) => c.body.to)).size).toBe(1202);
    const wrong = sent.filter((c) => !JSON.stringify(c.body.template).includes(`"P-${c.body.to}"`));
    expect(wrong).toEqual([]);
  }, 180_000);

  test("respeta más de 1.000 exclusiones", async () => {
    const broadcast = await send(company, { audience: { type: "all", excludeTagIds: [doNotContact] } });
    expect(broadcast).toMatchObject({ total_recipients: 102, sent_count: 102 });
    expect(messagedPhones().sort()).toEqual(contacts.slice(1100).map((c) => c.phone).sort());
  }, 60_000);

  test.each([
    ["las exclusiones", "/contact_tags", () => ({ audience: { type: "all" as const, excludeTagIds: [doNotContact] } })],
    ["los contactos", "/contacts", () => ({ audience: { type: "all" as const } })],
    ["los datos personalizados", "/contact_custom_values", () => ({ variables: { "1": { type: "custom_field" as const, value: order } } })],
  ])("si falla la lectura de %s no se crea ni se envía nada", async (_label, path, payload) => {
    const before = await countBroadcasts(company);
    provider.dbFail = (url) => new URL(url).pathname.endsWith(path);
    await expect(send(company, payload())).rejects.toThrow();
    expect(await countBroadcasts(company)).toBe(before);
    expect(messagedPhones()).toEqual([]);
  }, 60_000);

  // La confirmación y el envío cuentan lo mismo en cada tipo de audiencia.
  const confirmed = async (audience: SendPayload["audience"]) => {
    session.client = company.members.admin.client;
    const noop = () => {};
    render(
      createElement(
        NextIntlClientProvider,
        { locale: "es", timeZone: "UTC", messages } as never,
        createElement(Step4ScheduleSend, {
          name: "Campaña", template, audience, isProcessing: false,
          onNameChange: noop, onSend: noop, onBack: noop,
        }),
      ),
    );
    const button = screen.getByRole("button", { name: /Enviar difusión/ }) as HTMLButtonElement;
    await waitFor(() => expect(document.body.textContent).toMatch(/Alcance estimado\s*[\d.,]+/), { timeout: 20_000 });
    if (button.disabled) return 0;
    act(() => button.click());
    const dialog = await screen.findByRole("dialog");
    return Number(dialog.textContent!.match(/a ([\d.,]+) contacto/)![1].replace(/\D/g, ""));
  };

  test.each([
    ["todos", 1202, () => ({ type: "all" as const })],
    ["todos con exclusión", 102, () => ({ type: "all" as const, excludeTagIds: [doNotContact] })],
    ["etiqueta", 1202, () => ({ type: "tags" as const, tagIds: [everyone] })],
    ["etiqueta con exclusión", 102, () => ({ type: "tags" as const, tagIds: [everyone], excludeTagIds: [doNotContact] })],
    ["campo", 1202, () => ({ type: "custom_field" as const, customField: { fieldId: order, operator: "contains" as const, value: "P-" } })],
    ["campo con exclusión", 102, () => ({ type: "custom_field" as const, customField: { fieldId: order, operator: "contains" as const, value: "P-" }, excludeTagIds: [doNotContact] })],
  ])("la confirmación coincide con los destinatarios: %s", async (_label, expected, audience) => {
    expect(await confirmed(audience())).toBe(expected);
    cleanup();
    // Basta con crear la campaña: el envío completo ya se prueba arriba.
    await launch(company, { audience: audience() });
    background.tasks = [];
    const created = await must(
      admin
        .from("broadcasts")
        .select("total_recipients")
        .eq("account_id", company.accountId)
        .order("created_at", { ascending: false })
        .limit(1)
        .single(),
    );
    expect(created.total_recipients).toBe(expected);
  }, 60_000);

  test("si la audiencia cambió tras confirmarla, no se crea ni se envía nada", async () => {
    const before = await countBroadcasts(company);
    await expect(
      send(company, { audience: { type: "all", excludeTagIds: [doNotContact] }, confirmedRecipients: 101 }),
    ).rejects.toThrow(/changed/i);
    expect(await countBroadcasts(company)).toBe(before);
    expect(messagedPhones()).toEqual([]);
  });

  test("sin destinatarios no se puede enviar", async () => {
    expect(await confirmed({ type: "tags", tagIds: [doNotContact], excludeTagIds: [everyone] })).toBe(0);
  });
});

