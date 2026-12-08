// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import type { ConformanceTarget } from "../types.js";
import { cssTarget } from "./css.js";
import { memoryTarget } from "./memory.js";
import { sparqLwsTarget } from "./sparq-lws.js";
import { sparqSolidTarget } from "./sparq-solid.js";

/** Expand memory to both protocols; reject typos rather than silently running no tests. */
export function selectTargets(selection = "memory,sparq-solid,sparq-lws"): ConformanceTarget[] {
  const targets = new Map<string, ConformanceTarget>();
  for (const name of selection.split(",")) {
    const selected =
      name === "memory"
        ? [
            memoryTarget("solid"),
            memoryTarget("solid", { accessModel: "acp" }),
            memoryTarget("lws"),
          ]
        : name === "memory-solid"
          ? [memoryTarget("solid")]
          : name === "memory-lws"
            ? [memoryTarget("lws")]
            : name === "memory-solid-acp"
              ? [memoryTarget("solid", { accessModel: "acp" })]
              : name === "sparq-solid"
                ? [sparqSolidTarget]
                : name === "sparq-lws"
                  ? [sparqLwsTarget()]
                  : name === "css"
                    ? [cssTarget]
                    : null;
    if (!selected) throw new TypeError("Unknown conformance target");
    for (const target of selected) targets.set(target.name, target);
  }
  return [...targets.values()];
}
