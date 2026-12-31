// AUTHORED-BY Claude Opus 5.6
import type { Store } from "n3";
import { printIds } from "../ids.ts";
import type { Block } from "../model.ts";
import { ANS, AWP, NS, SKOS, SPECS } from "../names.ts";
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

const FAIL = `${AWP}verdict/fail`;

/** Every outcome that a gate can give, and the clauses that allow it (section 5.1). */
function outcomeTable(data: Store): Block {
  const { one, optional, list, values, code } = reader(data);
  const rows = ["Inbound", "Outbound"].flatMap((name) => {
    const gate = `${NS}checks/${name.toLowerCase()}`;
    const byOutcome = new Map(
      values(gate, `${ANS}outcomeRow`).map((row) => [one(row, `${ANS}outcome`), row]),
    );
    const details = list(gate, `${ANS}outcomeDetails`);
    if (new Set(details.map((detail) => one(detail, `${ANS}outcome`))).size !== byOutcome.size)
      throw new Error(`The outcome details of ${gate} need one entry for each outcome row`);
    return details.map((detail) => {
      const outcome = one(detail, `${ANS}outcome`);
      const row = byOutcome.get(outcome);
      if (!row) throw new Error(`${gate} has no row for ${outcome}`);
      const verdict = one(outcome, `${ANS}decisionVerdict`);
      const kind = one(row, `${ANS}hold`) === "true" ? "A hold (CORE-C-7)" : "Final";
      const note = optional(detail, `${ANS}outcomeNote`) ?? "";
      const allowance = optional(detail, `${ANS}allowanceNote`);
      const clauses = printIds(
        values(row, `${ANS}allowedBy`).map((clause) => one(clause, `${ANS}clauseId`)),
        ["CORE-C", "CORE-IN", "CORE-OUT"],
      ).replaceAll(";", ",");
      const only = optional(row, `${ANS}only`) === "true";
      return [
        name,
        one(row, `${SKOS}prefLabel`),
        code(outcome),
        code(verdict),
        kind + (/^\w/.test(note) ? " " : "") + note,
        // Any failed check gives the outcome whose decision has the verdict fail.
        (only ? `${clauses.replace(/, (?=[^,]*$)/, " and ")} only` : clauses) +
          (verdict === FAIL ? ", and any `fail`" : "") +
          (allowance ? `. ${allowance}` : ""),
      ];
    });
  });
  const head = ["Gate", "Name", "`outcome`", "`verdict` on the decision", "What it is"];
  return { file: DECISIONS, id: "outcomes", text: table([...head, "Allowed by"], rows) };
}

/** The tables of Answerable Decision Semantics that the graphs give. */
export const decisionTables = (data: Store): Block[] => [
  checkTable(data, "inbound"),
  checkTable(data, "outbound"),
  outcomeTable(data),
];
