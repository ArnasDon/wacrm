import { isIP } from 'node:net';

/**
 * How many proxies stand between the visitor and the app. The default
 * fits Coolify: Traefik alone. Add one for each more (a CDN, a balancer);
 * 0 means the app is exposed directly.
 */
function trustedProxyHops(): number {
  const raw = process.env.TRUSTED_PROXY_HOPS?.trim() ?? '';
  return /^\d+$/.test(raw) ? Number(raw) : 1;
}

/**
 * Address of the visitor, for per-IP limits.
 *
 * Each proxy appends to `X-Forwarded-For` the address that connected to
 * it, so only the last entries — one per trusted proxy — are reliable.
 * Without a usable one every such request shares the same limit.
 */
export function getClientIp(request: Request): string {
  const hops = trustedProxyHops();
  if (hops === 0) return 'unknown';
  const forwarded = request.headers.get('x-forwarded-for')?.split(',') ?? [];
  const address = forwarded.at(-hops)?.trim() ?? '';
  return isIP(address) ? address : 'unknown';
}
