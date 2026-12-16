# Bookizap conversation lead stages

Conversation Status remains Open, Pending, or Closed. Lead Stage is a separate
field: Pending, Interested to join, Interested to book, Ready to book,
Ready to join, Booking follow-up, or Joining follow-up.

Apply the revised migration 072 before deploying the UI. It only adds a
lead_stage column, defaulting existing and new conversations to Pending.
It does not modify conversation statuses, closed_at, or dashboard functions.
Back up the database and inspect migration history before deployment.
If an earlier version of migration 072 already ran, stop: replacing the file
will not reverse its data changes. Restore affected history from a backup
and prepare a separate forward migration rather than rerunning this file.

The inbox offers independent status and lead-stage dropdowns, plus lead-stage
filters. Closing or reopening a conversation does not change its lead stage.
Existing automation close actions and the unassigned queue retain their
original behavior. Failed saves show an error instead of updating local state.

The public conversations API includes lead_stage in responses and accepts
lead_stage as a separate list filter. Existing status filters are unchanged.

## Backend save contract

PATCH /api/conversations/[conversationId]/lead-stage accepts only a JSON body
with lead_stage set to one of the seven supported values. An authenticated
agent-or-higher account member is required. Queries use session RLS and an
explicit account_id filter; no service-role permission bypass is used.

The endpoint returns the saved id and lead_stage only after a database write
succeeds. It rejects invalid IDs and payloads, cross-site browser requests,
unknown conversations, and rapid repeated requests. The UI serializes saves,
times out failed network requests, and never changes local state on failure.
A missing column/schema cache returns 503 with lead_stage_schema_missing;
it does not attempt to run schema changes from a user request.

Run npm.cmd run db:check:lead-stages before deployment. This reads no records
and changes no data. A failing check blocks release: apply migration 072
through the project SQL editor or the established migration workflow first.
Service-role REST credentials cannot apply PostgreSQL DDL. Use authorized
SQL-management access; never add a public arbitrary-SQL endpoint as a shortcut.

## Distinct access errors

Only insufficient_role means the authenticated account role is below agent.
origin_not_allowed identifies origin rejection; lead_stage_write_denied means
PostgreSQL denied the write. An unclassified 403 is an account-access problem,
not proof of a viewer role. Owners and admins remain authorized without role
changes. Browser Host and configured site origins handle local/proxy URL
mismatches while unrelated and cross-site browser requests remain blocked.
