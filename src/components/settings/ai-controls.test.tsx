import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import es from "../../../messages/es.json";

vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ user: { id: "u" }, accountId: "a", accountRole: "owner", isOwner: true, canEditSettings: true, loading: false, profileLoading: false }),
}));
vi.mock("@/hooks/use-workspace-permissions", () => ({ useWorkspacePermissions: () => ({ can: () => true, loading: false }) }));
vi.mock("@/hooks/use-can", () => ({ useCan: () => true }));

import { AiConfig } from "./ai-config";
import { AiKnowledgeCard } from "./ai-knowledge";

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(
    String(url).includes("knowledge")
      ? { documents: [{ id: "d1", title: "Horarios", updated_at: "2026-01-01T00:00:00Z" }] }
      : String(url).includes("summary")
        ? { ai: "ready", missing: 0, outdated: 0, minutes: 0, run: null }
        : { configured: false },
  )));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const show = (node: React.ReactNode) =>
  render(<NextIntlClientProvider locale="es" messages={es}>{node}</NextIntlClientProvider>);

/** Nombre accesible de cada control, por aria-label, etiqueta o texto. */
const unnamed = () => screen.getAllByRole("button").concat(screen.queryAllByRole("switch"), screen.queryAllByRole("combobox"))
  .filter((control) => !control.getAttribute("aria-label") && !control.getAttribute("aria-labelledby")
    && !control.textContent?.trim() && !(control as HTMLInputElement).labels?.length)
  .map((control) => control.outerHTML.slice(0, 120));

test("los controles de la IA tienen nombre (A11Y-009)", async () => {
  show(<AiConfig />);
  expect(await screen.findByRole("switch", { name: es.Settings.aiConfig.enableAssistant })).toBeTruthy();
  expect(screen.getByRole("switch", { name: es.Settings.aiConfig.autoReply })).toBeTruthy();
  expect(screen.getByRole("button", { name: es.AiCommercial.showKey })).toBeTruthy();
  expect(unnamed()).toEqual([]);
});

test("editar y eliminar dicen qué documento (A11Y-009)", async () => {
  show(<AiKnowledgeCard accountId="a" canEdit hasEmbeddingsKey={false} />);
  expect(await screen.findByRole("button", { name: "Editar «Horarios»" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Eliminar «Horarios»" })).toBeTruthy();
});
