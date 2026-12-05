/**
 * Startup configuration check (called from src/instrumentation.ts).
 *
 * A missing variable on Vercel otherwise shows up much later as a
 * confusing runtime failure: a blank login, undecryptable WhatsApp
 * tokens, cron 503s. This lists every problem in the function logs the
 * moment an instance starts. It only reports; it never throws, so one
 * missing optional setting can't take the whole site down.
 */

export interface EnvReport {
  errors: string[];
  warnings: string[];
}

type Env = Record<string, string | undefined>;

const REQUIRED: { name: string; why: string }[] = [
  { name: 'NEXT_PUBLIC_SUPABASE_URL', why: 'nothing can reach the database' },
  { name: 'NEXT_PUBLIC_SUPABASE_ANON_KEY', why: 'sign-in and every page fail' },
  { name: 'SUPABASE_SERVICE_ROLE_KEY', why: 'webhooks, billing, admin and cron fail' },
  { name: 'ENCRYPTION_KEY', why: 'stored WhatsApp tokens cannot be decrypted' },
  { name: 'META_APP_SECRET', why: 'incoming WhatsApp webhooks are rejected' },
  { name: 'NEXT_PUBLIC_SITE_URL', why: 'invite and payment links point to the wrong address' },
];

const set = (env: Env, name: string) => (env[name] ?? '').trim().length > 0;

export function checkEnv(env: Env = process.env): EnvReport {
  const errors: string[] = [];
  const warnings: string[] = [];

  for (const { name, why } of REQUIRED) {
    if (!set(env, name)) errors.push(`${name} is not set: ${why}.`);
  }

  if (set(env, 'ENCRYPTION_KEY') && !/^[0-9a-fA-F]{64}$/.test(env.ENCRYPTION_KEY!.trim())) {
    errors.push('ENCRYPTION_KEY must be 64 hex characters (32 bytes).');
  }

  const site = env.NEXT_PUBLIC_SITE_URL?.trim();
  if (site && !site.startsWith('https://')) {
    warnings.push('NEXT_PUBLIC_SITE_URL should start with https:// in production.');
  }

  if (!set(env, 'CRON_SECRET') && !set(env, 'AUTOMATION_CRON_SECRET')) {
    errors.push('CRON_SECRET / AUTOMATION_CRON_SECRET are not set: billing, automation and flow jobs answer 503.');
  }

  const liveKeys = set(env, 'RAZORPAY_KEY_ID') && set(env, 'RAZORPAY_KEY_SECRET');
  if (!liveKeys && env.PAYMENTS_DUMMY === 'true') {
    warnings.push('PAYMENTS_DUMMY=true: plans can be activated without paying. Set Razorpay keys before taking real customers.');
  } else if (!liveKeys) {
    warnings.push('No Razorpay keys and PAYMENTS_DUMMY is off: paid checkouts are refused (100% codes still work).');
  }

  if (!set(env, 'BILLING_NOTIFY_TEMPLATE')) {
    warnings.push('BILLING_NOTIFY_TEMPLATE is not set: renewal reminders are not sent on WhatsApp.');
  }
  if (set(env, 'WHATSAPP_TEMPLATES_DRY_RUN')) {
    warnings.push('WHATSAPP_TEMPLATES_DRY_RUN is set: template messages are NOT really sent.');
  }
  if (env.RATE_LIMIT_STORE === 'memory') {
    warnings.push('RATE_LIMIT_STORE=memory: rate limits are per instance and do not hold on Vercel.');
  }

  return { errors, warnings };
}

export function logEnvReport(report: EnvReport): void {
  for (const e of report.errors) console.error(`[config] ${e}`);
  for (const w of report.warnings) console.warn(`[config] ${w}`);
}
