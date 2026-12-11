import { accountMediaFolder, type MediaBucket } from "./media-ref";

export const STORAGE_LIST_PAGE_SIZE = 1000;
export const STORAGE_REMOVE_BATCH_SIZE = 100;

export interface StoragePrefix {
  bucket: MediaBucket;
  prefix: string;
}

export interface StorageObjectPath {
  bucket: MediaBucket;
  path: string;
}

interface StorageEntry {
  name: string;
  id: string | null;
}

interface StorageResult<T> {
  data: T | null;
  error: { message: string } | null;
}

export interface StorageBucketClient {
  list(
    path: string,
    options: {
      limit: number;
      offset: number;
      sortBy: { column: string; order: string };
    },
  ): Promise<StorageResult<StorageEntry[]>>;
  remove(paths: string[]): Promise<StorageResult<unknown>>;
}

export interface StorageClient {
  from(bucket: string): StorageBucketClient;
}

export class StorageOperationError extends Error {
  constructor(bucket: MediaBucket) {
    super(`storage operation failed in ${bucket}`);
    this.name = "StorageOperationError";
  }
}

export function accountMediaPrefixes(accountId: string): StoragePrefix[] {
  const folder = accountMediaFolder(accountId);
  return [
    { bucket: "chat-media", prefix: folder },
    { bucket: "flow-media", prefix: folder },
  ];
}

export function userMediaPrefixes(userId: string): StoragePrefix[] {
  return [
    { bucket: "avatars", prefix: userId },
    { bucket: "flow-media", prefix: userId },
  ];
}

function isFolder(entry: StorageEntry): boolean {
  return entry.id === null;
}

export async function* listObjectPaths(
  storage: StorageClient,
  { bucket, prefix }: StoragePrefix,
): AsyncGenerator<StorageObjectPath> {
  const folders = [prefix];
  while (folders.length > 0) {
    const folder = folders.pop();
    if (folder === undefined) break;
    for (let offset = 0; ; offset += STORAGE_LIST_PAGE_SIZE) {
      const { data, error } = await storage.from(bucket).list(folder, {
        limit: STORAGE_LIST_PAGE_SIZE,
        offset,
        sortBy: { column: "name", order: "asc" },
      });
      if (error) throw new StorageOperationError(bucket);
      const entries = data ?? [];
      for (const entry of entries) {
        const path = `${folder}/${entry.name}`;
        if (isFolder(entry)) folders.push(path);
        else yield { bucket, path };
      }
      if (entries.length < STORAGE_LIST_PAGE_SIZE) break;
    }
  }
}

export async function removeObjectsUnder(
  storage: StorageClient,
  target: StoragePrefix,
): Promise<number> {
  const paths: string[] = [];
  for await (const object of listObjectPaths(storage, target)) {
    paths.push(object.path);
  }
  for (let start = 0; start < paths.length; start += STORAGE_REMOVE_BATCH_SIZE) {
    const batch = paths.slice(start, start + STORAGE_REMOVE_BATCH_SIZE);
    const { error } = await storage.from(target.bucket).remove(batch);
    if (error) throw new StorageOperationError(target.bucket);
  }
  return paths.length;
}
