import { loadEnv } from "vite";
import { defineConfig } from "vitest/config";

const localEnv = loadEnv("test", process.cwd(), "");

// Three projects, split by file extension.
//
//   *.test.ts   → node    — the long-standing suite: pure logic, route
//                           handlers, SQL helpers. Untouched.
//   *.test.tsx  → jsdom   — React component tests, which need a DOM.
//   *.db.test.ts → node   — against a real local Supabase (src/test/db).
//                           Needs `.env.local` with a loopback URL and
//                           TEST_DB_URL; see docs/testing/db.md.
//
// Splitting by extension rather than by directory keeps the rule
// mechanical: there is nothing to remember or configure when adding a
// test, and no way to land a component test in the node project and
// spend an afternoon on a confusing "document is not defined".
export default defineConfig({
  resolve: {
    tsconfigPaths: true,
  },
  test: {
    // Dummy secrets — encryption.ts / webhook-signature.ts read these
    // at module load. Tests never hit a real Meta/Supabase service, so
    // any 32-byte hex / non-empty string will do; keep them lexically
    // identical to the CI build env so behaviour matches.
    env: {
      ENCRYPTION_KEY:
        "0000000000000000000000000000000000000000000000000000000000000000",
      META_APP_SECRET: "test-meta-app-secret",
    },
    clearMocks: true,

    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          environment: "node",
          include: ["src/**/*.test.ts"],
          exclude: ["**/node_modules/**", "src/**/*.db.test.ts"],
        },
      },
      {
        extends: true,
        test: {
          name: "dom",
          environment: "jsdom",
          include: ["src/**/*.test.tsx"],
          setupFiles: ["./src/test-setup.dom.ts"],
          // Renders pesados en jsdom: con la máquina ocupada los 5 s por
          // defecto dan rojos falsos (TEST-007).
          testTimeout: 20_000,
        },
      },
      {
        extends: true,
        test: {
          name: "db",
          environment: "node",
          include: ["src/**/*.db.test.ts"],
          env: {
            NEXT_PUBLIC_SUPABASE_URL: localEnv.NEXT_PUBLIC_SUPABASE_URL ?? "",
            NEXT_PUBLIC_SUPABASE_ANON_KEY: localEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
            SUPABASE_SERVICE_ROLE_KEY: localEnv.SUPABASE_SERVICE_ROLE_KEY ?? "",
            TEST_DB_URL: localEnv.TEST_DB_URL ?? "",
            AUTOMATION_CRON_SECRET: "test-cron-secret",
          },
          // Si no hay base local, se detiene aquí con la causa.
          globalSetup: ["./src/test/db/global-setup.ts"],
          // One shared database: files run one after another.
          fileParallelism: false,
          testTimeout: 30_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});
