// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-flag)
import { createProxySample } from "@jeswr/agent-model-anthropic/client";
import type { SampleFn } from "./engine/core.js";

export function createModelProxyAdapter(options: {
  endpoint: string;
  model?: string;
  fetch: typeof fetch;
}): SampleFn {
  return createProxySample(options);
}
