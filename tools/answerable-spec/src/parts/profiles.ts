// AUTHORED-BY Claude Opus 5.6
import { DataFactory } from "n3";
import { clauseDocuments } from "../clauses/documents.ts";
import type { Block, Finding, Part } from "../model.ts";
import { SPECS } from "../names.ts";
import { Profiles, printedRows, profileRow, profileTable } from "../profiles/table.ts";

/**
 * Each profile in RDF is one row of a table in the layer documents, letter for letter. A table that
 * has its order of rows in RDF is written. The rows of the others are compared.
 */
const part: Part = {
  name: "profiles",
  run(context) {
    const findings: Finding[] = [];
    const blocks: Block[] = [];
    const profiles = new Profiles(context.data, DataFactory);
    const missing = new Map([...profiles.all].map((each) => [profileRow(each), each.value]));
    const count = missing.size;
    for (const { value, id, document, rows } of profiles.tables) {
      const name = clauseDocuments.find(({ iri }) => iri === document)?.name;
      if (!name) {
        findings.push({ where: value, what: `no document is ${document}` });
        continue;
      }
      blocks.push({ file: `${SPECS}/${name}.md`, id, text: profileTable(rows) });
      for (const row of rows.map(profileRow))
        if (!missing.delete(row)) findings.push({ where: value, what: `has a row twice: ${row}` });
    }
    const written = new Set(blocks.map(({ file }) => file));
    for (const file of context.list(`${SPECS}/1*.md`)) {
      if (written.has(file)) continue;
      for (const row of printedRows(context.read(file)))
        if (!missing.delete(row)) findings.push({ where: file, what: `no profile in RDF: ${row}` });
    }
    for (const [row, where] of missing)
      findings.push({ where, what: `no layer document has this row: ${row}` });
    return { findings, blocks, notes: [`${count} profiles, ${blocks.length} tables written`] };
  },
};
export default part;
