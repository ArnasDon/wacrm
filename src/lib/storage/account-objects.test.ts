import { describe, expect, it } from "vitest";

import {
  listObjectPaths,
  removeObjectsUnder,
  STORAGE_LIST_PAGE_SIZE,
  STORAGE_REMOVE_BATCH_SIZE,
  StorageOperationError,
  type StorageClient,
} from "./account-objects";
import { createFakeSupabase, emptyFakeState } from "@/lib/account-data/fake-supabase.test-helper";

async function collect<T>(items: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of items) out.push(item);
  return out;
}

describe("listObjectPaths", () => {
  it("walks nested folders under the prefix only", async () => {
    const state = emptyFakeState();
    state.objects["chat-media"] = [
      "account-a/1.jpg",
      "account-a/inbound/2.pdf",
      "account-a/inbound/deep/3.ogg",
      "account-b/4.jpg",
      "account-ab/5.jpg",
    ];
    const { storage } = createFakeSupabase(state);
    const paths = await collect(listObjectPaths(storage, { bucket: "chat-media", prefix: "account-a" }));
    expect(paths.map((p) => p.path).sort()).toEqual([
      "account-a/1.jpg",
      "account-a/inbound/2.pdf",
      "account-a/inbound/deep/3.ogg",
    ]);
  });

  it("pages through folders with more entries than one page", async () => {
    const state = emptyFakeState();
    state.objects["flow-media"] = Array.from(
      { length: STORAGE_LIST_PAGE_SIZE + 5 },
      (_, i) => `account-a/${String(i).padStart(5, "0")}.png`,
    );
    const { storage } = createFakeSupabase(state);
    const paths = await collect(listObjectPaths(storage, { bucket: "flow-media", prefix: "account-a" }));
    expect(paths).toHaveLength(STORAGE_LIST_PAGE_SIZE + 5);
  });

  it("throws a typed error when listing fails", async () => {
    const storage: StorageClient = {
      from: () => ({
        list: async () => ({ data: null, error: { message: "denied" } }),
        remove: async () => ({ data: null, error: null }),
      }),
    };
    await expect(
      collect(listObjectPaths(storage, { bucket: "avatars", prefix: "user-a" })),
    ).rejects.toBeInstanceOf(StorageOperationError);
  });
});

describe("removeObjectsUnder", () => {
  it("removes every object under the prefix in batches and leaves other tenants alone", async () => {
    const state = emptyFakeState();
    const own = Array.from({ length: STORAGE_REMOVE_BATCH_SIZE * 2 + 1 }, (_, i) => `account-a/${i}.jpg`);
    state.objects["chat-media"] = [...own, "account-b/keep.jpg"];
    const { storage } = createFakeSupabase(state);
    const removed = await removeObjectsUnder(storage, { bucket: "chat-media", prefix: "account-a" });
    expect(removed).toBe(own.length);
    expect(state.objects["chat-media"]).toEqual(["account-b/keep.jpg"]);
  });
});
