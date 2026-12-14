# Meta WhatsApp Cloud API — direct setup (MCP optional)

MCP (`whatsapp_business_tools`) is **optional**. Cursor may show  
`Dynamic registration is not available for this client` — ignore and use this path.

Webhook (this codebase): `https://YOUR_PUBLIC_HTTPS_HOST/api/whatsapp/webhook`

## Already done in DaniConnect / env

| Item | Status |
| --- | --- |
| Meta app `daniconnect` + WhatsApp product | Owner confirmed |
| `META_APP_ID` in `.env.local` | Loaded |
| `META_APP_SECRET` in `.env.local` | Loaded (signature verify) |
| `ENCRYPTION_KEY` | Present (encrypts access/verify tokens) |
| Webhook route + HMAC verify | Implemented |
| Settings → WhatsApp UI (phone ID, WABA, token, verify token) | Implemented |
| Templates / send / inbound / AI / multi-tenant | Existing WACRM |
| Danitha `whatsapp_config` row | **Missing — next** |

## Owner steps (one at a time)

### Step A — note test number IDs (current)

Meta → **daniconnect** → **WhatsApp → API Setup**

Write down (do not paste tokens into chat):

1. **Phone number ID** (under the Meta-provided test / From number)
2. **WhatsApp Business Account ID** (WABA ID)

Reply in chat: `IDs noted`

### Step B — temporary access token + recipient

On the same API Setup page:

1. **Generate** temporary access token (or System User token later)
2. **Add phone number** you control as an allowed test recipient
3. Keep the token ready to paste **only** into DaniConnect Settings (not chat)

### Step C — save in DaniConnect UI

1. Sign in as Danitha owner → **Settings → WhatsApp**
2. Enter Phone number ID, WABA ID, access token
3. Set a long random **Webhook verify token** (you invent it; save it)
4. Save (server encrypts token + verifies with Meta)

### Step D — public HTTPS webhook

Callback URL:

`https://<tunnel-or-prod-host>/api/whatsapp/webhook`

Verify token: same string as Step C  
Subscribe: **messages**

For local testing we will start a temporary tunnel after Step C.

### Do not (without approval)

- Migrate live business number  
- Publish / App Review  
- Paste secrets into Cursor chat  
