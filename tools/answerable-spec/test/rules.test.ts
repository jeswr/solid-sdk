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

  it("are refused when two of them give way to each other", async () => {
    const { findings } = await changed(
      "rule:resolution-denied a ans:CheckRule;",
      "rule:resolution-denied ans:givesWayTo rule:resolution-unavailable.\nrule:resolution-denied a ans:CheckRule;",
    );
    expect(findings?.map(({ where, what }) => `${where.split("/").at(-1)} ${what}`).sort()).toEqual(
      ["resolution-denied gives way to itself", "resolution-unavailable gives way to itself"],
    );
  });

  it("are refused when they give way to something that is not a rule", async () => {
    const { findings } = await changed(
      "ans:givesWayTo rule:resolution-denied,",
      "ans:givesWayTo rule:resolution-lost,",
    );
    expect(findings?.map(({ what }) => what)).toEqual([
      "gives way to https://answerableagents.org/ns/rule/resolution-lost, which is not a check rule",
    ]);
  });

  it("are refused when a version is both covered and excluded", async () => {
    const { findings } = await changed(
      "ans:excludesVersion ",
      "ans:coversVersion <https://answerableagents.org/ns/config/baseline/0.1>; ans:excludesVersion ",
    );
    expect(findings?.map(({ where }) => where.split("/").at(-1))).toEqual(["trust-roots"]);
  });

  it("are refused when a pair without an order has one", async () => {
    const { findings } = await changed(
      "ans:noOrderWith rule:resolution-denied;",
      "ans:noOrderWith rule:resolution-denied; ans:givesWayTo rule:resolution-denied;",
    );
    expect(findings?.map(({ where }) => where.split("/").at(-1))).toEqual(["resolution-conflict"]);
  });

  it("are refused in another graph while they wait for their review", async () => {
    const flow = `${FORMAL}/flows/test.ttl`;
    const { findings } = await part.run(
      openContext(undefined, {
        [flow]: `<https://example.org/step> <https://example.org/uses>
          <https://answerableagents.org/ns/rule/resolution>, <https://answerableagents.org/ns/rule/under-test> .`,
        [`${FORMAL}/rules/test.ttl`]: `<https://answerableagents.org/ns/rule/under-test>
          <http://www.w3.org/2003/06/sw-vocab-status/ns#term_status> "testing" .`,
      }),
    );
    expect(findings).toEqual([
      {
        where: flow,
        what: "uses https://answerableagents.org/ns/rule/under-test, which has not passed its review",
      },
    ]);
  });
});
