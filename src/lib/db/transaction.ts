import type { ClientSession } from 'mongoose';
import { connectDb } from './mongoose';

/**
 * Run `fn` inside a MongoDB multi-document transaction.
 * Requires a MongoDB replica set (Atlas or self-hosted RS / MongoMemoryReplSet in tests).
 * Guarantees session cleanup and propagates aborts/errors cleanly.
 */
export async function withTransaction<T>(
  fn: (session: ClientSession) => Promise<T>,
): Promise<T> {
  const mongooseInstance = await connectDb();
  const session = await mongooseInstance.startSession();
  try {
    let result!: T;
    await session.withTransaction(async () => {
      result = await fn(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}
