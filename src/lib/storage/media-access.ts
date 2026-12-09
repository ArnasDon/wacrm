import { supabaseAdmin } from "@/lib/flows/admin-client";
import { getT } from "@/lib/i18n/translate";
import { parseMediaUrl, type MediaBucket, type MediaOwner } from "./media-ref";

const t = getT("LibErrors");

export const UI_MEDIA_URL_TTL_SECONDS = 15 * 60;
export const META_MEDIA_URL_TTL_SECONDS = 24 * 60 * 60;

export interface MediaAccessDeps {
  accountIdForUser(userId: string): Promise<string | null>;
  signObject(bucket: MediaBucket, path: string, ttlSeconds: number): Promise<string | null>;
  now(): number;
}

export class MediaAccessError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MediaAccessError";
  }
}

export const adminMediaAccessDeps: MediaAccessDeps = {
  async accountIdForUser(userId) {
    const { data, error } = await supabaseAdmin()
      .from("profiles")
      .select("account_id")
      .eq("user_id", userId)
      .maybeSingle();
    if (error || !data?.account_id) return null;
    return data.account_id as string;
  },
  async signObject(bucket, path, ttlSeconds) {
    const { data, error } = await supabaseAdmin()
      .storage.from(bucket)
      .createSignedUrl(path, ttlSeconds);
    if (error || !data?.signedUrl) return null;
    return data.signedUrl;
  },
  now: () => Date.now(),
};

export async function accountOwnsMedia(
  owner: MediaOwner,
  accountId: string,
  deps: Pick<MediaAccessDeps, "accountIdForUser"> = adminMediaAccessDeps,
): Promise<boolean> {
  const wanted = accountId.toLowerCase();
  if (owner.kind === "account") return owner.id === wanted;
  const ownerAccount = await deps.accountIdForUser(owner.id);
  return !!ownerAccount && ownerAccount.toLowerCase() === wanted;
}

const SIGNED_CACHE_LIMIT = 500;
const signedForMeta = new Map<string, { url: string; expiresAt: number }>();

export function __resetSignedMediaCache(): void {
  signedForMeta.clear();
}

export async function resolveMetaMediaLink(
  link: string,
  accountId: string,
  deps: MediaAccessDeps = adminMediaAccessDeps,
): Promise<string> {
  const ref = parseMediaUrl(link);
  if (!ref) return link;
  if (!(await accountOwnsMedia(ref.owner, accountId, deps))) {
    throw new MediaAccessError(t("media.foreignObject"));
  }
  const key = `${ref.bucket}/${ref.path}`;
  const now = deps.now();
  const cached = signedForMeta.get(key);
  if (cached && cached.expiresAt - now > (META_MEDIA_URL_TTL_SECONDS * 1000) / 2) {
    return cached.url;
  }
  const signed = await deps.signObject(ref.bucket, ref.path, META_MEDIA_URL_TTL_SECONDS);
  if (!signed) throw new MediaAccessError(t("media.signFailed"));
  signedForMeta.delete(key);
  signedForMeta.set(key, { url: signed, expiresAt: now + META_MEDIA_URL_TTL_SECONDS * 1000 });
  while (signedForMeta.size > SIGNED_CACHE_LIMIT) {
    signedForMeta.delete(signedForMeta.keys().next().value!);
  }
  return signed;
}
