# PerfChat

PerfChat is a WhatsApp marketing and support app by WE3 MEDIA, available at
[app.performancemktg.net](https://app.performancemktg.net). Businesses connect
their own WhatsApp Business Account through Meta's Embedded Signup and use
PerfChat to reply to customers, send approved template campaigns to contacts
who have opted in, and run simple automations.

PerfChat uses the official WhatsApp Business Platform (Cloud API). It is not
affiliated with or endorsed by Meta or WhatsApp.

## What it does

- **Shared inbox** for one WhatsApp number, with assignment, status and notes.
- **Contacts** with tags, custom fields, CSV import and opt-in records.
- **Campaigns** using Meta-approved templates, sent only to contacts who have
  opted in, with delivery and read tracking and opt-out handling.
- **Automations** triggered by inbound messages, keywords or a schedule.
- **Website chat widget** whose conversations arrive in the same app.

## Stack

- Next.js (App Router), React, TypeScript, Tailwind CSS
- Supabase (Postgres, Auth, Storage, row-level security)
- Meta WhatsApp Cloud API
- Razorpay for billing

## Local development

```bash
npm install
cp .env.local.example .env.local   # fill in Supabase and Meta settings
npm run dev
```

Checks to run before a change goes out:

```bash
npm run typecheck
npm run lint
npm test
```

## Support

Email admin@performancemktg.net.

## License and credits

PerfChat started from the open-source wacrm template by Arnas Donauskas,
released under the [MIT License](./LICENSE), which is kept in this repository.
