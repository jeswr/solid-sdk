// AUTHORED-BY Claude Opus 5.6
// The threat model cites clauses, assumptions, adversaries and threats by identifier in several
// tables. These tests keep the tables in step with each other and with the other specifications.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

const specs = new URL("../../../docs/specs/agent/", import.meta.url);
const read = (file) => readFileSync(new URL(file, specs), "utf8");
const text = read("07-threat-model.md");

const rows = (prefix) =>
  text
    .split("\n")
    .filter((line) => new RegExp(`^\\| ${prefix}-\\d+ \\|`).test(line))
    .map((line) => line.slice(2, -2).split(" | "));
const adversaries = rows("ADV");
const assumptions = rows("ASM");
const guarantees = rows("G");
const threats = rows("TH");
const idsOf = (table) => table.map(([id]) => id);

/** Every identifier with this prefix in a cell, with "X-1 to X-3" written out. */
function cited(cell, prefix) {
  const found = new Set();
  const pattern = new RegExp(`\\b${prefix}-(\\d+)[a-z]?(?: to ${prefix}-(\\d+)[a-z]?)?\\b`, "g");
  for (const [, first, last = first] of cell.matchAll(pattern))
    for (let n = Number(first); n <= Number(last); n++) found.add(`${prefix}-${n}`);
  return [...found];
}
const byNumber = (a, b) => Number(a.split("-")[1]) - Number(b.split("-")[1]);

test("every clause the threat model cites is defined in the family", () => {
  const defined = new Set();
  for (const file of readdirSync(specs).filter((name) => name.endsWith(".md")))
    for (const [, id] of read(file).matchAll(
      /^- \*\*([A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*-\d+[a-z]?)\b/gm,
    ))
      defined.add(id);
  const local = new Set([adversaries, assumptions, guarantees, threats].flatMap(idsOf));
  const body = text.slice(0, text.indexOf("\n## References"));
  const missing = [...body.matchAll(/\b(?:CORE-[A-Z]+|[A-Z]{1,3})-\d+[a-z]?\b/g)]
    .map(([id]) => id)
    .filter((id) => !defined.has(id) && !local.has(id));
  assert.deepEqual([...new Set(missing)], []);
});

test("identifiers run in order without a gap", () => {
  for (const [prefix, table, count] of [
    ["ADV", adversaries, 7],
    ["ASM", assumptions, 14],
    ["G", guarantees, 7],
    ["TH", threats, 44],
  ])
    assert.deepEqual(
      idsOf(table),
      Array.from({ length: count }, (_, i) => `${prefix}-${i + 1}`),
    );
});

test("the assumption table and the guarantee table state the same dependencies", () => {
  const all = idsOf(guarantees);
  const broken = new Map(
    assumptions.map(([id, , fails]) => [id, fails.startsWith("All") ? all : cited(fails, "G")]),
  );
  for (const [id, , , restsOn] of guarantees)
    assert.deepEqual(
      cited(restsOn, "ASM").sort(byNumber),
      [...broken].filter(([, failed]) => failed.includes(id)).map(([assumption]) => assumption),
      id,
    );
});

test("each threat names a known adversary and one of the defined answers", () => {
  const answers = ["Prevented", "Bounded", "Evidenced", "Assumed", "Open", "Does not arise"];
  for (const [id, , adversary, answer, , remains] of threats) {
    const names = adversary.split(", ");
    assert.ok(
      names.every((name) => idsOf(adversaries).includes(name)),
      `${id} names ${adversary}`,
    );
    assert.ok(
      answers.some((known) => answer.startsWith(known)),
      `${id} answers ${answer}`,
    );
    if (answer.startsWith("Assumed")) assert.match(answer, /ASM-\d+/, id);
    assert.ok(remains, `${id} says nothing about what remains`);
  }
});

test("the crosswalk covers all six STRIDE categories and all ten OWASP entries", () => {
  const start = text.indexOf("| List entry | Threats here |");
  const crosswalk = text.slice(start, text.indexOf("\n\n", start));
  for (const category of [
    "Spoofing",
    "Tampering",
    "Repudiation",
    "Information disclosure",
    "Denial of service",
    "Elevation of privilege",
  ])
    assert.match(crosswalk, new RegExp(`^\\| ${category} \\| TH-`, "m"));
  for (let n = 1; n <= 10; n++)
    assert.match(crosswalk, new RegExp(`^\\| ASI${String(n).padStart(2, "0")} .* \\| TH-`, "m"));
});

test("references and proposals point at something", () => {
  const [body, references] = text.split("\n## References");
  const listed = [...references.matchAll(/^(\d+)\. /gm)].map(([, n]) => Number(n));
  const used = new Set([...body.matchAll(/\[(\d+)\](?!\()/g)].map(([, n]) => Number(n)));
  assert.deepEqual(
    [...used].sort((a, b) => a - b),
    listed,
  );
  const questions = body.slice(body.indexOf("## Open questions"));
  for (const [, n] of body.matchAll(/open\s+question\s+(\d+)/gi))
    assert.match(questions, new RegExp(`^${n}\\. \\*\\*`, "m"));
});
