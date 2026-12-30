// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { openContext } from "../src/context.ts";
import { FORMAL } from "../src/names.ts";
import proofs from "../src/parts/proofs.ts";
import terms from "../src/parts/terms.ts";
import { theoremsIn } from "../src/proofs/theorems.ts";

const RESULTS = `${FORMAL}/lean/results.ttl`;

/** Replace the one place where `before` stands in the results. */
function changed(before: string, after: string) {
  const [start, end, ...more] = openContext().read(RESULTS).split(before);
  expect(more).toEqual([]);
  expect(end).toBeDefined();
  return openContext(undefined, { [RESULTS]: start + after + end });
}
const faults = async (context: ReturnType<typeof openContext>) =>
  ((await proofs.run(context)).findings ?? []).map(({ where, what }) => `${where} ${what}`);

describe("the proof results", () => {
  it("name theorems that exist and leave no guarantee out", async () => {
    expect(await faults(openContext())).toEqual([]);
  });

  it("refuse a theorem that no file states", async () => {
    const context = changed('"Answerable.g4_exact_approval"', '"Answerable.g4_exact_approvals"');
    expect(await faults(context)).toEqual([
      "https://answerableagents.org/ns/proof/G-4 there is no theorem Answerable.g4_exact_approvals",
    ]);
  });

  it("refuse a guarantee, or a part of one, without a result", async () => {
    const at = "proof:entry-email-G-2 a ans:ProofResult ;\n    ans:resultFor guarantee:G-";
    expect(await faults(changed(`${at}2 `, `${at}1 `))).toEqual([
      "G-2 has no proof result for https://answerableagents.org/ns/config/entry-email/0.1",
    ]);
    const part =
      "proof:G-5-second a ans:ProofResult ;\n    ans:resultFor <https://answerableagents.org/ns/guarantee/G-5/";
    expect(await faults(changed(`${part}2>`, `${part}1>`))).toContain(
      "G-5/2 has no proof result for the architecture",
    );
  });

  it("give Lean the premises, rules and other conditions to compare", async () => {
    const line = "theorem_premises Answerable.g5_recorded_first ";
    const text = async (from: ReturnType<typeof openContext>) =>
      (await proofs.run(from)).files?.[0]?.text;
    expect(await text(openContext())).toContain(
      `${line}[Mediated, follows] rules [recordFirst] others 0\n`,
    );
    const more = changed(
      'ans:satisfiedBy "Answerable.G5Needs.not_vacuous" ;\n    ans:underPremise premise:follows, premise:Mediated ;',
      'ans:underPremise premise:follows ;\n    ans:furtherCondition "Every action was a good one" ;',
    );
    expect(await text(more)).toContain(`${line}[follows] rules [recordFirst] others 1\n`);
  });

  it("have Lean check that a configuration keeps the rules of what is applied to it", async () => {
    const text = (await proofs.run(openContext())).files?.[0]?.text;
    expect(text).toContain(
      "example : (Configurations.rulesOf Generated.publicRead_0_1).stop = true := rfl\n",
    );
    expect(text).not.toContain("statusFresh = true");
  });

  it("refuse to apply a result about something else", async () => {
    const context = changed(
      'ans:appliesResult proof:G-6 ;\n    ans:premiseMetWhen "`KeysAreParties` holds when the modeled lookup',
      'ans:appliesResult proof:G-4 ;\n    ans:premiseMetWhen "`KeysAreParties` holds when the modeled lookup',
    );
    expect(await faults(context)).toEqual([
      "https://answerableagents.org/ns/proof/baseline-G-6 is proved for G-6, and https://answerableagents.org/ns/proof/G-4 is proved for G-4",
    ]);
  });

  it("refuse to apply a result about another sentence", async () => {
    const context = changed(
      "status:proved ;\n    ans:appliesResult proof:G-2-items",
      "status:proved ;\n    ans:appliesResult proof:G-2-text",
    );
    expect(await faults(context)).toEqual([
      "https://answerableagents.org/ns/proof/baseline-G-2-items https://answerableagents.org/ns/proof/G-2-text is about another statement",
    ]);
  });

  it("refuse a proved result without a theorem", async () => {
    const context = changed('    ans:theorem "Answerable.g4_exact_approval" ;\n', "");
    const { findings = [] } = await terms.run(context);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.what).toContain("A result shows something by a theorem");
  });
});

it("finds theorems by their full name, outside comments", () => {
  const source = [
    "namespace A.B",
    "section",
    "theorem one : True := trivial",
    "end",
    "/- theorem two : True -/",
    "namespace C",
    "theorem D.three {n : Nat} : True := trivial",
    "end C",
    "end A.B",
    "theorem four",
  ].join("\n");
  expect(theoremsIn(source)).toEqual(["A.B.one", "A.B.C.D.three", "four"]);
});
