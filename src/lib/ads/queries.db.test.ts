// Anuncios con más contactos, días y ventas de los que caben en una respuesta.
import { afterAll, beforeAll, expect, test } from "vitest";

import { loadCampaigns } from "@/lib/ads/queries";
import { admin, createCompany, dropCompany, must, type Company } from "@/test/db/harness";

const CONTACTS = 1500;
let company: Company;

async function insertAll(table: string, rows: Record<string, unknown>[]): Promise<{ id: string }[]> {
  const created: { id: string }[] = [];
  for (let i = 0; i < rows.length; i += 500) {
    created.push(...(await must(admin.from(table).insert(rows.slice(i, i + 500)).select("id"))));
  }
  return created;
}

beforeAll(async () => {
  company = await createCompany("ads");
  const base = { account_id: company.accountId, user_id: company.ownerId };
  const [adAccount] = await insertAll("ad_accounts", [
    { account_id: company.accountId, platform: "meta", external_id: "act_1", name: "Anuncios", currency: "PEN" },
  ]);
  const campaigns = await insertAll(
    "ad_campaigns",
    Array.from({ length: 4 }, (_, i) => ({
      account_id: company.accountId, ad_account_id: adAccount.id, external_id: `c${i}`, name: `Campaña ${i}`, currency: "PEN",
    })),
  );
  // 4 campañas x 300 días = 1.200 filas de métricas.
  const days = Array.from({ length: 300 }, (_, i) => new Date(Date.UTC(2026, 0, 2 + i)).toISOString().slice(0, 10));
  await insertAll(
    "ad_metrics_daily",
    campaigns.flatMap((c) =>
      days.map((date) => ({ account_id: company.accountId, campaign_id: c.id, date, spend: 1, impressions: 1, clicks: 1, currency: "PEN" })),
    ),
  );
  const contacts = await insertAll(
    "contacts",
    Array.from({ length: CONTACTS }, (_, i) => ({
      ...base, phone: `51963${String(i).padStart(6, "0")}`, name: "Cliente", source_campaign_id: "c0", created_at: "2026-06-01T12:00:00Z",
    })),
  );
  const pipeline = await must(admin.from("pipelines").insert({ ...base, name: "Ventas" }).select("id").single());
  const stage = await must(
    admin.from("pipeline_stages").insert({ pipeline_id: pipeline.id, name: "Cierre", position: 0 }).select("id").single(),
  );
  const deals = await insertAll(
    "deals",
    contacts.map((c) => ({ ...base, pipeline_id: pipeline.id, stage_id: stage.id, contact_id: c.id, title: "Venta", value: 2, currency: "PEN", status: "won" })),
  );
  // La base fija `closed_at` al marcar la venta; aquí se lleva dentro del rango.
  for (let i = 0; i < deals.length; i += 100) {
    await must(admin.from("deals").update({ closed_at: "2026-06-02T12:00:00Z" }).in("id", deals.slice(i, i + 100).map((d) => d.id)).select("id"));
  }
}, 120_000);
afterAll(() => dropCompany(company));

test("Anuncios suma todos los contactos, ventas y días de cada campaña", async () => {
  const { campaigns } = await loadCampaigns(
    company.members.agent.client,
    { since: new Date("2026-01-01T12:00:00Z"), until: new Date("2026-12-01T12:00:00Z") },
  );
  expect(campaigns).toHaveLength(4);
  expect(campaigns.map((c) => c.spend)).toEqual(Array(4).fill([{ currency: "PEN", value: 300 }]));
  expect(campaigns[0]).toMatchObject({
    // Meta no informó de conversaciones: «no se sabe», que no es cero.
    messagingStarted: null, platform: "meta", leads: CONTACTS, dealsWon: CONTACTS, revenue: [{ currency: "PEN", value: CONTACTS * 2 }],
    costPerLead: 300 / CONTACTS, roi: (CONTACTS * 2 - 300) / 300, roiComparable: true,
  });
  // Sin ventas, el gasto es una pérdida; sin contactos no hay costo por contacto.
  expect(campaigns[1]).toMatchObject({ leads: 0, costPerLead: null, revenue: [], roi: -1 });
});

test("El rango va por días de la empresa, y las ventas en otra moneda se muestran aparte (COV-010)", async () => {
  const db = company.members.agent.client;
  // El 2 de enero a las 02:00 UTC todavía es día 1 en Lima.
  const range = { since: new Date("2026-01-01T12:00:00Z"), until: new Date("2026-01-03T02:00:00Z") };
  expect((await loadCampaigns(db, range)).campaigns[0].spend).toEqual([{ currency: "PEN", value: 1 }]);

  const [sale] = await must(admin.from("deals").select("id").eq("account_id", company.accountId).limit(1));
  await must(admin.from("deals").update({ value: 400_000, currency: "COP" }).eq("id", sale.id).select("id"));
  const { campaigns } = await loadCampaigns(db, { since: new Date("2026-01-01T12:00:00Z"), until: new Date("2026-12-01T12:00:00Z") });
  expect(campaigns[0]).toMatchObject({
    revenue: [{ currency: "COP", value: 400_000 }, { currency: "PEN", value: (CONTACTS - 1) * 2 }],
    roiComparable: false, roi: null, roas: null,
  });
});

test("Otra empresa no ve estas campañas", async () => {
  const other = await createCompany("ads-otra");
  try {
    const range = { since: new Date("2026-01-01T12:00:00Z"), until: new Date("2026-12-01T12:00:00Z") };
    expect(await loadCampaigns(other.members.owner.client, range)).toEqual({ campaigns: [], hasAdAccounts: false });
  } finally {
    await dropCompany(other);
  }
});
