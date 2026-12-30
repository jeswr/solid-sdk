// AUTHORED-BY Claude Opus 5.6
import { DataFactory } from "n3";
import { caseRow, judge, KeyChange, type Rule } from "../key-change/cases.ts";
import type { Finding, Part } from "../model.ts";
import { FORMAL, SPECS } from "../names.ts";

const RULES: Rule[] = ["published", "proposed"];
const AUTHORITY = `${SPECS}/14-delegated-authority.md`;
const PROOFS = `${FORMAL}/lean/Answerable/KeyChange.lean`;

const inOneLine = (text: string) => text.replace(/\s+/g, " ");

/** Works out each case of a change of key again, and prints the table of the proposal. */
const part: Part = {
  name: "key-change",
  run(context) {
    const { cases, rules } = new KeyChange(context.data, DataFactory);
    const findings: Finding[] = [];
    const proofs = context.read(PROOFS);
    for (const c of cases) {
      for (const rule of RULES) {
        const result = judge(c, rule);
        if (result !== c.stated(rule))
          findings.push({
            where: c.value,
            what: `the ${rule} rule gives ${result}, not ${c.stated(rule)}`,
          });
      }
      if (
        !proofs.includes(`\ntheorem ${c.theorem}\n`) &&
        !proofs.includes(`\ntheorem ${c.theorem} `)
      )
        findings.push({ where: c.value, what: `${PROOFS} has no theorem ${c.theorem}` });
      if (c.sent > c.received || c.received > c.decided)
        findings.push({ where: c.value, what: "its times are not in order" });
    }
    const document = inOneLine(context.read(AUTHORITY));
    for (const rule of rules)
      if (!rule.proposed && !document.includes(rule.statement))
        findings.push({ where: rule.value, what: `${AUTHORITY} does not say so` });
    const table = [
      "| Case | What happens | Published rule | Proposed rule | Theorem |",
      "|---|---|---|---|---|",
      ...cases.map(caseRow),
    ].join("\n");
    return {
      findings,
      blocks: [{ file: `${FORMAL}/key-change/README.md`, id: "key-change-cases", text: table }],
      notes: [`${cases.length} cases, under the published and the proposed rule`],
    };
  },
};
export default part;
