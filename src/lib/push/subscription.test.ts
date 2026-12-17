import { describe, expect, it } from "vitest";
import { isSupportedPushEndpoint, parsePushSubscription } from "./subscription";

describe("push subscriptions", () => {
  const valid = {
    endpoint: "https://web.push.apple.com/example",
    keys: {
      p256dh: Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 3)]).toString("base64url"),
      auth: Buffer.alloc(16, 7).toString("base64url"),
    },
  };

  it("accepts production delivery hosts and valid unpadded public keys", () => {
    expect(parsePushSubscription(valid)).toEqual(valid);
    expect(isSupportedPushEndpoint("https://fcm.googleapis.com/fcm/send/token")).toBe(true);
    expect(isSupportedPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/token")).toBe(true);
  });

  it("accepts Edge on Windows, whose subdomain changes (COV-011)", () => {
    expect(isSupportedPushEndpoint("https://wns2-bl2p.notify.windows.com/w/?token=abc")).toBe(true);
    expect(isSupportedPushEndpoint("https://db5p.notify.windows.com/w/?token=abc")).toBe(true);
  });

  it.each([
    "https://notify.windows.com.evil.invalid/w/?token=abc",
    "https://evilnotify.windows.com/w/?token=abc",
    "https://fcm.googleapis.com.evil.invalid/token",
    "https://fcm.googleapis.com@localhost/token",
    "https://fcm.googleapis.com:444/token",
    "https://127.0.0.1/token",
    "https://[::1]/token",
    "http://fcm.googleapis.com/token",
    "https://web.push.apple.com/",
    "https://user:password@web.push.apple.com/token",
  ])("rejects endpoints outside the canonical push transport: %s", (endpoint) => {
    expect(isSupportedPushEndpoint(endpoint)).toBe(false);
  });

  it("rejects a corrupted device public key and a non-canonical auth token", () => {
    expect(parsePushSubscription({ ...valid, keys: { ...valid.keys, p256dh: "A".repeat(87) } })).toBeNull();
    expect(parsePushSubscription({ ...valid, keys: { ...valid.keys, auth: "A".repeat(22) + "==" } })).toBeNull();
  });
});
