// AUTHORED-BY Claude Opus 5.6
// The threat models cite clauses, assumptions, adversaries and threats by identifier in several
// tables. These tests keep the tables, the two documents and the other specifications in step.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import test from "node:test";

const specs = new URL("../../../docs/specs/agent/", import.meta.url);
const read = (file) => readFileSync(new URL(file, specs), "utf8");
const text = read("07-threat-model.md");
const baseline = read("22-baseline-threat-model.md");
const mortgage = read("31-mortgage-threat-model.md");

const rows = (prefix) =>
  text
    .split("\n")
    .filter((line) => new RegExp(`^\\| ${prefix}-\\d+ \\|`).test(line))
    .map((line) => line.slice(2, -2).split(" | "));
const byNumber = (a, b) => Number(a.split("-")[1]) - Number(b.split("-")[1]);
const adversaries = rows("ADV");
const assumptions = rows("ASM");
const guarantees = rows("G");
// A threat keeps its number and sits in the table of the boundary it crosses.
const threats = rows("TH").sort(([a], [b]) => byNumber(a, b));
const idsOf = (table) => table.map(([id]) => id);

/** Every identifier with this prefix in a cell, with "X-1 to X-3" written out. */
function cited(cell, prefix) {
  const found = new Set();
  const pattern = new RegExp(`\\b${prefix}-(\\d+)[a-z]?(?: to ${prefix}-(\\d+)[a-z]?)?\\b`, "g");
  for (const [, first, last = first] of cell.matchAll(pattern))
    for (let n = Number(first); n <= Number(last); n++) found.add(`${prefix}-${n}`);
  return [...found];
}
test("every clause the threat models cite is defined in the family", () => {
  const defined = new Set();
  for (const file of readdirSync(specs).filter((name) => name.endsWith(".md")))
    for (const [, id] of read(file).matchAll(
      /^- \*\*([A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*-\d+[a-z]?)\b/gm,
    ))
      defined.add(id);
  const local = new Set([adversaries, assumptions, guarantees, threats].flatMap(idsOf));
  local.add("SHA-256"); // the digest algorithm, not a clause
  const body = text.slice(0, text.indexOf("\n## References")) + baseline + mortgage;
  const missing = [...body.matchAll(/\b(?:CORE-[A-Z]+|[A-Z]{1,3})-\d+[a-z]?\b/g)]
    .map(([id]) => id)
    .filter((id) => !defined.has(id) && !local.has(id));
  assert.deepEqual([...new Set(missing)], []);
});

test("identifiers run in order without a gap", () => {
  for (const [prefix, table, count] of [
    ["ADV", adversaries, 7],
    ["ASM", assumptions, 16],
    ["G", guarantees, 7],
    ["TH", threats, 55],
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

const answers = ["Prevented", "Bounded", "Evidenced", "Assumed", "Open", "Does not arise"];

test("each threat names a known adversary and one of the defined answers", () => {
  for (const [id, , adversary, answer, , , remains] of threats) {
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

test("references and open questions point at something", () => {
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

const between = (from, to) => text.slice(text.indexOf(from), text.indexOf(to));
const layers = between("### 13.1 ", "### 13.2 ")
  .split("\n")
  .filter((line) => line.startsWith("| ") && !line.startsWith("| Layer |"))
  .map((line) => line.slice(2, -2).split(" | "));
const variesWith = new Map(threats.map(([id, , , , varies]) => [id, varies.split(", ")]));
const threatsVaryingWith = (choice) =>
  [...variesWith].filter(([, choices]) => choices.includes(choice)).map(([id]) => id);
const byLayer = [...variesWith.keys()].filter((id) =>
  variesWith.get(id).some((choice) => layers.some(([layer]) => layer === choice)),
);

test("section 13 lists the threats that the threat tables say vary with each choice", () => {
  assert.equal(layers.length, 11);
  for (const [layer, , , listed] of layers)
    assert.deepEqual(listed.split(", "), threatsVaryingWith(layer), layer);
  const prose = between("### 13.2 ", "### 13.4 ").replace(/\s+/g, " ");
  for (const [choice, phrase] of [
    ["Mandate", "The threats that vary with it are"],
    ["Domain profile", "The threats that vary with it are"],
    ["Deployment", "The threats that vary with the deployment are"],
  ])
    assert.ok(prose.includes(`${phrase} ${threatsVaryingWith(choice).join(", ")}.`), choice);
  const known = [...layers.map(([layer]) => layer), "Mandate", "Domain profile", "Deployment"];
  for (const [id, choices] of variesWith)
    assert.ok(
      choices.join() === "Fixed" || choices.every((choice) => known.includes(choice)),
      `${id} varies with ${choices}`,
    );
});

test("the counts of threats in the prose are right", () => {
  const fixed = threatsVaryingWith("Fixed").length;
  const others = threats.length - byLayer.length;
  const flat = (value) => value.replace(/\s+/g, " ");
  assert.ok(
    flat(text).includes(
      `Of the ${threats.length} threats, ${others} get the same answer whatever the profiles`,
    ),
  );
  assert.ok(
    flat(text).includes(
      `For ${fixed} of those nothing is configurable, and ${others - fixed} vary only with the mandate, the domain profile or the deployment. The other ${byLayer.length} vary with a layer.`,
    ),
  );
  assert.ok(flat(baseline).includes(`and ${threats.length} threats (TH)`));
  assert.ok(flat(baseline).includes(`Of those threats, ${byLayer.length} vary with the profile`));
  assert.ok(flat(baseline).includes(`The other ${others} are answered there`));
});

const baselineProfiles = [...read("20-baseline.md").matchAll(/^\| [^|]+ \| `([^`]+)` \|/gm)]
  .slice(0, 11)
  .map(([, profile]) => profile);

test("the baseline answers every threat that varies with a layer, and no other", () => {
  const answered = baseline
    .split("\n")
    .filter((line) => /^\| TH-\d+ /.test(line) && !/^\| TH-\d+,/.test(line))
    .map((line) => line.slice(2, -2).split(" | "));
  assert.deepEqual(answered.map(([threat]) => threat.split(" ")[0]).sort(byNumber), byLayer);
  for (const [threat, answer, how, remains, run] of answered) {
    assert.ok(
      answers.some((known) => answer.startsWith(known)),
      `${threat}: ${answer}`,
    );
    assert.ok(how && remains && run, threat);
    for (const [, scenario, other] of run.matchAll(/`([^`]+)`(?: † \(`([^`]+)`\))?/g)) {
      const file = new URL(
        `../../../packages/agent-reference/traces/${scenario}--baseline.json`,
        import.meta.url,
      );
      assert.ok(existsSync(file), `${threat} cites the run ${scenario}`);
      const { layers: profiles } = JSON.parse(readFileSync(file, "utf8")).configuration;
      const differs = Object.entries(profiles)
        .filter(([layer]) => layer !== "settlement")
        .map(([, profile]) => profile)
        .filter((profile) => !baselineProfiles.includes(profile));
      assert.deepEqual(differs, other ? [other] : [], `${threat}: profiles of ${scenario}`);
    }
  }
});

test("the baseline threat model covers the profiles that the baseline selects", () => {
  const selected = (document) => {
    const start = document.indexOf("| Layer | Profile |");
    return [
      ...document
        .slice(start, document.indexOf("\n\n", start))
        .matchAll(/^\| ([^|]+) \| (`[^`]+`) \|/gm),
    ].map(([, layer, profile]) => `${layer} ${profile}`);
  };
  assert.equal(selected(baseline).length, 11);
  assert.deepEqual(selected(baseline), selected(read("20-baseline.md")));
});

test("the mortgage threat model accounts for every threat that varies with a layer once", () => {
  const flat = mortgage.replace(/\s+/g, " ");
  const changed = mortgage
    .split("\n")
    .filter((line) => /^\| TH-\d+ /.test(line))
    .map((line) => line.slice(2, -2).split(" | "));
  for (const [threat, answer, changes, remains] of changed) {
    assert.ok(
      answers.some((known) => answer.startsWith(known)),
      `${threat}: ${answer}`,
    );
    assert.ok(changes && remains, threat);
  }
  const ids = changed.map(([threat]) => threat.split(" ")[0]);
  const same = cited(flat.match(/the baseline's answer holds as written: ([^.]+)\./)[1], "TH");
  assert.deepEqual([...ids, ...same].sort(byNumber), byLayer);
  assert.equal(new Set([...ids, ...same]).size, byLayer.length);
  assert.ok(flat.includes(`has ${byLayer.length} threats that vary with a layer`));
  assert.equal(ids.length, 16); // "For these 16"
  assert.equal(same.length, 10); // "For the other ten"
});

test("the mortgage threat model covers the profiles that MG-4 moves to version 0.2", () => {
  const rule = read("30-profile-mortgage.md").replace(/\s+/g, " ");
  const moved = rule.match(/selects version 0\.1 of them: ([^.]+)\./)[1].match(/`[^`]+`/g);
  const start = mortgage.indexOf("| Layer | Profile |");
  const listed = [
    ...mortgage
      .slice(start, mortgage.indexOf("\n\n", start))
      .matchAll(/^\| [^|]+ \| (`[^`]+`) \|/gm),
  ].map(([, profile]) => profile);
  assert.equal(listed.length, 6);
  assert.deepEqual(listed.sort(), moved.sort());
});
