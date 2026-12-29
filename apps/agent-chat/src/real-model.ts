// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-flag)
import type { SampleFn } from "./engine/core.js";

export async function createRealModelSample(): Promise<SampleFn | undefined> {
  const endpoint = import.meta.env.VITE_ERRAND_MODEL_PROXY;
  if (!endpoint) return undefined;
  const { createModelProxyAdapter } = await import("./real-model-proxy-adapter.js");
  return createModelProxyAdapter({
    endpoint,
    model: import.meta.env.VITE_ERRAND_MODEL,
    fetch: globalThis.fetch.bind(globalThis),
  });
}
