# CRM release validation - December 10, 2026

## Merge issues corrected

- Shared AudienceConfig now includes countryCode. The wizard and audience step
  use this shared type instead of inconsistent local definitions.
- Country filters reach the estimated count, recipient preview, send payload
  and stored broadcast filter. CSV recipients are filtered before upserting;
  unknown country codes return no recipients rather than all contacts.
- CSV parsing detects comma, semicolon or tab delimiters, strips the Excel BOM
  and no longer passes Array.map's numeric index as the delimiter argument.
- WhatsApp settings validate the caller's profile role before accessing shared
  credentials. The old unresolved createClient type reference is removed.
- Service-role write and pinned-fetch test doubles match the upstream changes;
  production credential-write restrictions and pinned-fetch protection remain.
- The cloud-provider SQL migration moves from duplicate version 061 to 070.
  The upstream leave-account migration retains 061. Production migration
  history must be inspected before applying pending SQL.
- Dependencies match the lockfile, including Next.js 16.4.6. Tracing is rooted
  in this repository rather than the unrelated parent package-lock directory.

## Verification

- Production build completes; npm start requires this build to exist first.
- Typecheck passes after the concurrent spreadsheet test correction.
- Full suite: 1,988 tests pass across 183 files, including the latest additional
  spreadsheet and translation edits present at the final test run.
- Focused ESLint checks and Git whitespace checks pass.
- npm audit and npm audit --omit=dev both report zero known vulnerabilities
  for the installed lockfile at the time of this check.
- Headed Chrome smoke test against the local production server passes:
  login HTTP 200, desktop/mobile rendering with no horizontal overflow,
  forgot-password navigation, protected-dashboard redirect to login,
  unauthenticated WhatsApp settings HTTP 401, and public XLSX sample HTTP 200.
- Browser console errors: none. Failed browser requests: none.
- Evidence: .playwright/evidence/crm-production-login-desktop.png and
  .playwright/evidence/crm-production-login-mobile.png. Evidence is gitignored.

## Remaining deployment checks

No commits, pushes, AWS deployments or production SQL migrations were executed.
No login credentials were supplied for authenticated Contacts, team invitation,
broadcast, WhatsApp delivery or cloud-AI tests. Automated tests mock those
services and do not prove real customer delivery or production tenant isolation.

Existing Next.js middleware/Edge deprecation warnings remain. Google font
downloads require outbound network access during an uncached build. AWS Docker
already runs the supported standalone server.js entrypoint; see
docs/production-release.md for update commands and database preflight.
