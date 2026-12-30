// AUTHORED-BY Claude Opus 5.6
import type { Store } from "n3";
import { ANS, NS, SKOS, SPECS } from "../names.ts";
import { reader } from "./read.ts";

export interface Table {
  name: string;
  file: string;
  header: string;
  rows: string[];
  /** True when the graph gives the order of the rows too. */
  ordered: boolean;
  /** The markers that the document has around the table. Without them it is only compared. */
  id?: string;
}

/**
 * The tables of the overview and of Answerable Core whose content is in RDF, each row as the
 * document prints it.
 */
export function foundationTables(data: Store): Table[] {
  const { values, one, list, code, label } = reader(data);
  const row = (cells: string[]) => `| ${cells.join(" | ")} |`;

  const checkRows = ["Inbound", "Outbound"].flatMap((side) =>
    list(`${NS}checks/${side.toLowerCase()}`, `${ANS}checkOrder`)
      .filter((check) => values(check, `${ANS}secondPartOf`).length === 0)
      .map((check, index) => {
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
  /** The members of a list, in the order that the graph gives. */
  const inOrder = (scheme: string) => {
    const place = (member: string) => Number(one(member, `${ANS}position`));
    const sorted = members(scheme).sort((a, b) => place(a) - place(b));
    if (sorted.some((member, index) => place(member) !== index + 1))
      throw new Error(`The positions in ${NS}${scheme} aren't 1 to ${sorted.length}`);
    return sorted;
  };
  const members = (scheme: string) =>
    data.getSubjects(`${SKOS}topConceptOf`, `${NS}${scheme}`, null).map((term) => term.value);

  return [
    {
      name: "checks and layers",
      id: "checks-and-layers",
      file: `${SPECS}/00-overview.md`,
      header: "| Check | Layers it mainly draws on |",
      rows: checkRows,
      ordered: true,
    },
    {
      name: "layers",
      id: "layers",
      file: `${SPECS}/01-core.md`,
      header: "| Layer | Identifier | Question |",
      rows: inOrder("layers").map((layer) =>
        row([label(layer), code(layer), one(layer, `${SKOS}definition`)]),
      ),
      ordered: true,
    },
    {
      name: "kinds of message",
      file: `${SPECS}/01-core.md`,
      header: "| Kind | Meaning |",
      // A definition in the registry ends with a full stop and sets no code in backticks.
      rows: members("message-kinds").map((kind) =>
        row([code(kind), one(kind, `${SKOS}definition`).replace(/\.$/, "")]),
      ),
      ordered: false,
    },
  ];
}

/** The rows below a header, or none when the document has no such table. */
export function printedRows(markdown: string, header: string): string[] {
  const lines = markdown.split("\n");
  const start = lines.indexOf(header);
  if (start === -1) return [];
  const end = lines.findIndex((line, index) => index > start && !line.startsWith("|"));
  return lines.slice(start + 2, end === -1 ? undefined : end);
}
