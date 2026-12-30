// AUTHORED-BY Claude Opus 5.6
import type { Part } from "../model.ts";
import { SPECS } from "../names.ts";
import { wireTables } from "../wire/tables.ts";

const FILE = `${SPECS}/05-model-and-wire.md`;

/** The tables of MW-13a and MW-25. They stand inside a clause, so they and their markers are indented. */
const part: Part = {
  name: "wire",
  run(context) {
    const tables = wireTables(context.data);
    return {
      blocks: tables
        .filter(({ name }) => name === "limits")
        .map(({ name, text }) => ({ file: FILE, id: name, text })),
      notes: [`${tables.length} tables of the wire format`],
    };
  },
};
export default part;
