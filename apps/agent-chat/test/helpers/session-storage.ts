// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-37)
import {
  type EngineStorage,
  GenerationConflict,
  type SavedChat,
  type StoredEngine,
} from "../../src/engine/storage.js";

export function sessionStorage(): EngineStorage {
  let saved: StoredEngine = {
    generation: 0,
    invalid: false,
    halted: false,
    stopped: false,
    interrupted: false,
    stops: [],
  };
  let chat: SavedChat | undefined;
  const check = (expected = saved.generation) => {
    if (expected !== saved.generation) throw new GenerationConflict();
  };
  const load = async () => structuredClone(saved);
  return {
    load,
    loadControl: load,
    async begin(expected) {
      check(expected);
      saved = { ...saved, interrupted: true };
    },
    async commit(checkpoint, expected) {
      check(expected);
      const generation = expected + 1;
      const previous = saved.snapshot as typeof checkpoint | undefined;
      const runtimes = Object.fromEntries(
        Object.entries(checkpoint.runtimes).map(([id, data]) => {
          const prior = previous?.runtimes[id];
          return [
            id,
            {
              ...data,
              state: data.state ?? prior?.state,
              entries: [...(prior?.entries ?? []), ...data.entries],
            },
          ];
        }),
      );
      saved = structuredClone({
        generation,
        principalKid: checkpoint.principal.kid,
        snapshot: { ...checkpoint, generation, runtimes, version: 3 },
        invalid: false,
        halted: false,
        stopped: checkpoint.stopped,
        interrupted: false,
        stops: [],
      });
      return generation;
    },
    async halt(expected) {
      check(expected);
      saved = { ...saved, generation: expected + 1, halted: true, interrupted: false };
      return saved.generation;
    },
    async queueStop(instruction, expected) {
      check(expected);
      saved = { ...saved, generation: expected + 1, stops: [...saved.stops, instruction] };
      return saved.generation;
    },
    async clear(expected, { halted = false, stopped = false } = {}) {
      check(expected);
      chat = undefined;
      saved = {
        generation: saved.generation + 1,
        invalid: false,
        halted,
        stopped,
        interrupted: false,
        stops: [],
      };
      return saved.generation;
    },
    async clearOtherMode() {},
    async loadChat(kid) {
      if (kid === saved.principalKid) return structuredClone(chat);
    },
    async saveChat(kid, value) {
      if (kid !== saved.principalKid) throw new GenerationConflict();
      chat = structuredClone(value);
    },
  };
}
