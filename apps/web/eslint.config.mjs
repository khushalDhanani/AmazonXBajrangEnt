import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import prettier from "eslint-config-prettier/flat";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ["**/*.{ts,tsx,js,jsx,mjs,mts}"],
    ignores: ["src/server/**", "src/app/api/**", "app/api/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "cn",
              message:
                'Import cn from "@/lib/utils": it knows the project type scale (text-body, text-caption, ...).',
            },
            {
              name: "@amazonxbaj/spapi",
              message:
                "@amazonxbaj/spapi is server-only and may only be imported from apps/web/src/server/** or app/api/**.",
            },
          ],
          patterns: [
            {
              group: ["@amazonxbaj/spapi/*"],
              message:
                "@amazonxbaj/spapi is server-only and may only be imported from apps/web/src/server/** or app/api/**.",
            },
          ],
        },
      ],
    },
  },
  {
    // Synthetic fixtures and test helpers must never reach application code.
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/__tests__/**"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "@amazonxbaj/shared/testing",
              message: "Synthetic test fixtures: import them only from tests.",
            },
            {
              name: "@amazonxbaj/db/testing",
              message: "Test database helpers: import them only from tests.",
            },
          ],
        },
      ],
    },
  },
  prettier,
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts"]),
]);

export default eslintConfig;
