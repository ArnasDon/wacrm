const PUSH_HOSTS = new Set([
  "fcm.googleapis.com",
  "updates.push.services.mozilla.com",
  "push.services.mozilla.com",
  "web.push.apple.com",
]);

/** Edge on Windows: each device gets its own subdomain, and it changes. */
const isPushHost = (host: string) => PUSH_HOSTS.has(host) || host.endsWith(".notify.windows.com");

export function isSupportedPushEndpoint(endpoint: string): boolean {
  try {
    const url = new URL(endpoint);
    return url.href === endpoint && url.protocol === "https:" && isPushHost(url.hostname) &&
      !url.port && !url.username && !url.password && !url.hash && url.pathname.length > 1;
  } catch {
    return false;
  }
}

function isPushKey(value: unknown, size: number): value is string {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]+$/.test(value) || value.length !== Math.ceil(size / 3 * 4)) return false;
  return Buffer.from(value, "base64url").toString("base64url") === value;
}

export function parsePushSubscription(value: unknown) {
  if (!value || typeof value !== "object") return null;
  const { endpoint, keys } = value as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  if (typeof endpoint !== "string" || endpoint.length > 2048 || !isSupportedPushEndpoint(endpoint)) return null;
  if (!isPushKey(keys?.p256dh, 65) || Buffer.from(keys.p256dh, "base64url")[0] !== 4 || !isPushKey(keys.auth, 16)) return null;
  return { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } };
}

export function webPushConfig() {
  const { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey, VAPID_SUBJECT: subject } = process.env;
  return publicKey && privateKey && subject ? { publicKey, privateKey, subject } : null;
}
