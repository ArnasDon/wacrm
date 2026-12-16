import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PUSH_DEVICE_SCOPE, revokeDevicePush } from "./device";

const endpoint = "https://web.push.apple.com/device";

describe("revokeDevicePush", () => {
  const storage = new Map<string, string>();
  const unsubscribe = vi.fn();
  const request = vi.fn();

  beforeEach(() => {
    storage.clear();
    storage.set(PUSH_DEVICE_SCOPE, "user:account");
    unsubscribe.mockResolvedValue(true);
    request.mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("navigator", {
      serviceWorker: { getRegistration: async () => ({ pushManager: { getSubscription: async () => ({ endpoint, unsubscribe }) } }) },
    });
    vi.stubGlobal("window", { PushManager: class {}, Notification: class {} });
    vi.stubGlobal("localStorage", { removeItem: (key: string) => storage.delete(key) });
    vi.stubGlobal("fetch", request);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("removes the server row and the browser subscription", async () => {
    await revokeDevicePush();
    expect(request).toHaveBeenCalledWith("/api/push", expect.objectContaining({ method: "DELETE", body: JSON.stringify({ endpoint }) }));
    expect(unsubscribe).toHaveBeenCalledOnce();
    expect(storage.has(PUSH_DEVICE_SCOPE)).toBe(false);
  });

  it("still silences the device when the session is already gone", async () => {
    request.mockResolvedValue(new Response(null, { status: 401 }));
    await revokeDevicePush();
    expect(storage.has(PUSH_DEVICE_SCOPE)).toBe(false);
  });

  it("keeps the device marked as subscribed when nothing could be removed", async () => {
    request.mockRejectedValue(new Error("offline"));
    unsubscribe.mockResolvedValue(false);
    await expect(revokeDevicePush()).rejects.toThrow();
    expect(storage.has(PUSH_DEVICE_SCOPE)).toBe(true);
  });
});
