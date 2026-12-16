import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const worker = readFileSync(new URL("../../../public/wacrm-sw.js", import.meta.url), "utf8");

function boot() {
  const handlers: Record<string, (event: object) => void> = {};
  const notify = vi.fn(() => Promise.resolve());
  const hit = new Response("file");
  runInNewContext(worker, {
    URL,
    self: {
      location: { origin: "https://crm.example" },
      registration: { showNotification: notify },
      addEventListener: (event: string, handler: (event: object) => void) => { handlers[event] = handler; },
    },
    caches: { open: async () => ({ match: async () => hit }) },
  });
  return { handlers, hit, notify };
}

describe("WACRM service worker", () => {
  it("never intercepts authenticated routes, downloads or cross-origin requests", () => {
    const { handlers } = boot();
    const respondWith = vi.fn();
    for (const path of ["/inbox", "/inbox?call=abc", "/api/tasks", "/login", "/_next/image", "https://another.example/_next/static/file.js"]) {
      handlers.fetch({ request: new Request(new URL(path, "https://crm.example")), respondWith });
    }
    expect(respondWith).not.toHaveBeenCalled();
  });

  it("handles same-origin immutable Next assets", async () => {
    const { handlers, hit } = boot();
    const respondWith = vi.fn();
    handlers.fetch({ request: new Request("https://crm.example/_next/static/chunks/hash.js"), respondWith });
    expect(await respondWith.mock.calls[0][0]).toBe(hit);
  });

  it("shows a generic call notice with an authenticated inbox path", () => {
    const { handlers, notify } = boot();
    const id = "b2ca3448-752a-4316-b2d5-c1a304647b58";
    const submit = (payload: object) => handlers.push({ data: { json: () => payload }, waitUntil: vi.fn() });
    submit({ kind: "call", callId: id, title: "Sensitive patient name", body: "Private details" });
    expect(notify).toHaveBeenCalledWith("Llamada entrante de WhatsApp", expect.objectContaining({
      body: "Abre WACRM para ver los detalles.",
      data: { target: `/inbox?call=${id}` },
    }));
    submit({ kind: "transfer", conversationId: "//malicious.invalid" });
    expect(notify).toHaveBeenLastCalledWith("Conversación transferida", expect.objectContaining({
      data: { target: "/inbox" },
    }));
  });
});
