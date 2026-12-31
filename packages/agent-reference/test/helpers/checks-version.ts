// AUTHORED-BY Claude Opus 5.6
import { BASELINE } from "../../src/suites/baseline.js";
import type { Configuration } from "../../src/suites/registry.js";

/** A configuration that fixes this version of the checks and of the reason codes. */
export const fixingChecks = (
  version: "0.1" | "0.2",
  configuration: Configuration = BASELINE,
): Configuration => ({
  ...configuration,
  vocabularies: [
    ...(configuration.vocabularies ?? []).filter(
      (id) => !/\/(checks|reason-codes|reference)\/\d/.test(id),
    ),
    ...["checks", "reason-codes"].map(
      (list) => `https://answerableagents.org/ns/vocab/${list}/${version}`,
    ),
    "https://answerableagents.org/ns/vocab/reason-codes/reference/0.1",
  ],
});
