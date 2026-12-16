import { existsSync } from "node:fs";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

async function main() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("CRM database configuration is missing.");
  const endpoint = new URL("/rest/v1/conversations", url);
  endpoint.searchParams.set("select", "id,status,lead_stage");
  endpoint.searchParams.set("limit", "0");
  const response = await fetch(endpoint, {
    headers: { apikey: key, Authorization: "Bearer " + key },
    signal: AbortSignal.timeout(15_000),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok) {
    if (["42703", "PGRST204"].includes(result?.code) && /lead_stage/i.test(result?.message ?? "")) {
      throw new Error("Lead-stage migration is missing. Apply supabase/migrations/072_conversation_lead_statuses.sql to this CRM project, then rerun this check.");
    }
    throw new Error("CRM schema check failed (HTTP " + response.status + "). Check database credentials, permissions, and migration history.");
  }
  console.log("PASS: conversation status and lead_stage columns are accessible. No records were read or changed.");
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
