# Human handoff deployment

## Setup

1. Apply migration `075_human_handoff.sql` after the existing migrations.
2. Deploy WACRM at a stable HTTPS address. Set `NEXT_PUBLIC_SITE_URL` to that address.
3. Run `node scripts/generate-vapid.mjs` once in a secure environment. Transfer the two values from the ignored `.env.vapid.local` file into the server secret store. Set `VAPID_SUBJECT` to a contact URI such as `mailto:admin@example.com`. Keep the private key stable and private. Rotating it requires users to subscribe again.
4. Configure email fallback with `RESEND_API_KEY` and `HANDOFF_EMAIL_FROM`. The sender must be verified with Resend. Without configured push or email, delivery remains pending for retry; the in-app flag still appears.
5. Set a strong `AUTOMATION_CRON_SECRET`. Schedule an HTTPS GET to `/api/handoff/cron` every minute with the `x-cron-secret` header. Use the scheduler available on your host. This processes delivery retries, failed customer lines and business-hours reminders. Never put the secret in a URL or logs.
6. In Settings → Inbox, the owner sets the account timezone, weekly opening hours and reminder interval. The default is 30 minutes. Overnight hours are supported. No reminders run until hours are saved.
7. Each team member opens Settings → Profile → Handoff push notifications and enables push on each device. On iPhone, open WACRM in Safari, choose Share → Add to Home Screen, open the installed app and enable notifications there. Push requires browser support and permission.

## Behaviour

A handoff sends a short customer line, flags the chat, pauses AI and queues delivery to current account members. If the send fails, the line is retained for the timer to retry. A short internal summary travels with the chat and notification. Agents claim the unclaimed chat atomically. The owner can use the assignment control to reassign a claimed chat. Resuming AI clears the handoff flag.

The timer uses account-local hours. It sends an opening digest and repeats for still-unclaimed chats at the configured interval. Claimed chats are removed from reminders. Jobs and delivery attempts are stored in the database. Membership is checked again before each delivery.

## Deployment verification

After hosting, enable push on two devices, close the app, and request a human in a test WhatsApp chat. Verify both devices receive the notification and the link opens the chat. Test email fallback with a member who has no push subscription. Remove a test member and verify they receive no further alerts. Set a short reminder interval, check opening and closed periods, and claim the chat from two sessions. Only one should succeed.

Live push, email and WhatsApp delivery require configured external services. Local automated tests cannot establish delivery to a real device.
