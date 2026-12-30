// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { openContext } from "../src/context.ts";
import { FORMAL } from "../src/names.ts";
import part from "../src/parts/rules.ts";

const RULES = `${FORMAL}/rules/21-trust-roots.ttl`;

async function changed(before: string, after: string) {
  const text = openContext().read(RULES);
  expect(text).toContain(before);
  return part.run(openContext(undefined, { [RULES]: text.replace(before, after) }));
}

describe("the check rules", () => {
  it("give the reason codes that their clauses print", async () => {
    const { findings } = await part.run(openContext());
    expect(findings).toEqual([]);
  });

  it.each([
    ["a field", "r:indeterminate-policy", "r:stale-data", "resolution-conflict"],
    ["a table of verdicts", "r:prohibited", "r:stale-data", "resolution-denied"],
  ])("are refused for another code in %s", async (_, before, after, rule) => {
    const { findings } = await changed(before, after);
    expect(findings?.map(({ where }) => where.split("/").at(-1))).toEqual([rule]);
  });

  it("are refused when no clause is linked to them", async () => {
    const { findings } = await changed(
      "rule:resolution-conflict a",
      'rule:nobody a ans:CheckRule; ans:appliesUnder under:trust-roots; rdfs:comment "Test.".\nrule:resolution-conflict a',
    );
    expect(findings?.map(({ what }) => what)).toEqual(["no clause is linked to this rule"]);
  });

  it("are refused when they do not say which versions they hold for", async () => {
    const { findings } = await changed(
      "rule:resolution-conflict a ans:CheckRule; ans:appliesUnder under:trust-roots;",
      "rule:resolution-conflict a ans:CheckRule;",
    );
    expect(findings?.map(({ where }) => where.split("/").at(-1))).toEqual(["resolution-conflict"]);
  });
});
