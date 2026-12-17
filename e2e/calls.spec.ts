// WhatsApp calls against the real app, database and WebRTC stack. Only Meta is
// replaced: this file plays the customer's phone and signs the webhooks.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { loginAs } from "./support/auth";
import { activeBar, answerButton, setup, unix, webhook } from "./support/calls";
import { userByKey } from "./support/fixtures";
import { META_CALL_LOG } from "./support/meta-call-log.mjs";

// Playwright's WebKit has no synthetic microphone. `launchOptions` forces a new
// worker, so it can only be set for the whole file.
test.use({
  permissions: ["microphone"],
  launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] },
});
test.skip(({ browserName }) => browserName !== "chromium", "Needs Chromium's synthetic microphone");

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
