// AUTHORED-BY Claude Opus 5.6
import { printedClauses } from "../ids.ts";
import type { Part } from "../model.ts";
import { SPECS } from "../names.ts";
import { compareRows, compareTraces, hasTraces } from "../requirements/check.ts";

const FILE = `${SPECS}/50-requirements.md`;

/** The tables of the requirements document, with the recorded events that they cite as evidence. */
const part: Part = {
  name: "requirements",
  run(context) {
    const { findings, rows } = compareRows(context, context.read(FILE), [
      ...printedClauses(context),
    ]);
    if (!hasTraces(context))
      return {
        findings,
        notes: [`${rows} rows; the recorded runs are not here, so no event was compared with them`],
      };
    const traces = compareTraces(context);
    return {
      findings: [...findings, ...traces.findings],
      notes: [`${rows} rows; ${traces.events} recorded events compared with their traces`],
    };
  },
};
export default part;
