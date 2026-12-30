// AUTHORED-BY Claude Opus 5.6
import { printedClauses } from "../ids.ts";
import type { Part } from "../model.ts";
import { checkThreats } from "../threats/check.ts";
import { checkTable } from "../threats/checks.ts";
import { ThreatGraph } from "../threats/model.ts";
import { renderTables } from "../threats/render.ts";

/** The threat models: their tables are generated, and every link in them is checked. */
const part: Part = {
  name: "threats",
  run(context) {
    const graph = new ThreatGraph(context.data);
    return {
      ...checkThreats(graph, context),
      blocks: [...renderTables(graph, printedClauses(context)), checkTable(context.data)],
    };
  },
};
export default part;
