# Updating the Bookizap CRM release

## Local verification

Run from the Whatsapp_bookizap repository, not its parent CRM directory:

~~~powershell
npm.cmd ci
npm.cmd run typecheck
npm.cmd test -- --maxWorkers=4 --testTimeout=15000
npm.cmd run build
~~~

Only after the build succeeds, run npm.cmd start for a local production smoke
test. npm start does not compile the application. For development, use npm.cmd
run dev instead. A local build does not update the AWS application.

The current standalone configuration prints a warning when using next start.
The local smoke test can still exercise it, but use the existing Docker image
for AWS: its supported runtime entrypoint is node server.js, not next start.
Manual standalone hosting also needs public and .next/static copied into the
standalone directory, as the existing Dockerfile already does.

Keep .env.local private. Use the intended environment's existing configuration;
never replace production keys with example values or expose the service-role
key in a NEXT_PUBLIC variable. Preserve the existing ENCRYPTION_KEY.

## Database preflight

Back up the production database and inspect its applied migration history.
The merge introduced two files numbered 061. The leave-account migration keeps
061 and the cloud-provider migration now uses 070. Check which earlier 061
actually ran before applying missing migrations; do not delete applied history
or blindly mark the leave-account migration as applied.

Migrations 062 through 069 also include country filtering, permissions and
private storage changes. Review their SQL and existing schema before rollout.
Private media and authenticated tenant access need end-to-end verification.
Apply pending migrations through your normal Supabase release workflow before
deploying code that depends on them. Never run new-project bootstrap scripts
against the production database as an update shortcut.

## Lead-stage release gate

Run npm.cmd run db:check:lead-stages against the intended database before
releasing the new inbox UI. If the check reports a missing column, apply
supabase/migrations/072_conversation_lead_statuses.sql first. This migration
adds only the separate lead-stage field and refreshes the REST schema cache;
it does not reset conversation statuses or closure history. Do not deploy
this feature while the database preflight fails.

After deployment, use an authorized agent account to change a lead stage,
refresh the inbox, and verify the value persists without changing chat status.
Also verify that viewers and other-account conversations cannot be updated.

## AWS Docker deployment

Commit and push the reviewed changes to the production branch. Update the
server checkout using the existing deployment mechanism. A copied release
without .git cannot use git pull; upload a complete release rather than
patching selected files from different commits.

From the release directory containing Dockerfile, docker-compose.yml and the
existing private .env.local:

~~~bash
sudo docker compose -p wacrm-release --env-file .env.local build app
~~~

If the build fails, stop here. Do not bring down the running application.
After a successful build:

~~~bash
sudo docker compose -p wacrm-release --env-file .env.local up -d --no-build app
sudo docker compose -p wacrm-release --env-file .env.local ps
sudo docker compose -p wacrm-release --env-file .env.local logs --tail=100 app
~~~

Keep the same Compose project name, ports, domain and reverse proxy. Retain
the previous release/image and a database backup for rollback. Database changes
may require a separate rollback plan; reverting the image is not sufficient.

## Authenticated smoke tests

- Owner login, invitation acceptance, member access and role restrictions.
- Contacts: choose a long ops template, scroll the full preview and inputs,
  then explicitly confirm sending to a designated test contact.
- Broadcasts: country filtering produces the same count, visible recipients
  and actual recipient list; manual exclusions remain excluded.
- XLSX sample download, separate country-code import and duplicate handling.
- WhatsApp inbound/outbound delivery and private attachments.
- Saved AI configuration and a small test-provider call with approved credentials.

Do not send a broadcast to real customers as a smoke test. Automated tests
mock providers and database clients; they do not prove live delivery or RLS.
