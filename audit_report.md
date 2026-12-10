# CRM team access and credential review

Date: December 9, 2026
Scope: local source review of invitations, roles, shared WhatsApp/AI settings, and selected API routes. No live accounts, database policies, or production credentials were tested. The original findings below describe the pre-fix state.

## Applied remediation

- Shared WhatsApp settings now load through an authenticated, account-scoped server endpoint instead of browser table reads. The workspace ID comes from the signed-in member's profile; request parameters cannot select another workspace. The server returns only safe metadata and stored-credential flags.
- Agents/viewers see the workspace connection status and a refresh control, not credential setup or management controls. Owners/admins retain authorized configuration access.
- An authorized save can reuse the encrypted stored token for the same phone/WABA identity. New identities, explicit empty replacements, and damaged tokens cannot silently reuse unrelated credentials.
- Configuration-load failures are shown with retry instead of being mistaken for an unconfigured workspace. Stale responses from another account are ignored.
- Invitation acceptance already reloads the dashboard after the RPC joins the invited account; that correct flow was retained. Existing saved owner credentials are not migrated, copied, or reset.
- Corrected the Windows message-alias path in the test configuration so account/API suites can run.
- Deployment: release/restart this CRM application with the existing server-only service-role key and unchanged encryption key. No database migration is introduced by this patch. Members should reload after the release. If a user never accepted the invitation, they must complete acceptance; this patch does not silently move users between workspaces.
- Local verification: all 1,746 tests passed across 161 test files; TypeScript checking, focused ESLint, and diff whitespace checking passed. Live authenticated browser verification remains outstanding because this checkout has no local CRM environment configuration or browser-test dependencies.

## Verdict

This CRM intentionally gives owners and admins workspace-setting and member-management privileges. Agents and viewers are not intended to modify integrations. Credentials are account-scoped, so accepting an invitation should reuse the owner's existing setup rather than require personal keys.

## Findings

### 1. Confirmed UX/permission-presentation bug: WhatsApp credential form is editable for non-admin members

- Evidence: src/components/settings/whatsapp-config.tsx reads canEditSettings, but the main credential inputs are not disabled by it and the Save button uses only disabled={saving} (around lines 751 and 923).
- The API's POST and DELETE require admin in src/app/api/whatsapp/config/route.ts (lines 260 and 591). This is not evidence of a backend authorization bypass; it is a misleading UI that invites members to enter secrets and submit requests they cannot complete.
- Remediation: show agents/viewers a connection-status summary; gate credential editing and saving with the same capability used by the server. Preserve server authorization even if the controls are hidden.

Suggested control pattern:

~~~tsx
<Input disabled={!canEditSettings || saving} />
<Button disabled={!canEditSettings || saving} onClick={handleSave} />
~~~

### 2. Confirmed workflow issue: updating WhatsApp settings requires token re-entry

- Evidence: src/components/settings/whatsapp-config.tsx:311 rejects an unchanged token with reenterAccessToken. The POST route requires access_token at src/app/api/whatsapp/config/route.ts:268.
- Impact: even an authorized admin cannot simply update metadata using the already configured integration. This does not mean every invited member needs their own credentials.
- Remediation: for authorized updates to the same integration identity, decrypt and reuse the stored credential server-side when omitted. Require a new token for first setup, explicit rotation, invalid/decrypt-failed credentials, or an incompatible identity change. Never return plaintext credentials to the browser.

### 3. Verified intended behavior: AI setup is shared and stored keys can be reused

- src/app/api/ai/config/route.ts:31 selects by account_id and removes both credential fields from its GET response, returning has_key flags instead.
- POST/DELETE require admin. POST can decrypt and reuse a compatible stored key when a replacement is omitted.
- src/components/settings/ai-config.tsx:55 gates editing through canEditSettings and loads masked saved-key indicators.
- If a newly invited teammate is asked for fresh AI keys despite valid owner configuration, investigate incomplete invitation redemption, mismatched profile.account_id, missing migrations/RLS, failed configuration loads, or invalid saved credentials. The reported live cause is not proven by this source review.

### 4. Hardening opportunity: encrypted credentials remain readable through direct table queries

- src/components/settings/whatsapp-config.tsx:154 selects all columns into browser state.
- supabase/migrations/029_ai_reply.sql:66 permits account members to SELECT ai_configs rows containing encrypted key columns. Encryption is not plaintext disclosure, but the safe API response does not itself restrict direct table access.
- Verify deployed grants. Prefer a safe metadata endpoint/view and keep encrypted credential columns accessible only to the server paths that need them. Do not revoke table access without updating dependent runtime paths.

### 5. Admin privileges are broad by design, not proof of a bug

- src/lib/auth/roles.ts defines owner/admin setting and member-management privileges, agent operational writes, viewer read-only, and owner-only account deletion/ownership transfer.
- Settings navigation displays workspace sections for members. Visibility does not equal authorization, but clearer role-specific navigation would avoid confusion.
- If the product requires admins to manage operations without integration keys, introduce a separate integration-management capability or owner-only credential controls. This is a product-policy change and must be enforced in API guards and database policies, not only the UI.

## Expected team workflow

1. Owner configures the workspace's WhatsApp and AI providers once.
2. Teammate accepts/redeems the invitation and joins the same account_id with its invited role.
3. Agents use the shared inbox and permitted AI features without entering provider keys; viewers remain read-only.
4. Authorized admins may manage shared configuration, subject to the product's chosen integration privilege policy.

## Validation

- 40 tests passed across role helpers and invitation/membership migration suites.
- Two additional suites (account context and AI configuration) could not run because the test harness cannot resolve @app-messages. This is a test configuration limitation, not a demonstrated permission failure.
- No live browser or authenticated API tests were performed. Confirm agent/viewer write attempts return 403 and teammates resolve to the owner's account_id before claiming production verification.


## CRM follow-up QA - December 9, 2026

Scope: recent CRM audience selection, spreadsheet imports, template pickers,
planned AI-provider options, and local setup. No real Supabase credentials,
production database mutations, or WhatsApp sends were used.

### Confirmed issues fixed in this follow-up

1. Spreadsheet previews used temporary phone IDs for existing contacts. This
   prevented exclusion tags from matching saved contacts and made the preview
   and estimated count disagree with sending. previewCsvAudienceContacts now
   reads existing contacts by normalized phone, preserves saved metadata/IDs,
   and previews unknown contacts without inserting records. countAudience uses
   the same read-only resolver when uploaded recipients have exclusions.
2. Next could remain enabled when the recipient preview failed even though the
   independent count request succeeded. The audience step now requires a
   successfully loaded preview before advancing.
3. Supabase example URLs/keys passed the missing-value guard and could trigger
   another initialization error. Middleware now rejects malformed URLs,
   unsupported URL schemes, credential-bearing URLs, and known placeholders.
   Missing configuration remains HTTP 503; authentication is not bypassed.
4. The public contact XLSX sample route was blocked by the database setup guard,
   although it needs no database. That exact endpoint now passes through and
   returns the generic workbook without login or database configuration.
5. Newly added audience, spreadsheet-import, Spanish, Portuguese, Korean, and loading labels contained encoding
   replacement question marks. Those labels are repaired and regression-tested.
   The planned AI-provider labels also use a readable separator.

Relevant implementation patterns:

~~~ts
const saved = new Map(existing.map((contact) => [audienceRecipientKey(contact), contact]));
~~~

~~~tsx
<AudiencePreview audience={audience} onUpdate={onUpdate} onReadyChange={setPreviewReady} />
~~~

### Validation

- 53 focused regression tests pass across audience resolution, middleware, and
  translated labels. All use local fixtures/mocks; no Supabase project is needed.
- Local HTTP checks: /broadcasts/new returns the expected setup HTML with 503;
  /api/whatsapp/config returns structured server_not_configured JSON with 503;
  /api/contacts/import-template returns 200 with XLSX MIME type and ZIP signature.
- TypeScript passes. Focused lint has no errors; existing callback-dependency and
  unused-cookie-options warnings remain.
- Full suite: 1,778 tests pass across 164 files with maxWorkers=4. The first
  final-suite run hit one existing AI-usage test's 5-second timeout; that suite
  then passed independently, and the complete lower-concurrency retry passed.
  No timeout settings or unrelated AI-usage code were changed.

### Remaining findings and limits

- npm audit reports 41 affected dependency entries: 12 moderate, 8 high,
  21 critical. Production-only audit reports 25: 11 moderate, 7 high, 7 critical.
  Direct production entries include next, next-intl, and shadcn. These are audit
  flags requiring version/advisory and deployment-exposure triage, not proof
  that every reported vulnerability is exploitable in this CRM. No automatic
  dependency upgrades or npm audit fix were performed.
- The ops prefix restriction applies to selection UIs. It is not an API security
  policy; direct API clients and existing stored automation configurations are
  not newly restricted by that UI filter.
- Cloud-provider follow-up: OpenRouter, Azure v1, and Bedrock Converse adapters
  are now implemented with selectable options, endpoint validation, encrypted
  storage, and migration 061. Live credentials and migration execution remain
  unverified. Semantic embeddings still use the optional OpenAI endpoint.
- Real login, account RLS, invitation redemption, production data, cloud AI calls,
  responsive browser appearance, and WhatsApp delivery are not verified here.
  Local unit tests cannot replace those authenticated integration checks.
- No new Supabase project is necessary to run tests. For authenticated testing,
  use an existing suitable test project's configuration if available; do not
  connect production data merely to remove the local setup page.


## AI cloud-provider implementation verification

- Selectable OpenRouter, Amazon Bedrock, and Azure AI connections replace the
  coming-soon entries. Existing OpenAI, Anthropic, and compatible providers remain.
- OpenRouter uses its fixed Chat Completions endpoint; Azure uses public-cloud v1
  and a deployed model name; Bedrock uses native Converse with a Bedrock API key,
  selected region, and model/inference-profile identifier. IAM key pairs and
  automatic cloud identity refresh are not implemented by this credential form.
- Admin-only test/save routes normalize endpoints, prevent cross-endpoint stored
  key reuse, validate changed credentials, and retain encrypted shared storage.
  An inactive saved configuration can be enabled later without re-entering keys.
- Migration 061 updates both provider constraints and required endpoint checks.
  Its source is tested; execution on a real database and deployment are pending.
- 175 focused tests pass, including provider request/response behavior, credential
  reuse, API saves/tests, migration source checks, and translation regression tests.
- Full suite passes: 1,829 tests across 166 files using maxWorkers=4 and a 15-second
  command-line timeout. The normal 5-second run hit the existing AI-usage truncation
  test timeout. No unrelated usage implementation or repository timeout was changed.
- TypeScript passes; focused lint has no errors and one existing callback-dependency
  warning. No new SDK dependencies were installed. Live cloud credentials, account
  model permissions/billing, browser integration, and WhatsApp delivery are unverified.
- See docs/ai-providers.md for setup fields, the migration requirement, and optional
  OpenAI embeddings behavior independent of the selected chat provider.

## December 10, 2026 merged-release validation

- Corrected inconsistent country-filter types and propagation, CSV delimiter
  parsing, and the WhatsApp profile membership check lost during the merge.
- Updated service-role/pinned-fetch test doubles without weakening runtime
  credential or SSRF restrictions. Dependencies now match the pulled lockfile.
- Resolved duplicate migration version 061 by moving cloud providers to 070;
  production history review and migration execution remain pending.
- Full suite: 1,988 tests across 183 files pass. Typecheck, production build,
  focused lint and whitespace checks pass. Both production-only and full npm
  audits currently report zero known vulnerabilities, superseding the older
  dependency counts recorded for the previous lockfile.
- Headed Chrome production smoke passes login, responsive rendering,
  forgot-password navigation, protected redirects, unauthenticated settings
  rejection and XLSX sample download, with no console/network failures.
- No Git push, AWS deployment, production migration or authenticated customer
  messaging test was performed. See docs/release-validation.md for evidence
  and docs/production-release.md for deployment steps and remaining checks.
