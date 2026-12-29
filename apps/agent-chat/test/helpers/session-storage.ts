// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-37)
import {
  type EngineStorage,
  GenerationConflict,
  type SavedChat,
  type StoredEngine,
} from "../../src/engine/storage.js";

export function sessionStorage(initial?: StoredEngine): EngineStorage {
  let saved: StoredEngine = initial
    ? structuredClone(initial)
    : {
        generation: 0,
        invalid: false,
        halted: false,
        stopped: false,
        interrupted: false,
        stops: [],
      };
  let chat: SavedChat | undefined;
  let owner: number | undefined;
  const check = (expected = saved.generation) => {
    if (expected !== saved.generation) throw new GenerationConflict();
  };
  const load = async () => structuredClone({ ...saved, ownerGeneration: owner });
  const checkOwner = (expected: number | undefined) => {
    if (expected !== owner) throw new GenerationConflict();
  };
  return {
    async acquireOwnership() {
      owner = (owner ?? 0) + 1;
      return owner;
    },
    load,
    loadControl: load,
    async begin(expected, fence) {
      checkOwner(fence);
      check(expected);
      saved = { ...saved, interrupted: true };
    },
    async commit(checkpoint, expected, fence) {
      checkOwner(fence);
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
    async halt(expected, fence) {
      checkOwner(fence);
      check(expected);
      saved = { ...saved, generation: expected + 1, halted: true, interrupted: false };
      return saved.generation;
    },
    async queueStop(instruction, expected) {
      check(expected);
      saved = { ...saved, generation: expected + 1, stops: [...saved.stops, instruction] };
      return saved.generation;
    },
    async clear(expected, { halted = false, stopped = false } = {}, fence) {
      checkOwner(fence);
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
    async loadChat(kid, fence) {
      if (fence !== undefined) checkOwner(fence);
      if (kid === saved.principalKid) return structuredClone(chat);
    },
    async saveChat(kid, value, _signal, fence) {
      checkOwner(fence);
      if (kid !== saved.principalKid) throw new GenerationConflict();
      chat = structuredClone(value);
    },
  };
}
