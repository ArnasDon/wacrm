// Los registros de una campaña no guardan teléfonos (PRIV-005).
import { afterAll, beforeAll, expect, test, vi } from "vitest";

import { createCompany, dropCompany, provider, type Company } from "@/test/db/harness";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => session.client }));

import { POST } from "./route";

let company: Company;
beforeAll(async () => {
  company = await createCompany("logs");
  session.client = company.members.owner.client;
});
afterAll(() => dropCompany(company));

test("un envío rechazado deja el motivo y su posición, no el teléfono", async () => {
  const phone = "51961220001";
  provider.reset();
  provider.meta = () =>
    Response.json({ error: { code: 131026, message: `Message undeliverable to ${phone}` } }, { status: 400 });
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});

  const response = await POST(
    new Request("http://localhost/api/whatsapp/broadcast", {
      method: "POST",
      body: JSON.stringify({ recipients: [{ phone }], template_name: "promo", template_language: "es" }),
    }),
  );

  // Quien lanza la campaña sí ve el detalle completo.
  expect((await response.json()).results).toMatchObject([{ phone, status: "failed" }]);
  const output = JSON.stringify(logged.mock.calls);
  expect(output).toContain("recipient 1 of 1");
  expect(output).toContain("undeliverable");
  expect(output).not.toContain(phone);
});
