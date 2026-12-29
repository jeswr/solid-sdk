// AUTHORED-BY Claude Opus 5.5
import { it } from "vitest";
import { checkConfiguration, configurationPart } from "./helpers/configuration-matrix.js";

// One part of the mortgage configuration matrix; see helpers/configuration-matrix.ts.
it.each(configurationPart(3))(
  "runs scoped branches and the declared layer change in %s",
  checkConfiguration,
  180_000,
);
