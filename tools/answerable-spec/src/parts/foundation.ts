// AUTHORED-BY Claude Opus 5.6
import { foundationTables, printedRows, printTable, type Table } from "../foundation/tables.ts";
import type { Block, Finding, Part } from "../model.ts";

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
  return findings.map((what) => ({ where, what }));
}

/**
 * Tables of the overview, of Answerable Core and of Answerable Decision Semantics. A table is written
 * when RDF gives all of it, and otherwise compared.
 */
const part: Part = {
  name: "foundation",
  run(context) {
    const tables = foundationTables(context.data);
    const blocks = tables.flatMap((table): Block[] =>
      table.block ? [{ file: table.file, id: table.block, text: printTable(table) }] : [],
    );
    const compared = tables.filter(({ block }) => !block);
    return {
      findings: compared.flatMap((table) => compare(table, context.read(table.file))),
      blocks,
      notes: [`${blocks.length} tables written, ${compared.length} tables compared`],
    };
  },
};
export default part;
