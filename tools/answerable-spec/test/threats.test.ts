// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { openContext } from "../src/context.ts";
import { FORMAL, SPECS } from "../src/names.ts";
import { allParts } from "../src/parts.ts";
import { inspect } from "../src/run.ts";

const parts = await allParts();
const MODEL = `${FORMAL}/threats/threat-model.ttl`;
const BASELINE = `${FORMAL}/threats/baseline.ttl`;

/** Change one text after the entry that `entry` names, and run one part. */
async function changed(part: string, file: string, entry: string, before: string, after: string) {
  const text = openContext().read(file);
  const start = text.indexOf(`${entry} a ans:`);
  const at = text.indexOf(before, start);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(at).toBeGreaterThan(start);
  expect(text.slice(start, at)).not.toContain("\n\n");
  const context = openContext(undefined, {
    [file]: text.slice(0, at) + after + text.slice(at + before.length),
  });
  return inspect(
    parts.filter(({ name }) => name === part),
    context,
  );
}
const answer = (id: string) => `<https://answerableagents.org/ns/threat-model/baseline/0.1/${id}>`;

describe("the shapes of the threat model refuse", () => {
  it.each([
    [
      "a threat with no adversary",
      MODEL,
      "threat:TH-1",
      "    ans:byAdversary adversary:ADV-1;\n",
      "",
      "names an adversary",
    ],
    [
      "a second answer",
      MODEL,
      "threat:TH-1",
      "ans:variesWith",
      "ans:answerCases ( [ ans:answer answer:open ] ); ans:variesWith",
      "one answer",
    ],
    [
      "a prevented threat that names no clause",
      MODEL,
      "threat:TH-16",
      "ans:reliesOnClause ",
      "ans:clauseWas ",
      "names a clause",
    ],
    [
      "a prevented case that names no assumption",
      BASELINE,
      answer("TH-8"),
      "ans:answer answer:prevented;",
      "ans:answer answer:prevented ] [ ans:answer answer:prevented ] [ ans:answer answer:prevented;",
      "incomplete",
    ],
    [
      "an assumed answer that names no assumption",
      MODEL,
      "threat:TH-34",
      "ans:restsOn assumption:ASM-10",
      'ans:qualification "by hope"',
      "incomplete",
    ],
    [
      "a printed order with a clause left out",
      MODEL,
      "threat:TH-14",
      "ans:printedOrder (c:CORE-E-13 ",
      "ans:printedOrder (",
      "other clauses",
    ],
    [
      "a guarantee whose parts rest on something else",
      MODEL,
      "guarantee:G-5",
      "assumption:ASM-12, ",
      "",
      "other assumptions",
    ],
  ])("%s", async (_, file, entry, before, after, message) => {
    const { findings } = await changed("terms", file, entry, before, after);
    expect(findings.length).toBeGreaterThan(0);
    expect(findings.map(({ what }) => what).join("\n")).toContain(message);
  });
});

describe("the check of the threat model reports", () => {
  it.each([
    [
      "a threat that starts to vary with a layer and has no answer in the baseline",
      MODEL,
      "threat:TH-3",
      "ans:reliesOnClause",
      "ans:variesWith choice:identity; ans:reliesOnClause",
      "needs one answer to TH-3",
    ],
    [
      "an answer to a threat that varies with no layer",
      MODEL,
      "threat:TH-2",
      "ans:variesWith choice:authenticity;",
      "",
      "answers TH-2, which varies with no layer",
    ],
    [
      "a text that names a threat without a link",
      MODEL,
      "threat:TH-2",
      "ans:remainsSee threat:TH-34, ",
      "ans:remainsSee ",
      "names ",
    ],
    [
      "a run that is not recorded",
      BASELINE,
      answer("TH-34"),
      '"mortgage-main"',
      '"mortgage-other"',
      "not recorded",
    ],
    [
      "trust in a profile that the configuration does not select",
      BASELINE,
      answer("trust/jws"),
      "authenticity/jws/0.1",
      "authenticity/data-integrity/0.1",
      "other profiles than selected",
    ],
  ])("%s", async (_, file, entry, before, after, message) => {
    const { findings } = await changed("threats", file, entry, before, after);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.what).toContain(message);
  });

  it("one fact in every table that shows it", async () => {
    // G-1 no longer rests on ASM-1, so the rows of both change.
    const { drift } = await changed("threats", MODEL, "guarantee:G-1", "assumption:ASM-1, ", "");
    const file = `${SPECS}/07-threat-model.md`;
    const now = openContext().read(file).split("\n");
    const rows = (drift.get(file) ?? "").split("\n").filter((line, i) => line !== now[i]);
    expect(rows.map((row) => row.split(" | ")[0])).toEqual(["| ASM-1", "| G-1"]);
  });

  it("a guarantee that a check no longer supports", async () => {
    const path = `${FORMAL}/threats/checks.ttl`;
    const text = openContext().read(path);
    const without = text.replace("guarantee:G-3, guarantee:G-7", "guarantee:G-3");
    expect(without).not.toBe(text);
    const { drift } = await inspect(
      parts.filter(({ name }) => name === "threats"),
      openContext(undefined, { [path]: without }),
    );
    const file = `${SPECS}/07-threat-model.md`;
    const now = openContext().read(file).split("\n");
    const rows = (drift.get(file) ?? "").split("\n").filter((line, i) => line !== now[i]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatch(/^\| Inbound 3\. Mandate .* \| G-3 \|$/);
  });

  it("a guarantee that no check supports", async () => {
    const path = `${FORMAL}/threats/checks.ttl`;
    const text = openContext().read(path);
    const without = text.replace(
      "ans:supportsGuarantee guarantee:G-5",
      "rdfs:seeAlso guarantee:G-5",
    );
    expect(without).not.toBe(text);
    const { findings } = await inspect(
      parts.filter(({ name }) => name === "terms"),
      openContext(undefined, { [path]: without }),
    );
    expect(findings.map(({ what }) => what).join()).toContain("supports this guarantee");
  });
});
