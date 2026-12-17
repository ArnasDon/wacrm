import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { AiStatus } from "@/lib/ai/status";
import en from "../../../messages/en.json";
import es from "../../../messages/es.json";
import ko from "../../../messages/ko.json";

vi.mock("@/hooks/use-workspace-permissions", () => ({ useWorkspacePermissions: () => ({ can: () => true }) }));
vi.mock("@/components/settings/ai-learning", () => ({ ProposeLearning: () => null }));

import { AiThreadBanner } from "./ai-thread-banner";

const REPLYING = es.Inbox.aiBanner.activeText;
const base: AiStatus = { state: "active", reason: null, source: null, automation: null, resumesAt: null, last: null };
const OUT_OF_OFFICE = { id: "a", name: "Fuera de horario" };

let fetchStatus: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchStatus = vi.fn();
  vi.stubGlobal("fetch", fetchStatus);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const ui = (props: Partial<React.ComponentProps<typeof AiThreadBanner>> = {}) => (
  <NextIntlClientProvider locale="es" messages={es} timeZone="America/Lima">
    <AiThreadBanner conversationId="c1" disabled={false} {...props} />
  </NextIntlClientProvider>
);
function show(status: Partial<AiStatus>, props?: Parameters<typeof ui>[0]) {
  fetchStatus.mockImplementation(async () => Response.json({ ...base, ...status }));
  return render(ui(props));
}

test("activa: lo dice solo cuando el servidor lo confirma", async () => {
  show({});
  expect(screen.queryByText(REPLYING)).toBeNull();
  expect(await screen.findByText(REPLYING)).toBeTruthy();
});

test("con una automatización activa dice cuál la detiene, y no que responde (PROD-001)", async () => {
  show({ state: "inhibited", reason: "automation_active", source: "automation", automation: OUT_OF_OFFICE });
  expect(await screen.findByText(/Fuera de horario/)).toBeTruthy();
  expect(screen.queryByText(REPLYING)).toBeNull();
  expect(screen.getByRole("link", { name: "Ver automatizaciones" }).getAttribute("href")).toBe("/automations");
});

test("si no se puede confirmar el estado, no afirma nada", async () => {
  fetchStatus.mockImplementation(async () => new Response(null, { status: 500 }));
  const { container } = render(ui());
  await waitFor(() => expect(fetchStatus).toHaveBeenCalled());
  await Promise.resolve();
  expect(container.textContent).toBe("");
});

test("apagada: no muestra nada", async () => {
  const { container } = show({ state: "off", reason: "disabled", source: "account" });
  await waitFor(() => expect(fetchStatus).toHaveBeenCalled());
  await Promise.resolve();
  expect(container.textContent).toBe("");
});

/** Only the clock: the timers stay real. */
const at = (iso: string) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(iso));
};

test("si vuelve otro día, dice cuál", async () => {
  at("2026-12-16T04:58:00Z"); // martes 15, 23:58 en Lima
  show({ state: "paused", reason: "inactive", source: "conversation", resumesAt: "2026-12-16T05:03:00Z" }, { disabled: true });
  expect((await screen.findByText(/Volverá a responder/)).textContent).toMatch(/a partir de: miércoles/);
});

test("en pausa por un fallo: motivo, causa, regreso y automatización", async () => {
  at("2026-12-15T15:00:00Z");
  show({
    state: "paused", reason: "technical", source: "conversation", automation: OUT_OF_OFFICE,
    resumesAt: new Date(Date.now() + 5 * 60_000).toISOString(),
    last: { outcome: "failed", reason: null, errorCode: "invalid_key", at: "2026-01-01T00:00:00Z" },
  }, { disabled: true, handoffSummary: "Fallo técnico durante la atención automática" });
  const detail = await screen.findByText(/rechazó la clave de IA/);
  expect(detail.textContent).toMatch(/Volverá a responder a partir de: \d/);
  expect(detail.textContent).toContain("«Fuera de horario» también detiene la IA");
  expect(detail.textContent).not.toContain("durante la atención automática");
});

test("en pausa por un flujo: conserva su nota", async () => {
  show({ state: "paused", reason: "needs_human", source: "conversation" }, { disabled: true, handoffSummary: "Quiere factura" });
  expect((await screen.findByText(/Quiere factura/)).textContent).toContain("Requiere revisión humana");
});

test("activa, pero el último mensaje quedó sin respuesta (OBS-001)", async () => {
  show({ last: { outcome: "rate_limited", reason: null, errorCode: null, at: "2026-01-01T00:00:00Z" } });
  expect(await screen.findByText(/demasiados mensajes en un minuto/)).toBeTruthy();
});

test("vuelve a preguntar cuando cambia la pausa", async () => {
  const { rerender } = show({});
  await screen.findByText(REPLYING);
  fetchStatus.mockImplementation(async () => Response.json({ ...base, state: "paused", reason: "manual", source: "conversation" }));
  rerender(ui({ disabled: true }));
  expect(await screen.findByText(/La detuvo una persona del equipo/)).toBeTruthy();
});

test("los tres idiomas tienen los mismos textos", () => {
  const keys = (value: object, prefix = ""): string[] => Object.entries(value).flatMap(([key, child]) =>
    typeof child === "object" ? keys(child, `${prefix}${key}.`) : [`${prefix}${key}`]);
  expect(keys(en.AiCommercial.status)).toEqual(keys(es.AiCommercial.status));
  expect(keys(ko.AiCommercial.status)).toEqual(keys(es.AiCommercial.status));
});
