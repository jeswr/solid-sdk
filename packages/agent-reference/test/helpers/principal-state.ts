// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38e)
import type { AgentRuntimeOptions } from "../../src/runtime/agent.js";
import type { StateStore } from "../../src/store/state.js";

/** Load a fixture snapshot with the same ownership marker as a claimed runtime. */
export function stateForPrincipal(
  store: StateStore,
  { actor, party }: AgentRuntimeOptions["identity"],
) {
  const state = store.load();
  state.domain._principal = { actor, ...(party ? { party } : {}) };
  return state;
}
