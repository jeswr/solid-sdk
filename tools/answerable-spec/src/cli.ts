// AUTHORED-BY Claude Opus 5.6
// node tools/answerable-spec/src/cli.ts --check|--write [part ...]
import { openContext } from "./context.ts";
import { allParts } from "./parts.ts";
import { inspect, write } from "./run.ts";

const args = process.argv.slice(2);
const modes = args.filter((arg) => arg.startsWith("--"));
const names = args.filter((arg) => !arg.startsWith("--"));
const parts = await allParts();
const unknown = names.filter((name) => !parts.some((part) => part.name === name));
if (modes.length !== 1 || !["--check", "--write"].includes(modes[0] ?? "") || unknown.length) {
  console.error(`Usage: --check|--write [part ...]. Parts: ${parts.map((p) => p.name).join(", ")}`);
  process.exit(2);
}
const chosen = names.length ? parts.filter((part) => names.includes(part.name)) : parts;
const writing = modes[0] === "--write";
const { findings, notes, drift } = await (writing ? write(chosen) : inspect(chosen, openContext()));

for (const note of notes) console.log(note);
for (const { where, what } of findings) console.log(`FAULT ${where}: ${what}`);
for (const file of drift.keys())
  console.log(
    writing ? `Wrote ${file}` : `DRIFT ${file}: run pnpm --filter @jeswr/answerable-spec write`,
  );
console.log(
  `${chosen.length} parts, ${findings.length} faults, ${drift.size} files ${writing ? "written" : "out of date"}`,
);
if (findings.length || (!writing && drift.size)) process.exit(1);
