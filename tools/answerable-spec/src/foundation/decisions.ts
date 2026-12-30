// AUTHORED-BY Claude Opus 5.6
import type { Store } from "n3";
import type { Block } from "../model.ts";
import { ANS, NS, SPECS } from "../names.ts";
import { table } from "../threats/render.ts";
import { reader } from "./read.ts";

const DECISIONS = `${SPECS}/06-decision-semantics.md`;

/** The numbered checks of one gate, in the order in which it runs them. */
function checkTable(data: Store, gate: string): Block {
  const { one, list, values } = reader(data);
  const rows = list(`${NS}checks/${gate}`, `${ANS}checkOrder`)
    .filter((check) => values(check, `${ANS}secondPartOf`).length === 0)
    .map((check, index) => [
      `${index + 1}`,
      one(check, `${ANS}checkName`),
      one(check, `${ANS}question`),
    ]);
  return { file: DECISIONS, id: `${gate}-checks`, text: table(["#", "Check", "Question"], rows) };
}

/** The tables of Answerable Decision Semantics that the graphs give. */
export const decisionTables = (data: Store): Block[] => [
  checkTable(data, "inbound"),
  checkTable(data, "outbound"),
];
