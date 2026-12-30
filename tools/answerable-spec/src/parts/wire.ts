// AUTHORED-BY Claude Opus 5.6
import type { Part } from "../model.ts";
import { SPECS } from "../names.ts";
import { wireTables } from "../wire/tables.ts";

const FILE = `${SPECS}/05-model-and-wire.md`;

/**
 * The tables of MW-13a and MW-25 stand inside a clause, where a marker comment would end the list
 * item. So they are compared with the text and not written into it.
 */
const part: Part = {
  name: "wire",
  run(context) {
    const source = context.read(FILE);
    const tables = wireTables(context.data);
    return {
      findings: tables
        .filter(({ text }) => !source.includes(`\n\n${text}\n\n`))
        .map(({ name, text }) => ({
          where: `table ${name}`,
          what: `${FILE} doesn't print this table:\n${text}`,
        })),
      notes: [`${tables.length} tables of the wire format`],
    };
  },
};
export default part;
