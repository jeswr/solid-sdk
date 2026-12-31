// AUTHORED-BY Claude Opus 5.6
import { decisionTables } from "../foundation/decisions.ts";
import { foundationTables } from "../foundation/tables.ts";
import type { Part } from "../model.ts";

/** The tables of the overview, of Answerable Core and of Decision Semantics that are generated. */
const part: Part = {
  name: "foundation",
  run({ data }) {
    const blocks = [...foundationTables(data), ...decisionTables(data)];
    return { blocks, notes: [`${blocks.length} tables of documents 00, 01 and 06`] };
  },
};
export default part;
