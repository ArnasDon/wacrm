// Runs once when a server instance starts (Next.js instrumentation hook).
// In production it writes any configuration problem to the logs, so a
// missing Vercel variable is visible in the function logs straight away.

export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  if (process.env.NODE_ENV !== 'production') return;
  const { checkEnv, logEnvReport } = await import('./lib/env-check');
  logEnvReport(checkEnv());
}
