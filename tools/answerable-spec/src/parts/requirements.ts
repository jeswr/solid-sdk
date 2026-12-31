// AUTHORED-BY Claude Opus 5.6
import { printedClauses } from "../ids.ts";
import type { Part } from "../model.ts";
import { ANS, NS, SPECS } from "../names.ts";
import { compareRows, compareTraces, hasTraces } from "../requirements/check.ts";

const FILE = `${SPECS}/50-requirements.md`;

/** The tables of the requirements document, with the recorded events that they cite as evidence. */
const part: Part = {
  name: "requirements",
  run(context) {
    const { findings, rows } = compareRows(context, context.read(FILE), [
      ...printedClauses(context),
    ]);
    const notes: string[] = [];
    const { data } = context;
    for (const claim of data.getSubjects(`${ANS}evidenceStatus`, `${ANS}PartlyShown`, null)) {
      if (!data.countQuads(claim, `${ANS}evidenceEvent`, null, null))
        notes.push(
          `${claim.value.replace(`${NS}risk-claim/`, "")} says Partly with no numbered event`,
        );
    }
    if (!hasTraces(context))
      return {
        findings,
        notes: [
          `${rows} rows; trace comparison skipped (no recordings in this checkout)`,
          ...notes,
        ],
      };
    const traces = compareTraces(context);
    return {
      findings: [...findings, ...traces.findings],
      notes: [
        `${rows} rows; ${traces.events} recorded events compared with their traces`,
        ...notes,
      ],
    };
  },
};
export default part;
