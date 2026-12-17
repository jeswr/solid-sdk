// AUTHORED-BY Codex GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.5
// Node 24 reads the internal TypeScript sources directly, including before a package build.
import SHACLValidator from "rdf-validate-shacl";
import { checkConsistency, checkOutline } from "../src/formal/check.ts";
import { refreshClauses } from "../src/formal/clauses.ts";
import { loadSemantics, proseClauses, readProse } from "../src/formal/load.ts";
import { compareTables, renderMarkdown, renderTables } from "../src/formal/render.ts";
import { packageText, process, readdirSync, writeFileSync } from "../src/platform/index.ts";

const prose = readProse(packageText);
const clauses = proseClauses(prose);
if (process.argv.includes("--write-clauses")) {
  const path = "../../docs/specs/agent/formal/answerable-clauses.ttl";
  const text = await refreshClauses(packageText(path), clauses);
  writeFileSync(new URL(`../${path}`, import.meta.url), text);
  console.log(`Wrote ${clauses.length} clauses`);
  process.exit(0);
}
const model = loadSemantics(packageText);
if (process.argv.includes("--markdown")) {
  console.log(renderMarkdown(renderTables(model)));
} else if (process.argv.includes("--compare")) {
  console.log(JSON.stringify(compareTables(renderTables(model), prose, clauses), null, 2));
} else {
  const report = await new SHACLValidator(model.shapes).validate(model.data);
  console.log(`SHACL: ${report.results.length} findings`);
  for (const item of report.results.slice(0, 3))
    console.log(item.focusNode?.value, item.path?.value, item.message[0]?.value);
  console.log(
    `Model: ${model.clauses.length} clauses, ${model.rules.length} decision rules, ${model.reasons.size} reason codes`,
  );
  summarize(checkConsistency(model, clauses));
  // Traces carry the gate run identifier (CORE-C-1d) and the outcome of each decision,
  // which the CF-7 outlines leave out.
  const files = readdirSync(new URL("../traces/", import.meta.url))
    .filter((name) => name.endsWith(".json") && name !== "index.json")
    .sort();
  const findings = [];
  let decisions = 0;
  let runs = 0;
  let affected = 0;
  for (const file of files) {
    const trace = JSON.parse(packageText(`traces/${file}`));
    const entries = trace.events;
    const gateEvents = entries.filter((e) => e.part?.endsWith("-gate"));
    decisions += gateEvents.filter((e) => e.kind === "decision").length;
    runs += new Set(gateEvents.map((e) => `${e.agent}/${e.part}/${e.gateRun}`)).size;
    const issues = checkOutline(entries, model);
    if (issues.length) affected++;
    for (const issue of issues)
      findings.push({ ...issue, location: `${file}[${issue.index}] ${issue.agent} ${issue.part}` });
  }
  console.log(
    `Traces: ${files.length} files, ${runs} gate runs, ${decisions} gate decisions, ${affected} files with findings`,
  );
  summarize(findings);
  for (const kind of [
    "check-order",
    "verdict-direction",
    "verdict-check",
    "outcome-direction",
    "outcome-conflict",
    "context-reason",
  ]) {
    const details = new Map();
    for (const f of findings.filter((f) => f.kind === kind))
      details.set(f.detail, (details.get(f.detail) ?? 0) + 1);
    console.log(
      kind,
      [...details]
        .sort()
        .map(([detail, count]) => `${detail} (${count})`)
        .join(", "),
    );
  }
}

function summarize(findings) {
  const groups = Map.groupBy(findings, (issue) => issue.kind);
  for (const kind of [...groups.keys()].sort()) {
    const group = groups.get(kind);
    const first = group[0];
    console.log(`  ${kind}: ${group.length}  ${first.location ?? ""} ${first.detail}`);
  }
}
