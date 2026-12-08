import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface FakeRecord {
  key: string;
  blob: Blob;
  cachedAt: number;
}

function createFakeIndexedDB(initial: Map<string, FakeRecord> = new Map()) {
  const stores = new Set<string>();

  const makeRequest = <T>(run: () => T) => {
    const req: {
      result: T | undefined;
      onsuccess: (() => void) | null;
      onerror: (() => void) | null;
      onupgradeneeded?: (() => void) | null;
      onblocked?: (() => void) | null;
    } = {
      result: undefined,
      onsuccess: null,
      onerror: null,
    };
    queueMicrotask(() => {
      try {
        req.result = run();
        req.onsuccess?.();
      } catch {
        req.onerror?.();
      }
    });
    return req;
  };

  const fakeDb = {
    objectStoreNames: {
      contains: (name: string) => stores.has(name),
    },
    createObjectStore: (name: string) => {
      stores.add(name);
    },
    close: vi.fn(),
    onversionchange: null as (() => void) | null,
    transaction: () => {
      const tx: {
        oncomplete: (() => void) | null;
        onerror: (() => void) | null;
        onabort: (() => void) | null;
        objectStore: () => {
          get: (key: string) => ReturnType<typeof makeRequest<FakeRecord | undefined>>;
          put: (record: FakeRecord) => ReturnType<typeof makeRequest<string>>;
        };
      } = {
        oncomplete: null,
        onerror: null,
        onabort: null,
        objectStore: () => ({
          get: (key: string) => makeRequest(() => initial.get(key)),
          put: (record: FakeRecord) => {
            const req = makeRequest(() => {
              initial.set(record.key, record);
              queueMicrotask(() => tx.oncomplete?.());
              return record.key;
            });
            return req;
          },
        }),
      };
      return tx;
    },
  };

  return {
    storeMap: initial,
    indexedDB: {
      open: () => {
        const req: {
          result: typeof fakeDb;
          onsuccess: (() => void) | null;
          onerror: (() => void) | null;
          onupgradeneeded: (() => void) | null;
          onblocked: (() => void) | null;
        } = {
          result: fakeDb,
          onsuccess: null,
          onerror: null,
          onupgradeneeded: null,
          onblocked: null,
        };
        queueMicrotask(() => {
          req.onupgradeneeded?.();
          req.onsuccess?.();
        });
        return req;
      },
    },
  };
}

describe("local-media-cache", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("downloads on cache miss, persists to IndexedDB, and serves from cache on repeat opens", async () => {
    const fake = createFakeIndexedDB();
    vi.stubGlobal("indexedDB", fake.indexedDB);

    const payload = new Blob(["image-bytes"], { type: "image/png" });
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      blob: async () => payload,
    });
    vi.stubGlobal("fetch", fetchMock);

    const { getOrFetchLocalMedia } = await import("./local-media-cache");

    // First open downloads from network and caches locally
    const first = await getOrFetchLocalMedia("/api/whatsapp/media/123");
    expect(first).toBe(payload);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fake.storeMap.get("/api/whatsapp/media/123")?.blob).toBe(payload);

    // Second open reads directly from local storage without hitting network
    const second = await getOrFetchLocalMedia("/api/whatsapp/media/123");
    expect(second).toBe(payload);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("deduplicates concurrent fetches for the same media URL", async () => {
    const fake = createFakeIndexedDB();
    vi.stubGlobal("indexedDB", fake.indexedDB);

    const payload = new Blob(["shared-bytes"], { type: "image/jpeg" });
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      blob: async () => payload,
    });
    vi.stubGlobal("fetch", fetchMock);

    const { getOrFetchLocalMedia } = await import("./local-media-cache");

    const [a, b] = await Promise.all([
      getOrFetchLocalMedia("/api/whatsapp/media/456"),
      getOrFetchLocalMedia("/api/whatsapp/media/456"),
    ]);

    expect(a).toBe(payload);
    expect(b).toBe(payload);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not cache failed responses", async () => {
    const fake = createFakeIndexedDB();
    vi.stubGlobal("indexedDB", fake.indexedDB);

    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 404,
      blob: async () => new Blob(),
    });
    vi.stubGlobal("fetch", fetchMock);

    const { getOrFetchLocalMedia } = await import("./local-media-cache");

    await expect(
      getOrFetchLocalMedia("/api/whatsapp/media/missing"),
    ).rejects.toThrow("Failed to load media (404)");
    expect(fake.storeMap.size).toBe(0);
  });

  it("falls back to network fetch when IndexedDB is unavailable", async () => {
    vi.stubGlobal("indexedDB", undefined);

    const payload = new Blob(["fallback-bytes"], { type: "image/webp" });
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      blob: async () => payload,
    });
    vi.stubGlobal("fetch", fetchMock);

    const { getOrFetchLocalMedia } = await import("./local-media-cache");

    const res = await getOrFetchLocalMedia("/api/whatsapp/media/789");
    expect(res).toBe(payload);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
