import { decrypt, encrypt, isLegacyFormat } from '../src/lib/whatsapp/encryption.ts';
import { disconnectDb } from '../src/lib/db/mongoose.ts';
import { reencryptAllSecrets } from '../src/lib/db/repositories/platform.repo.ts';

async function main(): Promise<number> {
  const dryRun = process.argv.includes('--dry-run');
  const results = await reencryptAllSecrets(
    isLegacyFormat,
    (value) => encrypt(decrypt(value)),
    dryRun,
  );

  console.log(dryRun ? 'Dry run: nothing was written.' : 'Re-encryption finished.');
  for (const row of results) {
    console.log(`${row.table}: scanned=${row.scanned}, ${dryRun ? 'wouldRotate' : 'rotated'}=${row.rotated}`);
  }
  return 0;
}

main()
  .then(async (code) => {
    await disconnectDb().catch(() => {});
    process.exitCode = code;
  })
  .catch(async (err: unknown) => {
    console.error(err instanceof Error ? `${err.name}: ${err.message}` : 'Re-encryption failed');
    await disconnectDb().catch(() => {});
    process.exitCode = 1;
  });
