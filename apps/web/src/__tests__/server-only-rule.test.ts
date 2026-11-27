import path from "node:path";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const webDir = path.resolve(import.meta.dirname, "../..");

describe("apps/web ESLint server-only rule", () => {
  const eslint = new ESLint({ cwd: webDir });

  it("forbids importing @amazonxbaj/spapi in client/page files", async () => {
    const results = await eslint.lintText(
      'import { createSpApiClient } from "@amazonxbaj/spapi";\nvoid createSpApiClient;\n',
      { filePath: path.join(webDir, "src/app/client-component.tsx") },
    );

    const messages = results.flatMap((result) => result.messages);
    expect(messages.some((msg) => msg.ruleId === "no-restricted-imports")).toBe(true);
  });

  it("allows importing @amazonxbaj/spapi inside src/server/** and app/api/**", async () => {
    const serverResults = await eslint.lintText(
      'import { createSpApiClient } from "@amazonxbaj/spapi";\nvoid createSpApiClient;\n',
      { filePath: path.join(webDir, "src/server/orders.ts") },
    );
    const apiResults = await eslint.lintText(
      'import { createSpApiClient } from "@amazonxbaj/spapi";\nvoid createSpApiClient;\n',
      { filePath: path.join(webDir, "src/app/api/orders/route.ts") },
    );

    const serverViolations = serverResults
      .flatMap((result) => result.messages)
      .filter((msg) => msg.ruleId === "no-restricted-imports");
    const apiViolations = apiResults
      .flatMap((result) => result.messages)
      .filter((msg) => msg.ruleId === "no-restricted-imports");

    expect(serverViolations).toHaveLength(0);
    expect(apiViolations).toHaveLength(0);
  });
});
