import { getT } from "@/lib/i18n/translate";
import { mediaProxyUrl, type MediaBucket } from "./media-ref";

const t = getT("LibErrors");

/**
 * Shared media-upload helper for private buckets that use the
 * account-scoped path convention:
 *
 *   <bucket>/account-<account_id>/<timestamp>-<basename>.<ext>
 *
 * Uploads are proxied through `/api/media/upload`, which enforces
 * per-bucket size and MIME limits server-side and stores originals in
 * Cloudinary as `type: "authenticated"` assets.
 */

/** 16 MB — matches the historical bucket `file_size_limit` (migrations 016/020/023). */
export const MEDIA_MAX_BYTES = 16 * 1024 * 1024;

/**
 * Per-kind upload ceilings that mirror Meta's WhatsApp Cloud API caps so
 * a file that the bucket would accept (≤16 MB) but Meta would reject is
 * caught client-side BEFORE upload.
 */
export const MEDIA_MAX_BYTES_BY_KIND = {
  image: 5 * 1024 * 1024,
  video: 16 * 1024 * 1024,
  audio: 16 * 1024 * 1024,
  document: 16 * 1024 * 1024,
} as const;

export function buildMediaPath(
  accountId: string,
  fileName: string,
  now: number | null = Date.now(),
  subfolder?: string,
): string {
  const hasExt = /\.[^.]+$/.test(fileName);
  const ext = hasExt ? fileName.split(".").pop()!.toLowerCase() : "bin";
  const safeBase =
    fileName
      .replace(/\.[^.]+$/, "")
      .replace(/[^a-zA-Z0-9_-]+/g, "_")
      .slice(0, 40) || "file";
  const dir = subfolder
    ? `account-${accountId}/${subfolder}`
    : `account-${accountId}`;
  const stamp = now === null ? "" : `${now}-`;
  return `${dir}/${stamp}${safeBase}.${ext}`;
}

export interface UploadAccountMediaResult {
  mediaUrl: string;
  /** Storage object path (account-scoped or user-scoped for avatars). */
  path: string;
}

/**
 * Upload a file via `/api/media/upload`. Throws with a user-facing
 * message on auth / validation / upload failure.
 */
export async function uploadAccountMedia(
  bucket: MediaBucket,
  file: File,
): Promise<UploadAccountMediaResult> {
  const formData = new FormData();
  formData.append("bucket", bucket);
  formData.append("file", file);

  const res = await fetch("/api/media/upload", {
    method: "POST",
    body: formData,
  });

  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    if (res.status === 401) {
      throw new Error(t("upload.notSignedIn"));
    }
    throw new Error(body?.error || `Upload failed (HTTP ${res.status})`);
  }

  const data = (await res.json()) as { mediaUrl?: string; path: string };
  return {
    mediaUrl: data.mediaUrl ?? mediaProxyUrl(bucket, data.path),
    path: data.path,
  };
}

/**
 * Delete a previously-uploaded object via `DELETE /api/media/<bucket>/<path>`.
 * Best-effort: callers fire-and-forget and swallow errors.
 */
export async function deleteAccountMedia(
  bucket: string,
  path: string,
): Promise<void> {
  const encodedPath = path.split("/").map(encodeURIComponent).join("/");
  const res = await fetch(`/api/media/${encodeURIComponent(bucket)}/${encodedPath}`, {
    method: "DELETE",
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error || `Delete failed (HTTP ${res.status})`);
  }
}
