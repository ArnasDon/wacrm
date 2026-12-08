/**
 * Client-side persistent media cache backed by IndexedDB.
 *
 * Inbound WhatsApp media is proxied through `/api/whatsapp/media/<mediaId>`
 * rather than stored in Supabase Storage. Caching the downloaded `Blob` in
 * IndexedDB keeps images persisted locally on the user's machine across
 * reloads without consuming Supabase Storage or `window.localStorage` quota
 * (which is small and shared with Supabase auth tokens).
 */

const DB_NAME = "wacrm-local-media";
const DB_VERSION = 1;
const STORE_NAME = "media";

interface CachedMediaRecord {
  key: string;
  blob: Blob;
  cachedAt: number;
}

let dbInstance: IDBDatabase | null = null;
let openingPromise: Promise<IDBDatabase | null> | null = null;
const inFlightFetches = new Map<string, Promise<Blob>>();

function openMediaDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") {
    return Promise.resolve(null);
  }
  if (dbInstance) {
    return Promise.resolve(dbInstance);
  }
  if (openingPromise) {
    return openingPromise;
  }

  openingPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "key" });
        }
      };

      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          if (dbInstance === db) dbInstance = null;
        };
        dbInstance = db;
        openingPromise = null;
        resolve(db);
      };

      request.onerror = () => {
        openingPromise = null;
        resolve(null);
      };

      request.onblocked = () => {
        openingPromise = null;
        resolve(null);
      };
    } catch {
      openingPromise = null;
      resolve(null);
    }
  });

  return openingPromise;
}

/** Read a cached media Blob from IndexedDB, or `null` on miss/unavailable. */
export async function getCachedMedia(key: string): Promise<Blob | null> {
  const db = await openMediaDb();
  if (!db) return null;

  return new Promise<Blob | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);

      req.onsuccess = () => {
        const record = req.result as CachedMediaRecord | undefined;
        resolve(record?.blob ?? null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/** Persist a media Blob in IndexedDB (best-effort; ignores quota/IDB errors). */
export async function putCachedMedia(key: string, blob: Blob): Promise<void> {
  const db = await openMediaDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      const record: CachedMediaRecord = {
        key,
        blob,
        cachedAt: Date.now(),
      };
      store.put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

/**
 * Return the locally cached `Blob` for `url` if present, otherwise download it
 * once, store it in IndexedDB, and return it. Concurrent callers for the same
 * URL share a single network request.
 */
export async function getOrFetchLocalMedia(url: string): Promise<Blob> {
  const cached = await getCachedMedia(url);
  if (cached) {
    return cached;
  }

  const existing = inFlightFetches.get(url);
  if (existing) {
    return existing;
  }

  const task = (async () => {
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Failed to load media (${res.status})`);
    }
    const blob = await res.blob();
    if (blob.size > 0) {
      await putCachedMedia(url, blob);
    }
    return blob;
  })();

  inFlightFetches.set(url, task);
  try {
    return await task;
  } finally {
    inFlightFetches.delete(url);
  }
}
