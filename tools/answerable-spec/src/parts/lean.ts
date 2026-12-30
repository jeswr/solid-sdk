// AUTHORED-BY Claude Opus 5.6
import { posix } from "node:path";
import { loadSemantics } from "../../../../packages/agent-reference/src/formal/load.ts";
import { leanConfigurations } from "../lean/configurations.ts";
import { leanDecisions } from "../lean/decisions.ts";
import type { Part } from "../model.ts";
import { FORMAL } from "../names.ts";

const FOLDER = `${FORMAL}/lean/Answerable/Generated`;

/** The facts of the specification as Lean data, for the proofs written by hand beside them. */
const part: Part = {
  name: "lean",
  run(context) {
    // The loader names its files from the folder of its own package.
    const model = loadSemantics((path) =>
      context.read(posix.join("packages/agent-reference", path)),
    );
    return {
      owns: [FOLDER],
      files: [
        { file: `${FOLDER}/Decisions.lean`, text: leanDecisions(model) },
        { file: `${FOLDER}/Configurations.lean`, text: leanConfigurations(context.data) },
      ],
    };
  },
};
export default part;
