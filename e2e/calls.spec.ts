// WhatsApp calls against the real app, database and WebRTC stack. Only Meta is
// replaced: this file plays the customer's phone and signs the webhooks.
import { createHmac, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { loginAs } from "./support/auth";
import { userByKey } from "./support/fixtures";
import { inboxFixture, providerFixture } from "./support/inbox";
import { META_CALL_LOG } from "./support/meta-call-log.mjs";

const LINE = "e2e-phone-number";

const answerButton = (page: Page) => page.getByRole("button", { name: /^(Answer|Contestar)$/ });
const activeBar = (page: Page) => page.getByRole("button", { name: /^(Hang up|Hangup|Colgar|End)/i });
const declineButton = (page: Page) => page.getByRole("button", { name: /^(Decline|Rechazar)$/ });
const unix = () => String(Math.floor(Date.now() / 1000));

async function setup(options: { assigned?: string; prioritySeconds?: number; outbound?: boolean; phoneEnding?: string } = {}) {
  const fixture = await inboxFixture();
  const provider = await providerFixture(fixture);
  const { admin, accountId } = fixture;
  const phone = `569${String(Date.now()).slice(-6)}${options.phoneEnding ?? "11"}`;
  const user = async (key: string) => {
    const { data, error } = await admin.from("profiles").select("user_id").eq("email", userByKey(key).email).single();
    if (error) throw error;
    return data.user_id as string;
  };
  for (const operation of [
    admin.from("contacts").update({ phone: `+${phone}` }).eq("id", fixture.contactId),
    admin.from("conversations").update({ assigned_agent_id: options.assigned ? await user(options.assigned) : null }).eq("id", fixture.id),
    admin.from("ai_configs").update({ auto_reply_enabled: true }).eq("account_id", accountId),
    admin.from("call_workspace_settings").upsert({
      account_id: accountId, phone_number_id: LINE, distribution_enabled: true, outbound_enabled: options.outbound ?? false,
      priority_seconds: options.prioritySeconds ?? 15, timezone: "UTC", weekdays: [1, 2, 3, 4, 5, 6, 7], work_start: "00:00", work_end: "24:00",
    }),
  ]) {
    const { error } = await operation;
    if (error) throw error;
  }
  return {
    ...fixture, phone,
    async session(callId: string) {
      const { data, error } = await admin.from("call_sessions").select("*").eq("wa_call_id", callId).maybeSingle();
      if (error) throw error;
      return data;
    },
    async cleanup() {
      await admin.from("call_sessions").delete().eq("account_id", accountId);
      await admin.from("call_workspace_settings").delete().eq("account_id", accountId);
      await provider.cleanup();
      await fixture.cleanup();
    },
  };
}

async function webhook(page: Page, value: object) {
  const body = JSON.stringify({ entry: [{ id: "waba", changes: [{ field: "calls", value: {
    messaging_product: "whatsapp", metadata: { phone_number_id: LINE, display_phone_number: "15550000000" }, ...value,
  } }] }] });
  const signature = createHmac("sha256", process.env.META_APP_SECRET!).update(body).digest("hex");
  const response = await page.request.post("/api/whatsapp/webhook", {
    data: body, headers: { "content-type": "application/json", "x-hub-signature-256": `sha256=${signature}` },
  });
  expect(response.status()).toBe(200);
}

/**
 * Peak level of the remote audio over about a second and a half, on a scale to
 * 128. The synthetic microphone beeps once a second; silence stays near zero.
 */
function loudness(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const audio = [...document.querySelectorAll("audio")].find((item) => item.srcObject);
    if (!audio || audio.paused) return 0;
    const context = new AudioContext();
    await context.resume();
    const analyser = context.createAnalyser();
    context.createMediaStreamSource(audio.srcObject as MediaStream).connect(analyser);
    const samples = new Uint8Array(analyser.fftSize);
    let peak = 0;
    for (let i = 0; i < 60; i++) {
      await new Promise((resolve) => setTimeout(resolve, 25));
      analyser.getByteTimeDomainData(samples);
      peak = Math.max(peak, ...samples.map((value) => Math.abs(value - 128)));
    }
    await context.close();
    return peak;
  });
}

/** The customer's phone: a second WebRTC endpoint with its own microphone. */
async function customerPhone(browser: Browser, baseURL: string) {
  const context = await browser.newContext({ baseURL, permissions: ["microphone"] });
  const page = await context.newPage();
  await page.goto("/login");
  await page.evaluate(async () => {
    const pc = new RTCPeerConnection();
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((track) => pc.addTrack(track, stream));
    pc.ontrack = (event) => {
      const audio = document.createElement("audio");
      audio.srcObject = event.streams[0];
      audio.muted = true;
      document.body.append(audio);
      void audio.play();
    };
    Object.assign(window, { phone: pc });
  });
  const local = (remoteOffer?: string) => page.evaluate(async (offer) => {
    const pc = (window as unknown as { phone: RTCPeerConnection }).phone;
    if (offer) await pc.setRemoteDescription({ type: "offer", sdp: offer });
    await pc.setLocalDescription();
    if (pc.iceGatheringState !== "complete") {
      await new Promise<void>((resolve) => pc.addEventListener("icegatheringstatechange", () => { if (pc.iceGatheringState === "complete") resolve(); }));
    }
    return pc.localDescription!.sdp;
  }, remoteOffer);
  return {
    offer: () => local(),
    answer: (offer: string) => local(offer),
    connect: (answer: string) => page.evaluate((sdp) =>
      (window as unknown as { phone: RTCPeerConnection }).phone.setRemoteDescription({ type: "answer", sdp }), answer),
    state: () => page.evaluate(() => (window as unknown as { phone: RTCPeerConnection }).phone.connectionState),
    heard: () => loudness(page),
    close: () => context.close(),
  };
}

async function agentPage(browser: Browser, baseURL: string, key: string) {
  const context = await browser.newContext({ baseURL, permissions: ["microphone"] });
  const page = await context.newPage();
  await loginAs(page, key);
  await page.goto("/inbox");
  return page;
}

/** A minimal offer. Ringing and declining never read it, so no microphone is needed. */
const SILENT_OFFER = ["v=0", "o=- 1 1 IN IP4 127.0.0.1", "s=-", "t=0 0", "m=audio 9 UDP/TLS/RTP/SAVPF 111", "c=IN IP4 0.0.0.0", "a=rtpmap:111 opus/48000/2", ""].join("\r\n");

// Playwright's WebKit has no synthetic microphone, so audio is only exercised in
// Chromium (below). What does not depend on audio runs in every project, iPhone included.
test("a ringing call can be declined and is closed, in every browser", async ({ page }) => {
  const call = `wacid.${randomUUID()}`;
  const fixture = await setup();
  try {
    await loginAs(page, "acmeAgent");
    await page.goto("/inbox");
    await webhook(page, { calls: [{ id: call, from: fixture.phone, event: "connect", timestamp: unix(), direction: "USER_INITIATED",
      session: { sdp_type: "offer", sdp: SILENT_OFFER } }] });
    await expect(answerButton(page)).toBeVisible({ timeout: 8000 });

    await declineButton(page).click();
    await expect(answerButton(page)).toHaveCount(0);
    await expect.poll(async () => (await fixture.session(call))?.status).toBe("rejected");
    expect((await fixture.session(call)).ended_at).not.toBeNull();
    // Meta was told, once.
    const told = readFileSync(META_CALL_LOG, "utf8").trim().split("\n").map((line) => JSON.parse(line))
      .filter((entry) => entry.action === "reject" && entry.call_id === call);
    expect(told).toHaveLength(1);
  } finally {
    await fixture.cleanup();
  }
});

test.describe("with real audio", () => {
  test.use({
    permissions: ["microphone"],
    launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] },
  });
  test.skip(({ browserName }) => browserName !== "chromium", "Needs Chromium's synthetic microphone");

  test("two agents race for one call; the winner has audio both ways and the history has one entry", async ({ browser, baseURL }) => {
    const call = `wacid.${randomUUID()}`;
    const fixture = await setup();
    const [first, second, customer] = await Promise.all([
      agentPage(browser, baseURL!, "acmeAgent"), agentPage(browser, baseURL!, "acmeAgentTwo"), customerPhone(browser, baseURL!),
    ]);
    try {
      const connect = { calls: [{ id: call, from: fixture.phone, to: "15550000000", event: "connect", timestamp: unix(), direction: "USER_INITIATED",
        session: { sdp_type: "offer", sdp: await customer.offer() } }] };
      await webhook(first, connect);
      await webhook(first, connect);
      await expect(answerButton(first)).toBeVisible();
      await expect(answerButton(second)).toBeVisible();

      await Promise.all([answerButton(first).click(), answerButton(second).click()]);
      await expect.poll(async () => (await fixture.session(call))?.answer_sdp?.length ?? 0).toBeGreaterThan(0);
      const claimed = await fixture.session(call);
      await customer.connect(claimed.answer_sdp);
      await expect.poll(async () => (await fixture.session(call)).status).toBe("connected");
      const { data: winner } = await fixture.admin.from("profiles").select("email").eq("user_id", claimed.answered_by).single();
      const [inCall, other] = winner!.email === userByKey("acmeAgent").email ? [first, second] : [second, first];
      await expect(activeBar(inCall)).toBeVisible();
      await expect(activeBar(other)).toHaveCount(0);
      await expect(answerButton(other)).toHaveCount(0);

      await expect.poll(customer.heard, { message: "the customer hears the agent" }).toBeGreaterThan(5);
      await expect.poll(() => loudness(inCall), { message: "the agent hears the customer" }).toBeGreaterThan(5);

      await activeBar(inCall).click();
      await expect(activeBar(inCall)).toHaveCount(0);
      const end = { calls: [{ id: call, from: fixture.phone, event: "terminate", direction: "USER_INITIATED", status: "COMPLETED",
        timestamp: unix(), start_time: String(Number(unix()) - 9), end_time: unix(), duration: 9 }] };
      await webhook(first, end);
      await webhook(first, end);
      await expect.poll(async () => (await fixture.session(call)).outcome).toBe("accepted");
      const { data: history } = await fixture.admin.from("messages").select("call_outcome, call_duration_seconds").eq("message_id", call);
      expect(history).toEqual([{ call_outcome: "accepted", call_duration_seconds: 9 }]);
      const { count } = await fixture.admin.from("contact_tasks").select("*", { count: "exact", head: true }).eq("contact_id", fixture.contactId);
      expect(count).toBe(0);
    } finally {
      await customer.close();
      await first.context().close();
      await second.context().close();
      await fixture.cleanup();
    }
  });

  test("the assigned agent rings first, then the team; a missed call leaves one task and one WhatsApp follow-up", async ({ browser, baseURL }) => {
    const call = `wacid.${randomUUID()}`;
    const fixture = await setup({ assigned: "acmeAgent", prioritySeconds: 10 });
    const [assigned, team, customer] = await Promise.all([
      agentPage(browser, baseURL!, "acmeAgent"), agentPage(browser, baseURL!, "acmeAgentTwo"), customerPhone(browser, baseURL!),
    ]);
    try {
      await webhook(assigned, { calls: [{ id: call, from: fixture.phone, event: "connect", timestamp: unix(), direction: "USER_INITIATED",
        session: { sdp_type: "offer", sdp: await customer.offer() } }] });
      // Within the window even if Realtime drops the event and the fallback finds it.
      await expect(answerButton(assigned)).toBeVisible({ timeout: 8000 });
      expect((await fixture.session(call)).ring_user_ids).toHaveLength(1);
      await expect(answerButton(team)).toHaveCount(0);
      await expect(answerButton(team)).toBeVisible({ timeout: 20_000 });
      await expect(answerButton(assigned)).toBeVisible();

      // Nobody answers. Meta reports COMPLETED without a duration, twice.
      await fixture.admin.from("conversations").update({ assigned_agent_id: null }).eq("id", fixture.id);
      const end = { calls: [{ id: call, from: fixture.phone, event: "terminate", direction: "USER_INITIATED", status: "COMPLETED", timestamp: unix() }] };
      await webhook(assigned, end);
      await webhook(assigned, end);
      await expect(answerButton(assigned)).toHaveCount(0);
      await expect(answerButton(team)).toHaveCount(0);
      const session = await fixture.session(call);
      expect(session.outcome).toBe("missed");
      const tasks = await fixture.admin.from("contact_tasks").select("title, due_at, completed_at").eq("call_session_id", session.id);
      expect(tasks.data).toHaveLength(1);
      expect(tasks.data![0].completed_at).toBeNull();
      await expect.poll(async () => (await fixture.admin.from("messages").select("id").eq("conversation_id", fixture.id).eq("sender_type", "bot")).data?.length).toBe(1);

      // A notification opened too late shows the result and no way to answer.
      await team.goto(`/inbox?call=${session.id}`);
      await expect(team.getByText(/^(Missed call|Llamada perdida)$/).first()).toBeVisible();
      await expect(answerButton(team)).toHaveCount(0);
    } finally {
      await customer.close();
      await assigned.context().close();
      await team.context().close();
      await fixture.cleanup();
    }
  });

  test("an outbound call opens the microphone only when the customer picks up", async ({ browser, baseURL }) => {
    const fixture = await setup({ outbound: true });
    const [agent, customer] = await Promise.all([agentPage(browser, baseURL!, "acmeAgent"), customerPhone(browser, baseURL!)]);
    try {
      await agent.goto(`/inbox/${fixture.id}`);
      await agent.getByRole("button", { name: /^(Call on WhatsApp|Llamar por WhatsApp)$/ }).click();
      await agent.getByRole("button", { name: /^(Call now|Llamar ahora)$/ }).click();
      const readRequest = () => {
        try {
          return readFileSync(META_CALL_LOG, "utf8").trim().split("\n").map((line) => JSON.parse(line))
            .findLast((entry) => entry.action === "connect" && entry.to === fixture.phone);
        } catch { return undefined; }
      };
      await expect.poll(() => Boolean(readRequest())).toBe(true);
      const request = readRequest();
      const answer = await customer.answer(request.session.sdp);
      const base = { id: request.id, to: fixture.phone, direction: "BUSINESS_INITIATED", biz_opaque_callback_data: request.biz_opaque_callback_data };
      await webhook(agent, { calls: [{ ...base, event: "connect", timestamp: unix(), session: { sdp_type: "answer", sdp: answer } }] });
      await expect.poll(customer.state).toBe("connected");
      await expect(agent.getByText(/^(Calling…|Llamando…)$/)).toBeVisible();
      expect(await customer.heard(), "nothing is transmitted while the phone rings").toBeLessThan(2);

      await webhook(agent, { statuses: [{ id: request.id, type: "call", status: "ACCEPTED", timestamp: unix(), recipient_id: fixture.phone }] });
      await expect(agent.getByText(/^00:0\d$/)).toBeVisible();
      await expect.poll(customer.heard).toBeGreaterThan(5);
      await webhook(agent, { calls: [{ ...base, event: "terminate", status: "COMPLETED", timestamp: unix(), end_time: unix(), duration: 4 }] });
      await expect(activeBar(agent)).toHaveCount(0);
      const { data } = await fixture.admin.from("messages").select("sender_type, call_outcome").eq("message_id", request.id);
      expect(data).toEqual([{ sender_type: "agent", call_outcome: "accepted" }]);
    } finally {
      await customer.close();
      await agent.context().close();
      await fixture.cleanup();
    }
  });

  test("without permission from the customer, nothing is dialled", async ({ browser, baseURL }) => {
    const fixture = await setup({ outbound: true, phoneEnding: "00" });
    const agent = await agentPage(browser, baseURL!, "acmeAgent");
    try {
      await agent.goto(`/inbox/${fixture.id}`);
      await agent.getByRole("button", { name: /^(Call on WhatsApp|Llamar por WhatsApp)$/ }).click();
      await agent.getByRole("button", { name: /^(Call now|Llamar ahora)$/ }).click();
      await expect(agent.getByText(/has not authorized calls|no ha autorizado llamadas/)).toBeVisible();
      const { count } = await fixture.admin.from("call_sessions").select("*", { count: "exact", head: true }).eq("account_id", fixture.accountId);
      expect(count).toBe(0);
    } finally {
      await agent.context().close();
      await fixture.cleanup();
    }
  });

  test("a call still rings, and stops, when Realtime is unavailable", async ({ browser, baseURL }) => {
    const call = `wacid.${randomUUID()}`;
    const fixture = await setup();
    const context = await browser.newContext({ baseURL, permissions: ["microphone"] });
    await context.routeWebSocket(/realtime/, () => { /* accepted, never answered */ });
    const agent = await context.newPage();
    const customer = await customerPhone(browser, baseURL!);
    try {
      await loginAs(agent, "acmeAgent");
      await agent.goto("/inbox");
      await expect(agent.getByTestId("conversation-list")).toBeVisible();
      await webhook(agent, { calls: [{ id: call, from: fixture.phone, event: "connect", timestamp: unix(), direction: "USER_INITIATED",
        session: { sdp_type: "offer", sdp: await customer.offer() } }] });
      await expect(answerButton(agent)).toBeVisible({ timeout: 8000 });
      await webhook(agent, { calls: [{ id: call, from: fixture.phone, event: "terminate", direction: "USER_INITIATED", status: "COMPLETED", timestamp: unix() }] });
      await expect(answerButton(agent)).toHaveCount(0, { timeout: 6000 });
    } finally {
      await customer.close();
      await context.close();
      await fixture.cleanup();
    }
  });
});
