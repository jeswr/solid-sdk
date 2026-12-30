// AUTHORED-BY Claude Opus 5.6

import { DataFactory } from "n3";
import { drawCases } from "../figures/cases.ts";
import { checksPage } from "../figures/checks.ts";
import { drawFigure } from "../figures/figure.ts";
import { flowFaults } from "../figures/flow-rules.ts";
import { readFigures, readFlows, readRules } from "../figures/read.ts";
import { checkOrder } from "../flows/flow.ts";
import { KeyChange } from "../key-change/cases.ts";
import type { Finding, GeneratedFile, Part } from "../model.ts";
import { FORMAL } from "../names.ts";

const DRAWN = `${FORMAL}/figures/drawn`;

/** Every flow keeps the clauses that can be read from it, and every figure is drawn from one. */
const part: Part = {
  name: "figures",
  run({ data }) {
    const flows = readFlows(data);
    const rules = readRules(data);
    const figures = readFigures(data);
    const findings: Finding[] = [];
    const files: GeneratedFile[] = [{ file: `${DRAWN}/checks.md`, text: checksPage() }];
    const say = (what: string, clauses: readonly string[]) =>
      clauses.length ? `${what} (${clauses.join(", ")})` : what;
    for (const flow of flows.values())
      for (const { what, clauses } of flowFaults(flow, rules))
        findings.push({ where: flow.id, what: say(what, clauses) });
    const { cases } = new KeyChange(data, DataFactory);
    for (const figure of figures) {
      const drawn = figure.cases.length
        ? drawCases(figure, cases)
        : drawFigure(figure, flows, rules, (flow) =>
            checkOrder(data, flow).map(({ what }) => ({ what, clauses: [] })),
          );
      for (const { what, clauses } of drawn.faults)
        findings.push({ where: figure.id, what: say(what, clauses) });
      if (drawn.faults.length || !drawn.svg || !drawn.markdown) continue;
      const file = `${DRAWN}/${figure.name}`;
      files.push(
        { file: `${file}.svg`, text: drawn.svg.screen },
        { file: `${file}-print.svg`, text: drawn.svg.print },
        { file: `${file}.md`, text: drawn.markdown },
      );
    }
    return {
      findings,
      files,
      owns: [DRAWN],
      notes: [`${figures.length} figures of ${flows.size} flows`],
    };
  },
};
export default part;
