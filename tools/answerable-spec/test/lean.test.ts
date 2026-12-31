// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { openContext } from "../src/context.ts";
import { leanEnum, leanName, leanString } from "../src/lean/syntax.ts";
import { FORMAL, VOCAB } from "../src/names.ts";
import lean from "../src/parts/lean.ts";

async function files(changed: Record<string, string> = {}) {
  const result = await lean.run(openContext(undefined, changed));
  return Object.fromEntries((result.files ?? []).map(({ file, text }) => [file, text]));
}
const DECISIONS = `${FORMAL}/lean/Answerable/Generated/Decisions.lean`;

describe("the Lean data", () => {
  it("has every decision rule and follows a change to one", async () => {
    const path = `${FORMAL}/answerable-decision-semantics.ttl`;
    const source = openContext().read(path);
    const rule = "rule:refuse a ans:DecisionRule ; ans:gate gate:inbound ; ans:anyVerdict v:fail ;";
    expect(source).toContain(rule);
    const before = (await files())[DECISIONS] ?? "";
    expect(before.match(/\{ id := /g)).toHaveLength(17);
    // The third verdict of the check conversation refuses, whether or not the sender can cure it.
    expect(before).toMatch(
      /verdict := \.indeterminate,\s+reason := "missing-context", outcome := \.refuse, endsRun := true/,
    );
    expect(before).toMatch(
      /id := "conversation"[^}]*outcome := \.refuse[^}]*anyVerdict := \[\.fail, \.indeterminate\]/,
    );
    const after = (await files({ [path]: source.replace(rule, rule.replace("v:fail", "v:pass")) }))[
      DECISIONS
    ];
    expect(after).toBe(
      before.replace(/(id := "refuse"[\s\S]*?anyVerdict := )\[\.fail\]/, "$1[.pass]"),
    );
  });

  it("refuses a configuration that leaves a layer undecided", async () => {
    const path = `${VOCAB}/answerable-profiles.ttl`;
    const source = openContext().read(path);
    const choice = "        <https://answerableagents.org/ns/profile/transport/email/0.1>,\n";
    expect(source).toContain(choice);
    await expect(files({ [path]: source.replace(choice, "") })).rejects.toThrow(
      "entry-email/0.1 does not decide each layer once",
    );
  });
});

describe("Lean syntax", () => {
  it("names constructors, and refuses two with one name", () => {
    expect(["not-applicable", "P1", "a2a"].map(leanName)).toEqual(["notApplicable", "p1", "a2a"]);
    expect(() => leanName("1a")).toThrow("No Lean name");
    expect(() =>
      leanEnum("T", "", [
        ["a-b", ""],
        ["a b", ""],
      ]),
    ).toThrow("one name twice");
  });

  it("keeps text inside its comment and its string", () => {
    expect(leanEnum("T", "ends -/ here", [["a", "two\nlines"]])).toContain("ends - / here");
    expect(leanString('a "b"')).toBe('"a \\"b\\""');
    expect(() => leanString("a\u2028b")).toThrow("Not plain text");
  });
});
