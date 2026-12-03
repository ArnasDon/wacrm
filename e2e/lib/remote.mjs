// AG LABS: runs small scripts inside the deployed app's container, where the
// service key and ENCRYPTION_KEY already live, so no secret reaches this
// machine or the repo. Needs SSH access to the Docker host (see README).
import { execFileSync } from "node:child_process";

const SCRIPTS = {
  // A one-time magic-link token for E2E_EMAIL; /auth/callback turns it into
  // a session. Nothing is emailed.
  login: `
    const r = await fetch(U + "/auth/v1/admin/generate_link", {
      method: "POST", headers: H,
      body: JSON.stringify({ type: "magiclink", email: process.env.E2E_EMAIL }),
    });
    const j = await r.json();
    const token = j.hashed_token ?? j.properties?.hashed_token;
    if (!r.ok || !token) { console.error("generate_link failed:", r.status); process.exit(1); }
    console.log(token);
  `,
  // Posts a customer text message to the account's Evolution webhook, with
  // the instance secret, exactly as the Evolution server would.
  inbound: `
    const crypto = await import("node:crypto");
    const q = "account_id=eq." + process.env.E2E_ACCOUNT_ID +
      "&provider=eq.evolution&select=evolution_instance,evolution_webhook_secret";
    const [cfg] = await (await fetch(U + "/rest/v1/whatsapp_config?" + q, { headers: H })).json();
    if (!cfg) { console.error("no Evolution connection for E2E_ACCOUNT_ID"); process.exit(1); }
    const [iv, ct, tag] = cfg.evolution_webhook_secret.split(":");
    const d = crypto.createDecipheriv("aes-256-gcm", Buffer.from(process.env.ENCRYPTION_KEY, "hex"), Buffer.from(iv, "hex"));
    d.setAuthTag(Buffer.from(tag, "hex"));
    const secret = d.update(ct, "hex", "utf8") + d.final("utf8");
    const instance = cfg.evolution_instance;
    const res = await fetch("http://127.0.0.1:" + (process.env.PORT || 3000) + "/api/evolution/webhook/" + instance, {
      method: "POST",
      headers: { "content-type": "application/json", "x-wacrm-webhook-secret": secret },
      body: JSON.stringify({
        event: "messages.upsert", instance,
        data: {
          key: { remoteJid: process.env.E2E_PHONE + "@s.whatsapp.net", fromMe: false, id: process.env.E2E_MSG_ID },
          pushName: process.env.E2E_NAME,
          message: { conversation: process.env.E2E_TEXT },
          messageType: "conversation",
          messageTimestamp: Math.floor(Date.now() / 1000),
        },
      }),
    });
    console.log(res.status);
  `,
  // Counts the stored messages with a given WhatsApp id (dedupe check).
  count: `
    const q = "message_id=eq." + encodeURIComponent(process.env.E2E_MSG_ID) + "&select=id";
    const rows = await (await fetch(U + "/rest/v1/messages?" + q, { headers: H })).json();
    console.log(Array.isArray(rows) ? rows.length : -1);
  `,
  // Deletes the contact behind a test message; its conversations and
  // messages go with it. Scoped to E2E_ACCOUNT_ID.
  cleanup: `
    const get = async (path) => (await fetch(U + "/rest/v1/" + path, { headers: H })).json();
    const msgs = await get("messages?message_id=eq." + encodeURIComponent(process.env.E2E_MSG_ID) + "&select=conversation_id");
    let deleted = 0;
    for (const conversationId of new Set((Array.isArray(msgs) ? msgs : []).map((m) => m.conversation_id))) {
      const [conv] = await get("conversations?id=eq." + conversationId + "&account_id=eq." + process.env.E2E_ACCOUNT_ID + "&select=contact_id");
      if (!conv) continue;
      const r = await fetch(U + "/rest/v1/contacts?id=eq." + conv.contact_id + "&account_id=eq." + process.env.E2E_ACCOUNT_ID, {
        method: "DELETE", headers: { ...H, Prefer: "return=representation" },
      });
      const rows = await r.json();
      deleted += Array.isArray(rows) ? rows.length : 0;
    }
    console.log(deleted);
  `,
};

const PRELUDE = `
  const U = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const K = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const H = { apikey: K, Authorization: "Bearer " + K, "content-type": "application/json" };
`;

/** Runs SCRIPTS[name] in the app container with `vars` as environment. */
export function remote(name, vars = {}) {
  const host = process.env.E2E_SSH;
  if (!host) throw new Error("E2E_SSH is not set (user@host of the Docker host)");
  const service = process.env.E2E_SERVICE ?? "wacrm-teste";
  const env = Object.entries(vars)
    .map(([k, v]) => `-e ${k}=${shellQuote(String(v))}`)
    .join(" ");
  const cmd =
    `C=$(docker ps -q -f name=${service}.1 | head -1); ` +
    `docker exec -i ${env} "$C" node --input-type=module -`;
  const args = [];
  if (process.env.E2E_SSH_KEY) args.push("-i", process.env.E2E_SSH_KEY);
  args.push("-o", "BatchMode=yes", host, cmd);
  return execFileSync("ssh", args, {
    input: PRELUDE + SCRIPTS[name],
    encoding: "utf8",
    stdio: ["pipe", "pipe", "inherit"],
  }).trim();
}

function shellQuote(s) {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}
