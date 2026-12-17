// A ringing call without audio: what does not depend on a microphone, so it runs
// in every browser. `calls.spec.ts` covers the rest in Chromium.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { loginAs } from "./support/auth";
import { answerButton, declineButton, setup, unix, webhook } from "./support/calls";
import { META_CALL_LOG } from "./support/meta-call-log.mjs";

/** A minimal offer. Ringing and declining never read it, so no microphone is needed. */
const SILENT_OFFER = ["v=0", "o=- 1 1 IN IP4 127.0.0.1", "s=-", "t=0 0", "m=audio 9 UDP/TLS/RTP/SAVPF 111", "c=IN IP4 0.0.0.0", "a=rtpmap:111 opus/48000/2", ""].join("\r\n");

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
