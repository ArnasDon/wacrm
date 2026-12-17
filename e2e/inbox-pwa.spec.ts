import { createHmac, randomUUID } from "node:crypto";
import { test, expect, type Page } from "@playwright/test";
import { loginAs } from "./support/auth";
import { userByKey } from "./support/fixtures";
import { inboxFixture, providerFixture } from "./support/inbox";
import en from "../messages/en.json" with { type: "json" };
import es from "../messages/es.json" with { type: "json" };

test.use({ serviceWorkers: "allow" });

type Fixture = Awaited<ReturnType<typeof inboxFixture>>;

const button = (page: Page, name: RegExp) => page.getByRole("button", { name });
/** `Sidebar.navigation`, in either language. */
const sidebarName = new RegExp(`^(${en.Sidebar.navigation}|${es.Sidebar.navigation})$`);
const chatActions = /^(Conversation actions|Acciones de conversación)$/;
const aiAssistant = /^(AI assistant|Asistente IA)$/;

/** An account whose AI answers customers, with sends going to the test transport. */
async function withAi(fixture: Fixture) {
  const providers = await providerFixture(fixture);
  const { error } = await fixture.admin.from("ai_configs").update({ auto_reply_enabled: true }).eq("account_id", fixture.accountId);
  expect(error).toBeNull();
  return providers;
}

async function agent(fixture: Fixture, key = "acmeAgent") {
  const { data, error } = await fixture.admin.from("profiles").select("id, user_id, full_name").eq("email", userByKey(key).email).single();
  expect(error).toBeNull();
  return data!;
}

async function openChat(page: Page, fixture: Fixture) {
  await page.setViewportSize({ width: 390, height: 844 });
  await loginAs(page, "acmeAgent");
  await page.goto(`/inbox/${fixture.id}`);
  await expect(page.locator("textarea").first()).toBeEnabled();
}

async function sentByTeam(fixture: Fixture) {
  const { data, error } = await fixture.admin.from("messages").select("content_type, content_text").eq("conversation_id", fixture.id).neq("sender_type", "customer");
  expect(error).toBeNull();
  return data!;
}

test("the mobile shell opens real modules, installs with a private brand, and snoozes a real thread", async ({ page }) => {
  const fixture = await inboxFixture();
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await loginAs(page, "acmeAgent");
    await fixture.message();
    await page.goto("/inbox");
    await expect(page.getByRole("navigation", { name: /^(Navigation|Navegación)$/i })).toBeVisible();

    const manifestURL = await page.locator('link[rel="manifest"]').getAttribute("href");
    expect(manifestURL).toBe("/api/pwa/manifest");
    const manifest = await page.request.get(manifestURL!);
    expect(manifest.headers()["cache-control"]).toContain("no-store");
    expect(await manifest.json()).toMatchObject({ name: "Acme E2E", display: "standalone", start_url: "/inbox" });
    const icon = await page.request.get("/api/pwa/icon/192");
    expect(icon.status()).toBe(200);
    expect(icon.headers()["content-type"]).toContain("image/png");
    await expect.poll(() => page.evaluate(async () => Boolean(await navigator.serviceWorker.getRegistration("/")))).toBe(true);

    await page.getByRole("link", { name: /^(More|Más)$/ }).click();
    const main = page.getByRole("main");
    await expect(main.getByRole("heading", { name: "Acme E2E" })).toBeVisible();
    await expect(main.getByRole("link", { name: /^(Contacts|Contactos)$/ })).toBeVisible();
    await expect(main.getByRole("link", { name: /^(Pipelines|Embudos)$/ })).toBeVisible();
    // The closed desktop drawer stays out of the accessibility tree.
    await expect(page.getByRole("complementary", { name: sidebarName })).toHaveCount(0);
    await page.getByRole("link", { name: /^(Inbox|Bandeja)$/ }).click();
    await page.getByTestId("conversation-list").locator(`button[data-conversation-id="${fixture.id}"]`).click();
    await page.getByRole("button", { name: /^(Conversation actions|Acciones de conversación)$/ }).click();
    await page.getByRole("menuitem", { name: /^(Snooze conversation|Posponer conversación)$/ }).click();
    await page.getByRole("dialog").locator('input[type="datetime-local"]').fill("2099-01-02T12:00");
    await page.getByRole("button", { name: /^(Schedule|Programar)$/ }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const { data, error } = await fixture.admin.from("conversations")
      .select("status, snoozed_until").eq("id", fixture.id).single();
    expect(error).toBeNull();
    expect(data).toMatchObject({ status: "pending", snoozed_until: expect.stringContaining("2099-01-02") });
    const { error: dueError } = await fixture.admin.from("conversations")
      .update({ snoozed_until: new Date(Date.now() - 1000).toISOString() }).eq("id", fixture.id);
    expect(dueError).toBeNull();
    expect((await fixture.admin.rpc("reopen_due_conversations")).error).toBeNull();
    const reopened = await fixture.admin.from("conversations").select("status, snoozed_until").eq("id", fixture.id).single();
    expect(reopened.data).toEqual({ status: "open", snoozed_until: null });
  } finally {
    await fixture.cleanup();
  }
});

test("the strip and the sheet move a chat between the AI, a teammate and nobody", async ({ page }) => {
  const fixture = await inboxFixture();
  let providers: Awaited<ReturnType<typeof providerFixture>> | undefined;
  try {
    providers = await withAi(fixture);
    await fixture.message();
    const me = await agent(fixture);
    const teammate = await agent(fixture, "acmeAgentTwo");
    const state = async () => (await fixture.admin.from("conversations").select("assigned_agent_id, ai_autoreply_disabled").eq("id", fixture.id).single()).data;
    await openChat(page, fixture);

    await button(page, /^(Take control|Tomar control)$/).click();
    await expect.poll(state).toEqual({ assigned_agent_id: me.user_id, ai_autoreply_disabled: true });
    await expect(button(page, /^(Take control|Tomar control)$/)).toHaveCount(0);

    await button(page, /^(Me|Yo)$/).click();
    await page.getByRole("menuitemradio", { name: teammate.full_name }).click();
    await expect.poll(async () => (await state())?.assigned_agent_id).toBe(teammate.user_id);

    await button(page, chatActions).click();
    await page.getByRole("menuitem", { name: /^(Hand over to AI|Transferir a IA)$/ }).click();
    await expect.poll(state).toEqual({ assigned_agent_id: null, ai_autoreply_disabled: false });

    // "Unassigned" means nobody answers, so it has to pause the AI too.
    await button(page, aiAssistant).click();
    await expect(page.getByRole("menuitemradio", { name: aiAssistant })).toBeChecked();
    await page.getByRole("menuitemradio", { name: /^(Unassigned|Sin asignar)$/ }).click();
    await expect.poll(state).toEqual({ assigned_agent_id: null, ai_autoreply_disabled: true });
    await expect(button(page, /^(Unassigned|Sin asignar)$/)).toBeVisible();
  } finally {
    await providers?.cleanup();
    await fixture.cleanup();
  }
});

test("an internal note stays with the team and the message draft survives it", async ({ page }) => {
  const fixture = await inboxFixture();
  try {
    await fixture.message();
    await openChat(page, fixture);
    const input = page.locator("textarea").first();
    await input.fill("Borrador para el cliente");
    const sends: string[] = [];
    page.on("request", (request) => { if (request.url().includes("/api/whatsapp/send")) sends.push(request.url()); });

    await button(page, /^(Internal note|Nota interna)$/).click();
    await expect(input).toHaveValue("");
    await input.fill("Pide factura a nombre de su empresa");
    await button(page, /^(Save note|Guardar nota)$/).click();
    await expect(page.getByTestId("inline-note")).toContainText("Pide factura a nombre de su empresa");
    const { data } = await fixture.admin.from("contact_notes").select("note_text, account_id").eq("contact_id", fixture.contactId);
    expect(data).toEqual([{ note_text: "Pide factura a nombre de su empresa", account_id: fixture.accountId }]);

    await button(page, /(Switch to message|Cambiar a mensaje)$/).click();
    await expect(input).toHaveValue("Borrador para el cliente");
    expect(sends).toEqual([]);
    expect(await sentByTeam(fixture)).toEqual([]);
  } finally {
    await fixture.cleanup();
  }
});

test("the contact profile shows the sale and changes its stage by hand", async ({ page }) => {
  const fixture = await inboxFixture();
  const pipelineId = randomUUID();
  const stages = [randomUUID(), randomUUID()];
  const dealId = randomUUID();
  try {
    const { data: owner } = await fixture.admin.from("profiles").select("user_id").eq("email", userByKey("acmeOwner").email).single();
    for (const insert of [
      () => fixture.admin.from("pipelines").insert({ id: pipelineId, user_id: owner!.user_id, account_id: fixture.accountId, name: "Ventas E2E", created_at: "2020-01-01T00:00:00Z" }), // La primera que abre Embudos.
      () => fixture.admin.from("pipeline_stages").insert(stages.map((id, position) => ({ id, pipeline_id: pipelineId, name: ["Por cotizar", "Cotizado"][position], position }))),
      () => fixture.admin.from("deals").insert({ id: dealId, user_id: owner!.user_id, account_id: fixture.accountId, pipeline_id: pipelineId, stage_id: stages[0], contact_id: fixture.contactId, title: "Pedido E2E", value: 120 }),
    ]) expect((await insert()).error).toBeNull();
    const message = await fixture.message();
    await openChat(page, fixture);

    await button(page, /^(Contact|Contacto)$/).click();
    const profile = page.getByRole("dialog");
    await expect(profile.getByRole("heading", { name: fixture.name })).toBeVisible();
    await expect(profile.getByText(message.content_text).first()).toBeVisible();
    await expect(profile.getByRole("button", { name: /^(Assigned to|Asignado a)/ })).toContainText(/Unassigned|Sin asignar/);
    await expect(profile.getByRole("button", { name: /^(Conversation|Conversación)/ })).toContainText(/Open|Abierta/);
    await profile.getByRole("button", { name: /^(Stage|Etapa)/ }).click();
    await page.getByRole("menuitemradio", { name: "Cotizado" }).click();
    // It is the last stage: the app asks whether the sale was won.
    await button(page, /^(Leave it open|Leave open|Dejarlo abierto|Dejar abierto)$/).click();
    await expect(profile.getByRole("button", { name: /^(Stage|Etapa)/ })).toContainText("Cotizado");
    await expect.poll(async () => (await fixture.admin.from("deals").select("stage_id").eq("id", dealId).single()).data?.stage_id).toBe(stages[1]);
    await profile.getByRole("button", { name: /^(Send message|Enviar mensaje)$/ }).click();
    await expect(page.locator("textarea").first()).toBeFocused();

    await page.goto("/pipelines");
    const deal = page.getByRole("article").filter({ hasText: "Pedido E2E" });
    await deal.getByRole("button", { name: /^(Change stage|Cambiar etapa)$/ }).click();
    await page.getByRole("menuitemradio", { name: "Por cotizar" }).click();
    await expect.poll(async () => (await fixture.admin.from("deals").select("stage_id").eq("id", dealId).single()).data?.stage_id).toBe(stages[0]);
    await deal.getByRole("link", { name: /^(Open conversation|Abrir conversación)$/ }).click();
    await expect(page).toHaveURL(`/inbox/${fixture.id}`);
  } finally {
    await fixture.admin.from("deals").delete().eq("id", dealId);
    await fixture.admin.from("pipelines").delete().eq("id", pipelineId);
    await fixture.cleanup();
  }
});

test("a voice note can be cancelled, and is uploaded and sent when confirmed", async ({ page }) => {
  const fixture = await inboxFixture();
  let providers: Awaited<ReturnType<typeof providerFixture>> | undefined;
  const folder = `account-${fixture.accountId}`;
  const voiceFiles = async () => ((await fixture.admin.storage.from("chat-media").list(folder)).data ?? []).filter((file) => /voice-\d+\.ogg$/.test(file.name)).map((file) => `${folder}/${file.name}`);
  const before = new Set(await voiceFiles());
  try {
    providers = await providerFixture(fixture);
    await fixture.message();
    // A generated tone stands in for the microphone; recording, encoding,
    // upload and send are the app's own.
    // Patched on the prototype: WebKit can collect the navigator.mediaDevices
    // wrapper, and an override on the instance goes with it.
    await page.addInitScript(() => {
      MediaDevices.prototype.getUserMedia = async () => {
        const audio = new AudioContext();
        const tone = audio.createOscillator();
        const output = audio.createMediaStreamDestination();
        tone.connect(output);
        tone.start();
        return output.stream;
      };
    });
    await openChat(page, fixture);
    const record = button(page, /^(Voice note|Nota de voz)$/);
    await record.click();
    await expect(page.getByText(/0:01/)).toBeVisible();
    await button(page, /^(Cancel|Cancelar)$/).click();
    await expect(record).toBeVisible();
    expect((await voiceFiles()).filter((file) => !before.has(file))).toEqual([]);

    await record.click();
    await expect(page.getByText(/0:01/)).toBeVisible();
    await page.getByTitle(/^(Stop and attach|Detener y adjuntar|Stop & attach)$/).click();
    await expect(page.getByRole("main").locator("audio")).toBeVisible();
    await button(page, /^(Send|Enviar)$/).and(page.locator("[aria-label]")).click();
    await expect.poll(async () => (await sentByTeam(fixture)).map((row) => row.content_type)).toEqual(["audio"]);
  } finally {
    const created = (await voiceFiles()).filter((file) => !before.has(file));
    if (created.length) await fixture.admin.storage.from("chat-media").remove(created);
    await providers?.cleanup();
    await fixture.cleanup();
  }
});

test("a camera photo over the WhatsApp limit is reduced instead of refused", async ({ page }) => {
  const fixture = await inboxFixture();
  const folder = `account-${fixture.accountId}`;
  const photos = async () => ((await fixture.admin.storage.from("chat-media").list(folder, { limit: 1000 })).data ?? []).filter((file) => file.name.includes("big-photo"));
  try {
    await fixture.message();
    await openChat(page, fixture);
    // Noise does not compress, so this PNG is far above 5 MB.
    const image = await page.evaluate(async () => {
      const canvas = document.createElement("canvas");
      canvas.width = 2400; canvas.height = 1800;
      const context = canvas.getContext("2d")!;
      const pixels = context.createImageData(canvas.width, canvas.height);
      for (let i = 0; i < pixels.data.length; i++) pixels.data[i] = i % 4 === 3 ? 255 : Math.random() * 256;
      context.putImageData(pixels, 0, 0);
      return canvas.toDataURL("image/png").split(",")[1];
    });
    const buffer = Buffer.from(image, "base64");
    expect(buffer.length).toBeGreaterThan(6 * 1024 * 1024);
    await page.locator('input[type="file"][capture]').first().setInputFiles({ name: "big-photo.png", mimeType: "image/png", buffer });
    await expect.poll(async () => (await photos()).length).toBe(1);
    const [saved] = await photos();
    expect(saved.name).toMatch(/\.jpg$/);
    expect(saved.metadata?.size).toBeLessThanOrEqual(5 * 1024 * 1024);
  } finally {
    const left = await photos();
    if (left.length) await fixture.admin.storage.from("chat-media").remove(left.map((file) => `${folder}/${file.name}`));
    await fixture.cleanup();
  }
});

test("a refused microphone is explained and leaves the composer usable", async ({ page }) => {
  const fixture = await inboxFixture();
  try {
    await fixture.message();
    await page.addInitScript(() => {
      MediaDevices.prototype.getUserMedia = async () => { throw new DOMException("Permission denied", "NotAllowedError"); };
    });
    await openChat(page, fixture);
    await button(page, /^(Voice note|Nota de voz)$/).click();
    await expect(page.getByText(/The microphone is unavailable|El micrófono no está disponible/)).toBeVisible();
    await page.locator("textarea").first().fill("Sigo escribiendo");
    await expect(button(page, /^(Send|Enviar)$/).and(page.locator("[aria-label]"))).toBeEnabled();
  } finally {
    await fixture.cleanup();
  }
});

test("a signed customer message reopens a snoozed chat and leaves a pending one alone", async ({ page, request }) => {
  const fixture = await inboxFixture();
  let providers: Awaited<ReturnType<typeof providerFixture>> | undefined;
  try {
    providers = await providerFixture(fixture);
    const { encrypt } = await import("../src/lib/whatsapp/encryption");
    const secret = randomUUID();
    expect((await fixture.admin.from("whatsapp_config").update({ meta_app_secret_encrypted: encrypt(secret) }).eq("account_id", fixture.accountId)).error).toBeNull();
    const { data: config } = await fixture.admin.from("whatsapp_config").select("webhook_token, phone_number_id").eq("account_id", fixture.accountId).single();
    const { data: contact } = await fixture.admin.from("contacts").select("phone").eq("id", fixture.contactId).single();
    const status = async () => (await fixture.admin.from("conversations").select("status, snoozed_until").eq("id", fixture.id).single()).data;
    const receive = async (body: string) => {
      const from = contact!.phone.replace(/\D/g, "");
      const payload = JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: "e2e", changes: [{ field: "messages", value: {
        messaging_product: "whatsapp", metadata: { display_phone_number: "1", phone_number_id: config!.phone_number_id },
        contacts: [{ profile: { name: fixture.name }, wa_id: from }],
        messages: [{ id: `wamid.e2e.${randomUUID()}`, from, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body } }],
      } }] }] });
      const response = await request.post(`/api/whatsapp/webhook/${config!.webhook_token}`, {
        data: payload,
        headers: { "Content-Type": "application/json", "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(payload).digest("hex")}` },
      });
      expect(response.status()).toBe(200);
      await expect.poll(async () => (await fixture.admin.from("messages").select("id").eq("conversation_id", fixture.id).eq("content_text", body)).data?.length).toBe(1);
    };

    const until = new Date(Date.now() + 86_400_000).toISOString();
    expect((await fixture.admin.from("conversations").update({ status: "pending", snoozed_until: until }).eq("id", fixture.id)).error).toBeNull();
    await openChat(page, fixture);
    await expect(button(page, /^(Snoozed|Pospuestas?)$/)).toBeVisible();
    await receive("Ya tengo las medidas");
    await expect.poll(status).toEqual({ status: "open", snoozed_until: null });
    await expect(button(page, /^(Open|Abierta)$/)).toBeVisible();

    expect((await fixture.admin.from("conversations").update({ status: "pending" }).eq("id", fixture.id)).error).toBeNull();
    await receive("Otra consulta");
    expect(await status()).toEqual({ status: "pending", snoozed_until: null });
  } finally {
    await providers?.cleanup();
    await fixture.cleanup();
  }
});

test("notifications are marked read together, and signing out removes this device's push", async ({ page }) => {
  const fixture = await inboxFixture();
  const endpoint = `https://web.push.apple.com/e2e-${randomUUID()}`;
  try {
    const me = await agent(fixture);
    const rows = ["Uno", "Dos"].map((title) => ({ account_id: fixture.accountId, user_id: me.user_id, type: "task_due", conversation_id: fixture.id, title: `${title} ${fixture.name}` }));
    expect((await fixture.admin.from("notifications").insert(rows)).error).toBeNull();
    expect((await fixture.admin.from("web_push_subscriptions").insert({ endpoint, account_id: fixture.accountId, user_id: me.user_id, p256dh: "e2e", auth: "e2e" })).error).toBeNull();
    // Real push needs the vendor's service; only the browser's handle is simulated.
    await page.addInitScript(([url, scope]) => {
      localStorage.setItem("wacrm:push-device", scope);
      const subscription = { endpoint: url, unsubscribe: async () => { sessionStorage.setItem("e2e:unsubscribed", "1"); return true; } };
      const manager = { getSubscription: async () => (sessionStorage.getItem("e2e:unsubscribed") ? null : subscription) };
      Object.defineProperty(ServiceWorkerRegistration.prototype, "pushManager", { configurable: true, get: () => manager });
      for (const name of ["PushManager", "Notification"]) if (!(name in window)) Object.defineProperty(window, name, { value: class {} });
    }, [endpoint, `${me.user_id}:${fixture.accountId}`] as const);
    await page.setViewportSize({ width: 390, height: 844 });
    await loginAs(page, "acmeAgent");

    await page.goto("/notifications");
    await expect(page.getByText(`Uno ${fixture.name}`).locator("visible=true")).toBeVisible();
    await button(page, /^(Mark all read|Marcar leídas)$/).click();
    await expect.poll(async () => (await fixture.admin.from("notifications").select("id").eq("conversation_id", fixture.id).is("read_at", null)).data?.length).toBe(0);
    await expect(button(page, /^(Mark all read|Marcar leídas)$/)).toBeDisabled();

    await page.getByRole("navigation", { name: /^(Navigation|Navegación)$/ }).getByRole("link", { name: /^(More|Más)$/ }).click();
    await expect.poll(() => page.evaluate(async () => Boolean(await navigator.serviceWorker.getRegistration("/")))).toBe(true);
    expect((await fixture.admin.from("web_push_subscriptions").select("endpoint").eq("endpoint", endpoint)).data).toHaveLength(1);
    await page.getByRole("main").getByRole("button", { name: /^(Sign out|Cerrar sesión|Log out)$/i }).click();
    await page.waitForURL(/\/login/);
    expect((await fixture.admin.from("web_push_subscriptions").select("endpoint").eq("endpoint", endpoint)).data).toEqual([]);
    expect(await page.evaluate(() => sessionStorage.getItem("e2e:unsubscribed"))).toBe("1");
  } finally {
    await fixture.admin.from("web_push_subscriptions").delete().eq("endpoint", endpoint);
    await fixture.cleanup();
  }
});

test("the service worker caches static files only", async ({ page }) => {
  const fixture = await inboxFixture();
  try {
    await fixture.message();
    await openChat(page, fixture);
    // It takes over from the next navigation once it has been activated.
    await expect.poll(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistration("/"))?.active?.state)).toBe("activated");
    for (const path of ["/contacts", "/notifications", `/inbox/${fixture.id}`]) {
      await page.goto(path);
      await page.waitForLoadState("load");
    }
    await expect(page.locator("textarea").first()).toBeEnabled();
    expect(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
    const cached = await page.evaluate(async () => {
      const paths: string[] = [];
      for (const name of await caches.keys()) for (const request of await (await caches.open(name)).keys()) paths.push(new URL(request.url).pathname);
      return paths;
    });
    expect(cached.filter((path) => !/^\/_next\/static\/.+\.(js|css|woff2)$/.test(path))).toEqual([]);
    // Only the production build serves immutable assets worth caching.
    if (process.env.E2E_PROD === "1") expect(cached.length).toBeGreaterThan(0);
  } finally {
    await fixture.cleanup();
  }
});

test("the composer stays above the keyboard and the sheets stay inside a short screen", async ({ page }) => {
  const fixture = await inboxFixture();
  try {
    await fixture.message();
    await openChat(page, fixture);
    // A keyboard that resizes the content, as Android does.
    await page.setViewportSize({ width: 390, height: 420 });
    // The layout follows the visual viewport in the next frame.
    await expect.poll(async () => {
      const composer = (await page.locator("textarea").first().boundingBox())!;
      return composer.y + composer.height;
    }, { timeout: 3000 }).toBeLessThanOrEqual(420);
    await button(page, chatActions).click();
    const menu = page.getByRole("menu");
    await expect(menu).toBeVisible();
    await expect.poll(async () => { const box = (await menu.boundingBox())!; return box.y >= 0 && box.y + box.height <= 421; }).toBe(true);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  } finally {
    await fixture.cleanup();
  }
});
