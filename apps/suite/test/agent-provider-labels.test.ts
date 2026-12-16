// AUTHORED-BY Claude Opus 5.5
import { describe, expect, it } from "vitest";
import { providerName, providerTabLabels } from "../src/apps/agent/lib/accounts";

describe("provider names", () => {
  it("uses the accounts screen's names, humanises plain identifiers and hides anything else", () => {
    expect(providerName("gmail")).toBe("Gmail");
    expect(providerName("graph-mail")).toBe("Microsoft Mail");
    expect(providerName("matrix_bot")).toBe("Matrix bot");
    expect(providerName("telegram")).toBe("Telegram");
    expect(providerName("signal-cli")).toBe("Signal cli");
    expect(providerName("toString")).toBe("ToString");
    expect(providerName("https://example.org/x")).toBe("Other");
  });

  it("gives every provider its own tab label, numbering providers that share a name", () => {
    expect([
      ...providerTabLabels([
        "gmail",
        "matrix",
        "telegram",
        "gmail",
        "graph-teams",
        "microsoft_teams",
        "a/b",
        "c/d",
      ]),
    ]).toEqual([
      ["gmail", "Gmail"],
      ["matrix", "Matrix"],
      ["telegram", "Telegram"],
      ["graph-teams", "Microsoft Teams"],
      ["microsoft_teams", "Microsoft Teams (2)"],
      ["a/b", "Other"],
      ["c/d", "Other (2)"],
    ]);
    expect(providerTabLabels([]).size).toBe(0);
  });
});
