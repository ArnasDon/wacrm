import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // Invariant #2: Only src/lib/db/repositories/ may import Mongoose models.
    files: ["src/**/*.ts", "src/**/*.tsx"],
    ignores: [
      "src/lib/db/repositories/**",
      "src/lib/db/models/**",
      "src/lib/db/**/*.test.ts",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "@/lib/db/models",
                "@/lib/db/models/*",
                "**/db/models",
                "**/db/models/*",
              ],
              message:
                "Only src/lib/db/repositories/ may import Mongoose models (Invariant #2).",
            },
          ],
        },
      ],
    },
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
  ]),
]);

export default eslintConfig;
