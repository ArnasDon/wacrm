import mongoose, { type Mongoose } from 'mongoose';

interface MongooseCache {
  conn: Mongoose | null;
  promise: Promise<Mongoose> | null;
  uri: string | null;
}

declare global {
  var __wacrmMongooseCache: MongooseCache | undefined;
}

const cache: MongooseCache = (globalThis.__wacrmMongooseCache ??= {
  conn: null,
  promise: null,
  uri: null,
});

/**
 * Cached Mongoose connection singleton (safe across Next.js HMR and serverless reuse).
 * Uses `bufferCommands: false` so queries fail fast instead of hanging when disconnected.
 */
export async function connectDb(uriOverride?: string): Promise<Mongoose> {
  if (
    cache.conn &&
    mongoose.connection.readyState === 1 &&
    (!uriOverride || cache.uri === uriOverride)
  ) {
    return cache.conn;
  }

  const uri = uriOverride ?? process.env.MONGODB_URI;
  if (!uri) {
    throw new Error('MONGODB_URI environment variable is required');
  }

  if (cache.promise && cache.uri === uri) {
    return cache.promise;
  }

  cache.uri = uri;
  cache.promise = mongoose
    .connect(uri, {
      bufferCommands: false,
      autoIndex: false, // Manage indexes explicitly via scripts/sync-indexes.mts
    })
    .then((instance) => {
      cache.conn = instance;
      return instance;
    })
    .catch((err) => {
      cache.promise = null;
      cache.conn = null;
      cache.uri = null;
      throw err;
    });

  return cache.promise;
}

export async function disconnectDb(): Promise<void> {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
  cache.conn = null;
  cache.promise = null;
  cache.uri = null;
}

export { mongoose };
