# Spec 03 — Human handoff report

## Implementation

- The automatic reply prompt helps with ordinary questions, hands off on a request for a person, anger or an unresolved problem, inability to answer, and orders or payments needing human confirmation. It instructs the bot to comfort upset customers, use saved payment details only, and never confirm receipt of payment.
- A handoff sends the customer-facing line before flagging and pausing the thread. If sending fails, the line is stored for retry. The existing reply cap also initiates a handoff so the customer is not silently left waiting.
- The internal summary includes the customer name or number and a short account of the request, agreements, unresolved work and relevant emotion. A factual customer excerpt is used if summary generation fails.
- New handoffs go to the shared queue. The old individual routing setting is no longer used or offered in the UI. Existing assignments are preserved.
- The database claims a handoff only while it is unassigned. The losing caller receives the assignee and claim time. Owners can reassign through the existing assignment control. The inbox shows unclaimed handoffs and their summaries.
- Web push uses a service worker, a web app manifest, device subscriptions and VAPID. Email through Resend is the fallback when no push succeeds. In-app notifications remain available. Membership is checked at delivery time, and former members lose access to stored notifications and subscriptions.
- Account-local opening hours and timezone are stored as structured data. The owner can set the reminder interval, which defaults to 30 minutes. The server timer records one opening digest and repeats for unclaimed chats during opening hours. It does not call the AI.
- The migration is new. It also extends the existing invitation safeguard to protect data in the new account tables.

## Verification

- TypeScript type check passed.
- Full Vitest suite passed with 190 files and 2,070 tests. The five customer cases use a mocked AI provider to verify routing and forwarding. They do not establish how a live model will respond.
- An isolated PostgreSQL 19 fixture applied the new migration. Two concurrent claims produced one winner and one loser. A non-member received no chat result. This fixture is not a full Supabase deployment.
- Unit checks cover local hours, overnight hours, daylight saving time, subscription endpoint validation, encrypted push record decryption, removed membership, send failure retry state and summary fallback.
- The production Next.js build passed, including its TypeScript check. Next.js reported existing middleware and Edge deprecation warnings and a Node worker fallback warning.

## Deployment and remaining verification

See [deployment instructions](handoff.md). Apply migration 075, configure HTTPS, VAPID keys, email fallback and the minute-based cron trigger, then save account hours and enable push on each device.

No live WhatsApp send, email delivery, closed-app push, or hosted iPhone installation was tested. Those require a configured deployment and real devices. The push encryption and signing implementation uses Node's built-in crypto; the local round-trip test does not replace interoperability testing with browser push services.

The migration was tested in a disposable database and has not been applied to the project's live Supabase database. Existing working-tree changes were preserved.

