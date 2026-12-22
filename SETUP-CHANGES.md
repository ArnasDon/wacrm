# Setting up the changes

1. Back up the database (Supabase → Database → Backups). Try on a copy/staging project first if you can.
2. Supabase → SQL Editor: run `supabase/migrations/071_lead_privacy_followups_archive_push.sql` (safe to run twice).
   All earlier migrations must already be applied.
3. For notifications when the app is closed: run `npx web-push generate-vapid-keys`, then add
   `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT=mailto:you@yourdomain` to your host.
4. Deploy (rebuild, so the public key is included). `npm install` picks up the new `web-push` package.
5. Each person: open the app and tap "turn on notifications". On iPhone, first Share → Add to Home Screen
   and open it from that icon.
6. Assign existing chats to agents. Agents see only chats assigned to them.

## Check after deploying (use test logins)
- Agent: menu has no Dashboard/Contacts; sees only assigned chats.
- Admin: sees everything, no delete buttons.
- Owner: trash icon in a chat header → Select all → Delete selected.
- Send a message from your phone to the business number: a notification arrives.
- Composer "+" → Send my contact card. Chat header calendar icon → follow-up.
