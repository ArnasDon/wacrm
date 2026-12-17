import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // A message's journey is followed through @/lib/observability/log, which
    // carries the company and masks phones; console does neither.
    files: [
      "src/lib/whatsapp/{webhook-processing,send-message}*.ts",
      "src/lib/automations/engine*.ts",
      "src/lib/flows/engine*.ts",
    ],
    rules: { "no-console": "error" },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Vendored minified opus-recorder encoder worker (served statically).
    "public/opus/**",
    // Local-only scratch dirs the Supabase CLI writes on `supabase
    // start` (bundled Edge Runtime source, branch snapshots) — already
    // in supabase/.gitignore, but ESLint's flat config doesn't read
    // nested .gitignore files, so without this a local `supabase
    // start` makes the next `pnpm lint` fail on minified vendor code
    // that was never part of this project.
    "supabase/.temp/**",
    "supabase/.branches/**",
    // Same story for Playwright's output. These only appear after a
    // failing run (that is when the HTML report and its trace viewer
    // get written), so the symptom is backwards from what you would
    // guess: you fix the failing test, run lint, and lint now fails on
    // hundreds of errors in a minified CodeMirror bundle. They are in
    // .gitignore, which ESLint does not read here.
    "playwright-report/**",
    "test-results/**",
  ]),
]);

export default eslintConfig;
