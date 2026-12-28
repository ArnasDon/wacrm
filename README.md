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

## Important implementation status

The service-request database migration is committed at `supabase/migrations/076_rpc_execute_hardening
- `075_service_requests`.sql` but has **not been applied to any Supabase project**. Apply it through the project's reviewed migration process before opening the Service Requests page. Existing CRM features still require their normal Supabase and Meta configuration.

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

## Database migration

Review `supabase/migrations/075_service_requests.sql` and apply it to the intended Supabase project using the project's migration workflow. Do not apply it to a production database before backing up and reviewing the schema and RLS policies. The new table is scoped by `account_id`; viewers can read and agents or higher can create and update service requests.

## Language selection

Use the language selector in the signed-in app header to choose English, Urdu or Kashmiri. The Janseva service-request module and navigation have dedicated translations; other inherited CRM screens currently fall back to English.

## Costs and external services

The source code and self-hosted software can be used without a per-seat WACRM licence fee under its MIT licence, while preserving upstream attribution and licence notices. Hosting, domain names, Supabase usage beyond free limits, WhatsApp Business API conversations/templates, and optional AI providers may incur charges. A free software stack does not make third-party messaging or infrastructure free.

## Upstream attribution and licence

Janseva AI is based on [ArnasDon/wacrm](https://github.com/ArnasDon/wacrm), copyright its original contributors. The upstream project is distributed under the MIT License; see [LICENSE](./LICENSE). Preserve the licence and attribution notices when redistributing. Janseva AI customisations are maintained in this fork.
