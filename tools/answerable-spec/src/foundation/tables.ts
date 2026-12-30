// AUTHORED-BY Claude Opus 5.6
import type { Store } from "n3";
import type { Block } from "../model.ts";
import { ANS, NS, SKOS, SPECS } from "../names.ts";
import { table } from "../threats/render.ts";
import { reader } from "./read.ts";

/** The tables of the overview and of Answerable Core whose content is in RDF. */
export function foundationTables(data: Store): Block[] {
  const { values, one, optional, list, code, label } = reader(data);

  const checkRows = ["Inbound", "Outbound"].flatMap((side) =>
    list(`${NS}checks/${side.toLowerCase()}`, `${ANS}checkOrder`)
      .filter((check) => values(check, `${ANS}secondPartOf`).length === 0)
      .map((check, index) => {
        // The table shortens the name of the layer "Accountability and redress".
        const layers = list(check, `${ANS}drawsOn`)
          .map((layer) => label(layer).replace(" and redress", ""))
          .join(", ");
        return [
          `${side} ${index + 1}. ${one(check, `${ANS}checkName`)}`,
          layers.charAt(0) + layers.slice(1).toLowerCase(),
        ];
      }),
  );

  /** The members of a list, in the order that the graph gives. */
  const inOrder = (scheme: string) => {
    const place = (member: string) => Number(one(member, `${ANS}position`));
    const sorted = data
      .getSubjects(`${SKOS}topConceptOf`, `${NS}${scheme}`, null)
      .map((term) => term.value)
      .sort((a, b) => place(a) - place(b));
    if (sorted.some((member, index) => place(member) !== index + 1))
      throw new Error(`The positions in ${NS}${scheme} aren't 1 to ${sorted.length}`);
    return sorted;
  };
  /** A definition in the registry ends with a full stop and sets no code in backticks. */
  const meaning = (kind: string) => {
    const published = one(kind, `${SKOS}definition`).replace(/\.$/, "");
    const printed = optional(kind, `${ANS}printedMeaning`) ?? published;
    if (printed.replaceAll("`", "") !== published)
      throw new Error(`${kind} prints another meaning than its definition`);
    return printed;
  };

  return [
    {
      file: `${SPECS}/00-overview.md`,
      id: "checks-and-layers",
      text: table(["Check", "Layers it mainly draws on"], checkRows),
    },
    {
      file: `${SPECS}/01-core.md`,
      id: "layers",
      text: table(
        ["Layer", "Identifier", "Question"],
        inOrder("layers").map((layer) => [
          label(layer),
          code(layer),
          one(layer, `${SKOS}definition`),
        ]),
      ),
    },
    {
      file: `${SPECS}/01-core.md`,
      id: "message-kinds",
      text: table(
        ["Kind", "Meaning"],
        inOrder("message-kinds").map((kind) => [code(kind), meaning(kind)]),
      ),
    },
  ];
}
