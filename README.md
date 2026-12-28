# Janseva AI

**A multilingual service-desk and citizen-support workspace for CSC / Jan Seva Kendra operators.** This repository starts from the MIT-licensed [WACRM](https://github.com/ArnasDon/wacrm) project and preserves its WhatsApp CRM foundation while adding Janseva-specific workflows.

## Current implementation

### Inherited WhatsApp CRM foundation
- WhatsApp Business shared inbox and conversation assignment.
- Contacts, tags and custom fields.
- Sales-style pipelines and linked conversations.
- Broadcasts using Meta-approved WhatsApp message templates.
- Visual no-code automations and webhooks.
- Team accounts and role-based access.
- Optional AI-assisted replies (requires the account's own provider key).
- Supabase database, authentication, storage and row-level security.

### Janseva AI service register
- Account-isolated service request records.
- Applicant name and contact number.
- Service categories: income, domicile, caste, birth/death certificates, ration card, pension, scholarship, utility bill and other.
- Unique request reference IDs.
- Normal / urgent priority.
- Status tracking: pending, in progress, awaiting documents, completed and rejected.
- Suggested document checklists with per-request received-item tracking (guidance only; no document upload in this release).
- Search and operational summary cards.
- English, Urdu and Kashmiri language selection for the Janseva navigation and service-request module.

## Implementation and launch status

- Service-request migration `075_service_requests.sql` and database-hardening migration `076_rpc_execute_hardening.sql` are applied to the connected Supabase project.
- The production database is active in the Mumbai region. The service-request table has account-scoped row-level security: viewers can read; agents and higher can create and update.
- The Janseva Orange design uses a warm-cream light mode by default, with an accessible burnt-orange accent. Existing theme and dark-mode controls remain available.
- The deployment has a successful Vercel production build. A successful build is not the same as a complete production launch: the server-side Supabase secret key is still required in the deployment environment, and WhatsApp needs Meta credentials.
- The Supabase security review no longer reports critical findings. Some warnings remain for intentionally authenticated RPC functions, the public invitation-preview function, legacy policies and the public `vector` extension; these still need a documented review before handling sensitive citizen data.

The first release does not upload or store citizen documents, does not submit applications to government portals, and does not claim to be an official government service. Service checklists are general prompts only; CSC operators must verify current requirements with the relevant official department. Do not store Aadhaar numbers, identity scans, bank details or other sensitive data until secure storage, legal basis, consent, retention, access controls and audit procedures have been reviewed.

## Technology

- Next.js 16, React 19 and TypeScript
- Tailwind CSS
- Supabase (Postgres, Auth, Storage and Row Level Security)
- Official WhatsApp Business Cloud API integration inherited from the base project

## Local development

Requirements: Node.js 22.12 or later and npm.

```bash
npm install
cp .env.example .env.local
```

Configure the required Supabase and Meta values in `.env.local`. Never commit real credentials, service-role keys, Meta tokens or encryption secrets.

Start the development server:

```bash
npm run dev
```

Open http://localhost:3000.

Useful checks:

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

## Database migrations

Migrations `001` through `077` are recorded as applied in the connected Supabase project. Keep the files in `supabase/migrations` in sync with the database and review every future migration before applying it to production. Migration `076_rpc_execute_hardening.sql` restricts direct execution of trigger-only functions, limits account-management RPCs to authenticated callers, fixes the service-request insert policy's auth lookup, and sets fixed search paths on helper functions.

Do not apply migrations to a different Supabase project without first checking its backup and migration history.

## Language selection

Use the language selector in the signed-in app header to choose English, Urdu or Kashmiri. The Janseva service-request module and navigation have dedicated translations; other inherited CRM screens currently fall back to English.

## Costs and external services

The source code and self-hosted software can be used without a per-seat WACRM licence fee under its MIT licence, while preserving upstream attribution and licence notices. Hosting, domain names, Supabase usage beyond free limits, WhatsApp Business API conversations/templates, and optional AI providers may incur charges. A free software stack does not make third-party messaging or infrastructure free.

## Upstream attribution and licence

Janseva AI is based on [ArnasDon/wacrm](https://github.com/ArnasDon/wacrm), copyright its original contributors. The upstream project is distributed under the MIT License; see [LICENSE](./LICENSE). Preserve the licence and attribution notices when redistributing. Janseva AI customisations are maintained in this fork.
