// AUTHORED-BY Codex GPT-6.3 Astra
// Node 24 reads the internal TypeScript sources directly, including before a package build.
import SHACLValidator from "rdf-validate-shacl";
import { checkConsistency, checkOutline } from "../src/formal/check.ts";
import { loadSemantics, proseClauses, readProse } from "../src/formal/load.ts";
import { compareTables, renderMarkdown, renderTables } from "../src/formal/render.ts";
import { packageText, process, readdirSync } from "../src/platform/index.ts";

const model = loadSemantics(packageText);
const prose = readProse(packageText);
const clauses = proseClauses(prose);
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
  const files = readdirSync(new URL("../outlines/", import.meta.url))
    .filter((name) => name.endsWith(".json"))
    .sort();
  const findings = [];
  const lateRuns = new Set();
  const secondDisclosure = new Set();
  let decisions = 0;
  let affected = 0;
  for (const file of files) {
    const outline = JSON.parse(packageText(`outlines/${file}`));
    const entries = Array.isArray(outline) ? outline : outline.entries;
    decisions += entries.filter((e) => e.kind === "decision" && e.part.endsWith("-gate")).length;
    const issues = checkOutline(outline, model);
    if (issues.length) affected++;
    for (const issue of issues) {
      const order = issue.order;
      if (order?.check === "disclosure" && order.preceding.includes("limits-approval")) {
        const count = order.preceding.filter((check) => check === "disclosure").length;
        if (count) lateRuns.add(`${file}[${order.start}]`);
        if (count === 1) secondDisclosure.add(`${file}[${order.start}]`);
      }
      findings.push({ ...issue, location: `${file}[${issue.index}] ${issue.agent} ${issue.part}` });
    }
  }
  console.log(
    `Outlines: ${files.length} files, ${decisions} gate decisions, ${affected} files with findings`,
  );
  summarize(findings);
  console.log(
    `Repeated disclosure after limits-approval: ${lateRuns.size} runs, including ${secondDisclosure.size} with the second disclosure after limits-approval`,
  );
  for (const kind of ["check-order", "verdict-direction", "outcome-direction", "context-reason"]) {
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
