// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-flag)
import type { SampleFn } from "./engine/core.js";

/** Integration point for the model lane's createProxySample({ endpoint, model, fetch }). */
export function createModelProxyAdapter(_options: {
  endpoint: string;
  model?: string;
  fetch: typeof fetch;
}): SampleFn {
  throw new Error("The test mode model adapter is not wired yet.");
}
