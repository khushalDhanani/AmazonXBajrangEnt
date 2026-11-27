import eslint from "@eslint/js";
import prettier from "eslint-config-prettier/flat";
import tseslint from "typescript-eslint";

export default tseslint.config(
  eslint.configs.recommended,
  ...tseslint.configs.strict,
  prettier,
  {
    // Synthetic fixtures and test helpers must never reach application code.
    files: ["src/**/*.ts"],
    ignores: ["src/**/__tests__/**"],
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
  {
    ignores: ["dist/**", "drizzle/**"],
  },
);
