# Spec 04 implementation report

## Interface

The account setting controls navigation for the entire team. Simple mode shows Dashboard, Inbox, Notifications, Contacts and Settings. Bot configuration is available in Settings. Full mode preserves the existing dashboard and navigation. Direct routes remain available under their existing permissions.

The simple dashboard uses warm surfaces, deep green text and restrained chart colors. Its palette supports the app's light and dark modes. The dashboard uses the account handoff timezone, falling back to UTC when no timezone is configured.

## AI indicators

The thinking-orbs package powers AI activity indicators for playground responses, inbox drafts, AI connection tests and knowledge reindexing. The indicator respects reduced-motion preferences and delays the animation briefly to avoid flashes. Ordinary network and save operations retain their existing loading indicators. The onboarding interview is a skill document and has no separate application screen to animate.

## Deployment

Apply migrations 075, 076 and 077 in order. Migration 077 changes existing full selections to simple once, following the requested change to the default. Admins can select full mode again afterward. Migration 076 defaults new accounts to simple mode. It adds an account-scoped dashboard function and publishes account updates for realtime mode changes.

## Verification

- The migration was exercised on an isolated PostgreSQL instance with two accounts, including unauthorized access, timezone handling, dashboard totals and series.
- TypeScript, the production build, and all 2,075 automated tests passed. Migration 077 was verified on an isolated PostgreSQL instance.
- The local signed-in dashboard and short sidebar were checked in Chrome. The handoff count was unavailable in the local database. A read-only fallback keeps the dashboard usable when migration 076 is missing. Live Supabase migrations were not applied.
