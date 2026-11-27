import { describe, expect, it } from "vitest";
import { cn } from "../lib/utils";

describe("cn", () => {
  it("keeps a type-scale size next to a text colour", () => {
    expect(cn("text-body text-muted-foreground")).toBe("text-body text-muted-foreground");
    expect(cn("text-caption font-medium", "text-status-success-fg")).toBe(
      "text-caption font-medium text-status-success-fg",
    );
  });

  it("still lets a later size or colour override an earlier one", () => {
    expect(cn("text-body", "text-caption")).toBe("text-caption");
    expect(cn("text-lead text-foreground", "text-title")).toBe("text-foreground text-title");
    expect(cn("text-muted-foreground", "text-primary")).toBe("text-primary");
  });
});
