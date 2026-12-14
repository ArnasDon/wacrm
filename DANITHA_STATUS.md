# Danitha Digital chatbot status

Updated: 2026-12-14

## Demo URL (local only — not live site)

http://127.0.0.1:4174/?w=wg_87c92e062c654eaf4ba4b385&base=http://localhost:3000

Start demo server: `node scripts/demo-danitha-digital.mjs`

## Blocker (blocks genuine OpenAI widget replies)

`ai_configs` has **0 rows**. Knowledge base has **12 documents / 21 chunks**, but the provider key was **not saved**.

Exact screen: http://localhost:3000/agents → **Setup**

Sign in: `baseline-owner-a@danithadigital.com`

Then: Provider OpenAI → paste key (UI only) → Test key → paste embeddings key → Enable assistant ON → Auto-reply ON → **Save** → Knowledge **Reindex**.

Do not paste the API key into Cursor chat.

After Save, run: `node scripts/validate-danitha-ai.mjs`

## Isolation

| Account | Owner | Purpose |
| --- | --- | --- |
| Danitha Digital | baseline-owner-a@… | Live AI + 12 KB docs + Danitha widget |
| Harbor Homes Demo | baseline-owner-b@… | Fictional Harbor Homes widget only (no Danitha KB) |

Old Harbor widget `wg_e89c093835c2177921a96548` deactivated on Danitha account.

## Widget

- Name: Danitha Digital AI Assistant
- Brand: Danitha Digital Business Assistant
- Public id: `wg_87c92e062c654eaf4ba4b385`
- Mode: hybrid
- Origins include `https://danithadigital.com` and local `4174`

## Production snippet (after app is hosted on HTTPS)

Replace `https://YOUR_DANICONNECT_HOST` with the real production app origin (not localhost):

```html
<script
  src="https://YOUR_DANICONNECT_HOST/daniconnect-widget.js"
  data-widget="wg_87c92e062c654eaf4ba4b385"
  data-base="https://YOUR_DANICONNECT_HOST"
  async
></script>
```

Do not install on danithadigital.com until explicitly approved.
