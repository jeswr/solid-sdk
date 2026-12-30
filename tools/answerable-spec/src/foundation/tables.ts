// AUTHORED-BY Claude Opus 5.6
import type { Store } from "n3";
import { ANS, NS, SKOS, SPECS } from "../names.ts";

export interface Table {
  name: string;
  file: string;
  header: string;
  rows: string[];
  /**
   * The id of its block, when the graph gives the whole table in its order and letter for letter.
   * Then it is written into the document. A table without one is only compared with it.
   */
  block?: string;
}

/**
 * The tables of documents 00, 01 and 06 whose content is in RDF, each row as the
 * document prints it.
 */
export function foundationTables(data: Store): Table[] {
  const lists = data.extractLists();
  const values = (subject: string, property: string) =>
    data.getObjects(subject, property, null).map((term) => term.value);
  const one = (subject: string, property: string) => {
    const [value, ...rest] = values(subject, property);
    if (value === undefined || rest.length)
      throw new Error(`${subject} needs exactly one ${property}`);
    return value;
  };
  const list = (subject: string, property: string) =>
    (lists[one(subject, property)] ?? []).map((term) => term.value);
  const row = (cells: string[]) => `| ${cells.join(" | ")} |`;
  const code = (subject: string) => `\`${one(subject, `${SKOS}notation`)}\``;
  const label = (subject: string) => one(subject, `${SKOS}prefLabel`);

  /** The checks of a gate in order. The second part of a check has no row of its own. */
  const checks = (side: string) =>
    list(`${NS}checks/${side}`, `${ANS}checkOrder`).filter(
      (check) => values(check, `${ANS}secondPartOf`).length === 0,
    );
  const checkRows = ["Inbound", "Outbound"].flatMap((side) =>
    checks(side.toLowerCase()).map((check, index) => {
      // The table shortens the name of the layer "Accountability and redress".
      const names = list(check, `${ANS}drawsOn`).map((layer) =>
        label(layer).replace(" and redress", ""),
      );
      const layers = names.join(", ");
      const name = one(check, `${ANS}checkName`);
      return row([
        `${side} ${index + 1}. ${name}`,
        layers.charAt(0) + layers.slice(1).toLowerCase(),
      ]);
    }),
  );
  const questions = (side: string): Table => ({
    name: `${side} checks`,
    file: `${SPECS}/06-decision-semantics.md`,
    header: "| # | Check | Question |",
    rows: checks(side).map((check, index) =>
      row([`${index + 1}`, one(check, `${ANS}checkName`), one(check, `${ANS}question`)]),
    ),
    block: `${side}-checks`,
  });
  const members = (scheme: string) =>
    data.getSubjects(`${SKOS}topConceptOf`, `${NS}${scheme}`, null).map((term) => term.value);

  return [
    questions("inbound"),
    questions("outbound"),
    {
      name: "checks and layers",
      file: `${SPECS}/00-overview.md`,
      header: "| Check | Layers it mainly draws on |",
      rows: checkRows,
      block: "checks-and-layers",
    },
    {
      name: "layers",
      file: `${SPECS}/01-core.md`,
      header: "| Layer | Identifier | Question |",
      // A published layer that the list leaves out comes last, so that it isn't lost.
      rows: [...new Set([...list(`${NS}table/layers`, `${ANS}rows`), ...members("layers")])].map(
        (layer) => row([label(layer), code(layer), one(layer, `${SKOS}definition`)]),
      ),
      block: "layers",
    },
    {
      name: "kinds of message",
      file: `${SPECS}/01-core.md`,
      header: "| Kind | Meaning |",
      // A definition in the registry ends with a full stop and sets no code in backticks.
      rows: members("message-kinds").map((kind) =>
        row([code(kind), one(kind, `${SKOS}definition`).replace(/\.$/, "")]),
      ),
    },
  ];
}

/** A whole table, as its document prints it. */
export const printTable = ({ header, rows }: Table) =>
  [header, header.replace(/[^|]+/g, "---"), ...rows].join("\n");

/** The rows below a header, or none when the document has no such table. */
export function printedRows(markdown: string, header: string): string[] {
  const lines = markdown.split("\n");
  const start = lines.indexOf(header);
  if (start === -1) return [];
  const end = lines.findIndex((line, index) => index > start && !line.startsWith("|"));
  return lines.slice(start + 2, end === -1 ? undefined : end);
}
