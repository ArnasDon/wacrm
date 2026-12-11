# Exporting and deleting account data

These two controls cover the GDPR rights of access, portability and
erasure for the people whose data an account holds. Both live in
**Settings → Team members**, below the member list.

## Export

Owners and admins can download the account's data. Agents and viewers
cannot.

| Download | Contents |
| --- | --- |
| **Download JSON** | One JSON file: the account, its members (name, email, role), contacts with their tags and custom field values, contact notes, tags, custom fields, conversations and messages, pipelines with their stages, deals, automations with their steps, flows with their nodes, message templates, quick replies, broadcasts with their recipients, the AI settings and knowledge base, and outbound webhook endpoints. |
| **Contacts (CSV)** | One row per contact: id, name, phone, email, company, created and updated time. Cells that a spreadsheet would read as a formula are prefixed with `'`. |

What the export leaves out:

- **Secrets.** WhatsApp access and verify tokens, AI provider and
  embeddings keys, webhook signing secrets, API keys and invitation
  tokens are never exported. Any column whose name looks like a
  secret is dropped as well.
- **Media files.** The JSON lists every stored file under
  `media.objects` (bucket and storage path) instead of the bytes. Files
  can be fetched one by one through `/api/media/<bucket>/<path>` while
  the account exists.
- Logs and internal state: automation and flow run logs,
  notifications, presence and AI usage counters.

The JSON is built as it downloads, so large accounts don't need the
whole export in server memory. Each account can download each format
three times an hour (`GET /api/account/export?format=json` or
`?format=contacts-csv`).

## Delete

Only the owner can delete the account. The owner types the account
name to confirm, then wacrm:

1. Moves every other member into a new, empty account of their own.
   They keep their login and can delete that account themselves.
2. Gives any record the owner created in *another* account to that
   account's owner, so deleting this login never removes another
   team's data.
3. Deletes the account and every row that belongs to it.
4. Deletes the account's files in the `chat-media` and `flow-media`
   buckets, and the owner's avatar.
5. Deletes the owner's login.

Steps 1 to 3 run in one database transaction (`delete_account`, which
only the service role can call). If any of them fails, nothing is
deleted. The server log records one line per deletion with the account
id and counts, and no names, emails or phone numbers.

Deletion cannot be undone. Export first if you need a copy. If you
restore a database backup taken before the deletion, the deleted
account comes back with it, so delete it again after the restore.
