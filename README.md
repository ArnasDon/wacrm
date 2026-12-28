# Janseva AI

**A service-desk and citizen-support workspace.** This repository starts from the MIT-licensed WACRM project and is being customised into Janseva AI.

> **Project status:** The current codebase is the upstream WhatsApp CRM foundation. The Janseva-specific service-request, document-checklist and application-tracking modules are planned work and are not yet implemented. Do not use this repository for live citizen records until those modules, security controls and deployment have been reviewed.

## Current foundation

The inherited application includes:
- WhatsApp Business shared inbox and conversation assignment.
- Contacts, tags and custom fields.
- Sales-style pipelines and linked conversations.
- Broadcasts using approved WhatsApp message templates.
- Visual no-code automations and webhooks.
- Team accounts and role-based access.
- Optional AI-assisted replies (requires the account's own provider key).
- Supabase database, authentication, storage and row-level security.

## Janseva AI roadmap

1. Rebrand the interface and documentation.
2. Add service-request / enquiry records with reference IDs, categories, priority and status history.
3. Add configurable document checklists and secure attachment handling.
4. Add citizen-facing status lookup with safe verification.
5. Add staff assignment, notes, audit history and dashboard reporting.
6. Add WhatsApp notifications only after official Meta Business API credentials and consent rules are configured.

These are roadmap items; they must be implemented and tested before being described as available features.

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

See the upstream setup documentation for the database migrations and WhatsApp configuration. Some inherited features require external services and may incur provider charges; the software licence being free does not make those services free.

## Security and privacy

This project is not an official government portal and is not affiliated with any government department. Do not collect Aadhaar numbers, identity documents, financial details or other sensitive personal data until the legal basis, consent, access controls, retention, encryption, audit logging and incident-response procedures have been reviewed. Use synthetic test data during development.

## Upstream attribution and licence

Janseva AI is based on [ArnasDon/wacrm](https://github.com/ArnasDon/wacrm), copyright its original contributors. The upstream project is distributed under the MIT License; see [LICENSE](./LICENSE). Preserve the licence and attribution notices when redistributing. Janseva AI customisations are maintained in this fork.
