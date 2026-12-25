# Specification progress

## Spec 02 — Client onboarding interview

- Status — skill and simulated validation complete.
- Skill — [Client onboarding](../skills/client-onboarding/SKILL.md).
- Validation — [Three client scenarios](../skills/client-onboarding/tests/scenarios.md).
- Decision — retain existing admin-only settings and knowledge endpoints. Payment-specific locks and owner alerts require a separate application change. The skill flags this limitation and never claims enforcement.
- Scope — no application code, database migrations, uploads or account changes for this unit.

## Spec 03 — Human handoff

- Implementation complete. Account-scoped queue, atomic claims, summaries, push and email fallback, and opening-hours reminders are implemented.
- Deployment and device verification instructions are in [Human handoff deployment](handoff.md).
- See the [Spec 03 report](spec-03-report.md) for checks and deployment limitations.

## Spec 04 — Simple client view

- Implemented account-wide simple and full interface modes, with an admin switch in Settings.
- Simple is the default for new and existing accounts. Migration 077 resets existing full selections once, and admins can restore full mode in Settings.
- The simple dashboard shows waiting conversations, unclaimed handoffs, today's messages, seven-day activity and busiest hours. More stats expands the existing dashboard.
- AI activity uses Thinking Orb in the playground, inbox drafting, connection testing and knowledge reindexing. Routine loading indicators remain conventional.
- See [Spec 04 report](spec-04-report.md) for verification and deployment notes.
