import { connectDb, disconnectDb } from '../src/lib/db/mongoose.ts';
import { ALL_MODELS } from '../src/lib/db/models/index.ts';

async function main(): Promise<void> {
  await connectDb();
  for (const model of ALL_MODELS) {
    await model.createCollection().catch(() => {});
    const dropped = await model.syncIndexes();
    console.log(
      `[db:indexes] ${model.collection.collectionName}: synced` +
        (dropped.length ? ` (dropped: ${dropped.join(', ')})` : ''),
    );
  }
}

main()
  .then(() => disconnectDb())
  .catch(async (err: unknown) => {
    console.error('[db:indexes] failed:', err);
    await disconnectDb().catch(() => {});
    process.exitCode = 1;
  });
