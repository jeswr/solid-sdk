// AUTHORED-BY Claude Opus 5.6
/**
 * Checks out the recorded traces, which the flows are compared with, where a sparse checkout left
 * them out (.github/workflows/checks.yml does). The tests then compare everything there too.
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "../src/context.ts";
import { TRACES } from "../src/flows/traces.ts";

export default function setup() {
  if (existsSync(join(ROOT, TRACES))) return;
  execFileSync("git", ["sparse-checkout", "add", `/${TRACES}/*.json`], {
    cwd: ROOT,
    stdio: "inherit",
  });
  if (!existsSync(join(ROOT, TRACES))) throw new Error(`${TRACES} is not in this checkout`);
}
