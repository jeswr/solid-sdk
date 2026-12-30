// AUTHORED-BY Claude Opus 5.6
import { DataFactory } from "n3";
import type { Finding, Part } from "../model.ts";
import { SPECS } from "../names.ts";
import { Profiles, printedRows, profileRow } from "../profiles/table.ts";

/** Each profile in RDF is one row of a table in the layer documents, letter for letter. */
const part: Part = {
  name: "profiles",
  run(context) {
    const findings: Finding[] = [];
    const missing = new Map<string, string>();
    for (const profile of new Profiles(context.data, DataFactory).all)
      missing.set(profileRow(profile), profile.value);
    const count = missing.size;
    for (const file of context.list(`${SPECS}/1*.md`))
      for (const row of printedRows(context.read(file)))
        if (!missing.delete(row)) findings.push({ where: file, what: `no profile in RDF: ${row}` });
    for (const [row, where] of missing)
      findings.push({ where, what: `no layer document has this row: ${row}` });
    return { findings, notes: [`${count} profiles`] };
  },
};
export default part;
