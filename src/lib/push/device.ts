export const PUSH_DEVICE_SCOPE = "wacrm:push-device";

export function supportsPush() {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

export async function getDevicePush() {
  const registration = await navigator.serviceWorker.getRegistration("/");
  return registration?.pushManager?.getSubscription() ?? null;
}

export async function revokeDevicePush() {
  if (!supportsPush()) return;
  const device = await getDevicePush();
  if (!device) return;
  const [removed, unsubscribed] = await Promise.allSettled([
    fetch("/api/push", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint: device.endpoint }),
      signal: AbortSignal.timeout(3000),
    }),
    device.unsubscribe(),
  ]);
  if (removed.status === "fulfilled" && removed.value.ok || unsubscribed.status === "fulfilled" && unsubscribed.value) {
    localStorage.removeItem(PUSH_DEVICE_SCOPE);
    return;
  }
  throw new Error("Push subscription could not be removed");
}
