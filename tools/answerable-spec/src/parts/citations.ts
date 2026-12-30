// AUTHORED-BY Claude Opus 5.6
import { citedClauses, split } from "../clauses/prose.ts";
import { printedClauses } from "../ids.ts";
import type { Finding, Part } from "../model.ts";
import { SPECS } from "../names.ts";

/**
 * Every clause that any sentence of any document names is printed somewhere. This is all there is
 * to check in the documents that explain and set no requirement, because they have no clauses.
 */
const part: Part = {
  name: "citations",
  run(context) {
    const known = [...printedClauses(context)];
    const printed = new Set(known);
    const families = new Set(known.map((id) => split(id).prefix));
    const findings: Finding[] = [];
    let count = 0;
    const files = context.list(`${SPECS}/*.md`);
    for (const file of files)
      for (const id of citedClauses(context.read(file), known)) {
        if (!families.has(split(id).prefix)) continue;
        count += 1;
        if (!printed.has(id))
          findings.push({ where: file, what: `names ${id}, which no document prints` });
      }
    return { findings, notes: [`${count} clauses named in ${files.length} documents`] };
  },
};
export default part;
