// AUTHORED-BY Claude Opus 5.6
import { decisionTables } from "../foundation/decisions.ts";
import { foundationTables, printedRows, type Table } from "../foundation/tables.ts";
import type { Finding, Part } from "../model.ts";

/** Code in a cell after the first can stand in backticks in the text and not in the registry. */
const plain = (row: string) => {
  const [first = "", ...rest] = row.slice(2, -2).split(" | ");
  return [first, ...rest.map((cell) => cell.replaceAll("`", ""))].join(" | ");
};

function compare({ name, file, ...table }: Table, markdown: string): Finding[] {
  const where = `${file}, table of ${name}`;
  const printed = printedRows(markdown, table.header).map(plain);
  const rows = table.rows.map(plain);
  const findings = [
    ...rows.filter((row) => !printed.includes(row)).map((row) => `doesn't print: ${row}`),
    ...printed.filter((row) => !rows.includes(row)).map((row) => `is not in RDF: ${row}`),
  ];
  if (!findings.length && printed.length !== rows.length) findings.push("prints a row twice");
  if (!findings.length && table.ordered && printed.join("\n") !== rows.join("\n"))
    findings.push("has its rows in another order than the RDF");
  return findings.map((what) => ({ where, what }));
}

/** Tables of Decision Semantics, which are generated, and of the overview and Core, compared. */
const part: Part = {
  name: "foundation",
  run(context) {
    const tables = foundationTables(context.data);
    return {
      blocks: [
        ...decisionTables(context.data),
        ...tables.flatMap(({ id, file, header, rows }) =>
          id
            ? [{ file, id, text: [header, header.replace(/[^|]+/g, "---"), ...rows].join("\n") }]
            : [],
        ),
      ],
      findings: tables
        .filter(({ id }) => !id)
        .flatMap((table) => compare(table, context.read(table.file))),
      notes: [`${tables.length} tables of the overview and of Answerable Core`],
    };
  },
};
export default part;
