# Rotating the encryption key

wacrm stores WhatsApp access and verify tokens, AI provider keys and
outbound webhook signing secrets encrypted with AES-256-GCM. Nothing
changes for existing deployments: a single `ENCRYPTION_KEY` keeps
working exactly as before. This page is for when you want to replace
that key, for example after it may have leaked.

## How keys are chosen

| Variable | Meaning |
| --- | --- |
| `ENCRYPTION_KEY` | 64 hex characters. Always key id **1**. |
| `ENCRYPTION_KEYS` | Optional comma-separated `<id>:<64 hex>` list, e.g. `2:<hex>,1:<hex>`. Ids are positive integers; a `v` prefix (`v2:<hex>`) is also accepted. |

- The key with the **highest id** encrypts every new value. List order
  does not matter.
- Every listed key can still decrypt. Values on key 1 keep the
  original `<iv>:<ciphertext>:<tag>` format, so a deployment that never
  sets `ENCRYPTION_KEYS` writes exactly what older versions wrote.
  Keys 2 and up add a prefix: `v2:<iv>:<ciphertext>:<tag>`. Unprefixed
  values, and the older CBC `<iv>:<ciphertext>`, are read with key 1.
- Versions released before key rotation cannot read `v2:` values. Once
  you move to key 2, rolling back to such a version needs the database
  restored from before the move.
- If both variables are set, `ENCRYPTION_KEY` is added as key 1. If
  `ENCRYPTION_KEYS` also lists a key 1, the two must match or the app
  refuses to encrypt or decrypt.
- A malformed key, a duplicated id, or a value that needs a key you
  removed fails with an error that names the key id, never the key.

Generate a key with:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

## Rotation steps

1. **Add the new key.** Keep `ENCRYPTION_KEY` as it is and set
   `ENCRYPTION_KEYS=2:<new key>` in `.env.local` (or your host's
   environment settings). Restart the app. New saves now use key 2,
   and WhatsApp tokens move to key 2 on their own the next time they
   are used.
2. **Re-encrypt what is already stored.** The script needs Node 22.12
   or newer (it runs TypeScript through Node's type stripping) and
   stops with a message on older versions. From a checkout of the same
   version, with `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`
   and both key variables available (the script reads `.env.local`):

   ```bash
   npm run secrets:reencrypt -- --dry-run
   npm run secrets:reencrypt
   ```

   It walks `whatsapp_config`, `ai_configs` and `webhook_endpoints` in
   batches (`--batch-size=200` by default, up to 1000) and prints counts
   per table: scanned, already current, rotated, failed, and conflicts
   (a value that changed while the script ran; the newer value is kept,
   so run it again). It never prints secrets or ciphertext. A failed
   value is listed by table, row id and column, and the script exits
   with code 1; that row cannot be decrypted with any configured key and
   needs to be saved again in the dashboard.
3. **Retire the old key.** Once a real run reports `rotated 0` and
   `failed 0` everywhere, remove `ENCRYPTION_KEY` (and any `1:` entry)
   so only `ENCRYPTION_KEYS=2:<new key>` remains, then restart.

The next rotation repeats the same steps with id 3:
`ENCRYPTION_KEYS=3:<newer>,2:<new>`.
