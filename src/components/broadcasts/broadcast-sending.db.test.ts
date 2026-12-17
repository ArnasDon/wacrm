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
import { admin, createCompany, dropCompany, must, provider, type Company } from "@/test/db/harness";
import type { MessageTemplate } from "@/types";

const session = vi.hoisted(() => ({ client: null as unknown, accountId: "" }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => session.client }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => session.client }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ accountId: session.accountId }) }));

import { POST } from "@/app/api/whatsapp/broadcast/route";
import { Step4ScheduleSend } from "@/components/broadcasts/step4-schedule-send";
import { useBroadcastSending } from "@/hooks/use-broadcast-sending";
import { __resetRateLimitForTests } from "@/lib/rate-limit";

const template = { name: "promo", language: "es" } as MessageTemplate;

// ------------------------------------------------------------- reloj virtual
// Las pausas del envío no se esperan: adelantan el reloj que ve el limitador.
// Se reconocen porque su callback es el `resolve` nativo de una promesa; los
// temporizadores de las librerías siguen siendo reales.
const isPause = (fn: unknown, ms: number) => ms >= 1000 && /\[native code\]/.test(String(fn));
const realNow = Date.now;
const realSetTimeout = globalThis.setTimeout;
const realFetch = globalThis.fetch;
let skipped = 0;

/** Sustituye la respuesta del lote n (desde 1); `undefined` deja pasar. */
let onBatch: (n: number, run: () => Promise<Response>) => Promise<Response> | undefined;
let batches = 0;

beforeEach(() => {
  provider.reset();
  __resetRateLimitForTests();
  onBatch = () => undefined;
  batches = 0;
  Date.now = () => realNow() + skipped;
  globalThis.setTimeout = ((fn: () => void, ms = 0, ...args: []) => {
    if (!isPause(fn, ms)) return realSetTimeout(fn, ms, ...args);
    return realSetTimeout(() => {
      skipped += ms;
      fn();
    }, 0);
  }) as typeof setTimeout;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (input !== "/api/whatsapp/broadcast") return realFetch(input, init);
    const run = () => POST(new Request("http://localhost/api/whatsapp/broadcast", init));
    batches++;
    return (await onBatch(batches, run)) ?? run();
  }) as typeof fetch;
});
afterEach(() => {
  cleanup();
  Date.now = realNow;
  globalThis.setTimeout = realSetTimeout;
  globalThis.fetch = realFetch;
});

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

async function send(company: Company, payload: Partial<SendPayload>) {
  session.client = company.members.admin.client;
  session.accountId = company.accountId;
  const { result } = renderHook(() => useBroadcastSending());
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
  return must(
    admin.from("broadcasts").select("id, status, total_recipients, sent_count, failed_count").eq("id", id).single(),
  );
}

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

  test("un rechazo puntual anterior a Meta se repite sin perder ni duplicar a nadie", async () => {
    let outage = true;
    provider.dbFail = (url) => outage && batches === 4 && url.includes("/whatsapp_config");
    onBatch = (n) => {
      if (n === 2) return Promise.resolve(Response.json({ error: "Unauthorized" }, { status: 401 }));
      if (n === 3) {
        return Promise.resolve(
          Response.json({ error: "Rate limit exceeded" }, { status: 429, headers: { "Retry-After": "5" } }),
        );
      }
      if (n > 4) outage = false;
      return undefined;
    };
    const broadcast = await send(company, {});
    expect(broadcast).toMatchObject({ sent_count: 120, failed_count: 0 });
    expect(new Set(messagedPhones()).size).toBe(120);
    expect(messagedPhones()).toHaveLength(120);
  });

  test("un lote de resultado incierto no se repite", async () => {
    onBatch = (n, run) =>
      n === 2
        ? run().then(() => {
            throw new TypeError("Failed to fetch");
          })
        : undefined;
    const broadcast = await send(company, {});
    expect(broadcast).toMatchObject({ sent_count: 110, failed_count: 10 });
    expect(messagedPhones()).toHaveLength(120);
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
        .eq("status", "pending")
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
      url.includes("/broadcast_recipients") && init?.method === "PATCH" && failures-- > 0;
    const broadcast = await send(company, {});
    expect(broadcast).toMatchObject({ sent_count: 120, failed_count: 0 });
    const pending = await must(
      admin.from("broadcast_recipients").select("id").eq("broadcast_id", broadcast.id).eq("status", "pending"),
    );
    expect(pending).toEqual([]);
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
          name: "Campaña", template, audience, isProcessing: false, progress: 0,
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
    provider.dbFail = (url) => url.includes("/broadcast_recipients");
    await expect(send(company, { audience: audience() })).rejects.toThrow();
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
    ).rejects.toThrow(/changed/);
    expect(await countBroadcasts(company)).toBe(before);
    expect(messagedPhones()).toEqual([]);
  });

  test("sin destinatarios no se puede enviar", async () => {
    expect(await confirmed({ type: "tags", tagIds: [doNotContact], excludeTagIds: [everyone] })).toBe(0);
  });
});

