import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const worker = readFileSync(new URL("../../../public/wacrm-sw.js", import.meta.url), "utf8");
const ORIGIN = "https://crm.example";

type Handler = (event: object) => void;
interface Options {
  search?: string;
  fetch?: () => Promise<Response>;
  /** Notice already on screen for the same chat. */
  shown?: object[];
  windows?: object[];
  caches?: string[];
}

function boot({ search = "", fetch, shown = [], windows = [], caches: names = [] }: Options = {}) {
  const handlers: Record<string, Handler> = {};
  const notify = vi.fn<(title: string, options: Record<string, unknown>) => Promise<void>>(() => Promise.resolve());
  const hit = new Response("file");
  const deleted: string[] = [];
  const openWindow = vi.fn(async () => {});
  runInNewContext(worker, {
    URL, URLSearchParams, Response, MessageChannel, setTimeout, clearTimeout, Date, fetch,
    self: {
      location: { origin: ORIGIN, search },
      registration: { showNotification: notify, getNotifications: async () => shown },
      addEventListener: (event: string, handler: Handler) => { handlers[event] = handler; },
    },
    clients: { claim: async () => {}, matchAll: async () => windows, openWindow },
    caches: {
      open: async () => ({ match: async () => hit }),
      keys: async () => names,
      delete: async (name: string) => deleted.push(name),
    },
  });
  /** Dispatch and wait for what the worker asked to wait for. */
  const run = async (name: string, event: object) => {
    const waits: Promise<unknown>[] = [];
    handlers[name]({ ...event, waitUntil: (wait: Promise<unknown>) => waits.push(wait) });
    await Promise.all(waits);
  };
  return { handlers, hit, notify, deleted, openWindow, run };
}

const chat = "b2ca3448-752a-4316-b2d5-c1a304647b58";

describe("WACRM service worker", () => {
  it("never intercepts authenticated routes, downloads or cross-origin requests", () => {
    const { handlers } = boot();
    const respondWith = vi.fn();
    for (const path of ["/inbox", "/inbox?call=abc", "/api/tasks", "/login", "/_next/image", "https://another.example/_next/static/file.js"]) {
      handlers.fetch({ request: new Request(new URL(path, ORIGIN)), respondWith });
    }
    // Opening a file of the API is a download, not a page.
    handlers.fetch({ request: { method: "GET", mode: "navigate", url: `${ORIGIN}/api/calls/transcript?export=1` }, respondWith });
    expect(respondWith).not.toHaveBeenCalled();
  });

  it("handles same-origin immutable Next assets", async () => {
    const { handlers, hit } = boot();
    const respondWith = vi.fn();
    handlers.fetch({ request: new Request(`${ORIGIN}/_next/static/chunks/hash.js`), respondWith });
    expect(await respondWith.mock.calls[0][0]).toBe(hit);
  });

  it("shows a page of its own when there is no connection, and only then (MOB-002)", async () => {
    const request = { method: "GET", mode: "navigate", url: `${ORIGIN}/inbox/${chat}` };
    const respondWith = vi.fn();
    const page = new Response("page");
    boot({ fetch: async () => page }).handlers.fetch({ request, respondWith });
    expect(await respondWith.mock.calls[0][0]).toBe(page);

    boot({ search: "?lang=es", fetch: () => Promise.reject(new TypeError("offline")) }).handlers.fetch({ request, respondWith });
    const offline: Response = await respondWith.mock.calls[1][0];
    expect(offline.status).toBe(503);
    const html = await offline.text();
    expect(html).toContain("Sin conexión");
    expect(html).toContain("Reintentar");
    expect(html).not.toContain(chat);
  });

  it("a new build drops the files of the previous ones (MOB-010)", async () => {
    const { run, deleted } = boot({ search: "?v=b3", caches: ["wacrm-static-v1", "wacrm-static-b2", "wacrm-static-b3", "other"] });
    await run("activate", {});
    expect(deleted).toEqual(["wacrm-static-v1", "wacrm-static-b2"]);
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

  it.each([
    ["the first message alerts", [], true],
    ["one in the same burst does not", [{ data: { alertedAt: Date.now() - 5_000 } }], false],
    ["a later one alerts again", [{ data: { alertedAt: Date.now() - 60_000 } }], true],
  ])("%s (COV-012)", async (_name, shown, renotify) => {
    const { run, notify } = boot({ shown });
    await run("push", { data: { json: () => ({ kind: "message", conversationId: chat }) } });
    expect(notify.mock.calls[0][1]).toMatchObject({ renotify, tag: `message:/inbox/${chat}`, data: { target: `/inbox/${chat}` } });
  });
});

describe("tapping a notice with the app open (MOB-010)", () => {
  const notification = { close: vi.fn(), data: { target: `/inbox/${chat}` } };
  const client = (answers: boolean) => ({
    url: `${ORIGIN}/contacts`,
    focus: vi.fn(async () => {}),
    navigate: vi.fn(async () => {}),
    postMessage: vi.fn((_message: object, [port]: MessagePort[]) => { if (answers) port.postMessage("ok"); port.close(); }),
  });

  it("uses that window, without reloading it", async () => {
    const open = client(true);
    const { run, openWindow } = boot({ windows: [open] });
    await run("notificationclick", { notification });
    expect(open.focus).toHaveBeenCalled();
    expect(open.postMessage.mock.calls[0][0]).toEqual({ type: "wacrm:open", target: `/inbox/${chat}` });
    expect(open.navigate).not.toHaveBeenCalled();
    expect(openWindow).not.toHaveBeenCalled();
  });

  it("navigates the window when its page does not answer", async () => {
    const open = client(false);
    await boot({ windows: [open] }).run("notificationclick", { notification });
    expect(open.navigate).toHaveBeenCalledWith(`${ORIGIN}/inbox/${chat}`);
  });

  it("opens one when there is none", async () => {
    const { run, openWindow } = boot();
    await run("notificationclick", { notification });
    expect(openWindow).toHaveBeenCalledWith(`${ORIGIN}/inbox/${chat}`);
  });
});
