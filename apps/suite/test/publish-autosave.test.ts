// AUTHORED-BY Claude Opus 5.6
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createAutosave, type SaveState } from "../src/apps/publish/state/autosave";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());
function fixture() {
  const states: SaveState[] = [];
  const pending: { value: string; done: (ok: boolean) => void }[] = [];
  const save = vi.fn(
    (value: string) => new Promise<boolean>((done) => pending.push({ value, done })),
  );
  const autosave = createAutosave(save, (state) => states.push(state), {
    pause: 100,
    longest: 250,
  });
  const finish = async (ok = true) => {
    pending.shift()?.done(ok);
    await vi.advanceTimersByTimeAsync(0);
  };
  return { states, save, autosave, finish };
}
it("saves once writing pauses, and says so", async () => {
  const { states, save, autosave, finish } = fixture();
  autosave.change("a");
  await vi.advanceTimersByTimeAsync(60);
  autosave.change("ab");
  await vi.advanceTimersByTimeAsync(99);
  expect(save).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(save.mock.calls).toEqual([["ab"]]);
  await finish();
  expect(states).toEqual(["unsaved", "unsaved", "saving", "saved"]);
  expect(await autosave.flush()).toBe(true);
  expect(save).toHaveBeenCalledOnce();
});
it("does not wait for ever while someone keeps typing", async () => {
  const { save, autosave } = fixture();
  for (let i = 0; i < 5; i++) {
    autosave.change(String(i));
    await vi.advanceTimersByTimeAsync(60);
  }
  expect(save.mock.calls).toEqual([["4"]]);
});
it("sends words written during a save afterwards, never beside it", async () => {
  const { states, save, autosave, finish } = fixture();
  autosave.change("a");
  await vi.advanceTimersByTimeAsync(100);
  autosave.change("b");
  await finish();
  expect(states.at(-1)).toBe("unsaved");
  expect(save).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(100);
  expect(save).toHaveBeenLastCalledWith("b");
  autosave.change("c");
  await vi.advanceTimersByTimeAsync(100);
  expect(save).toHaveBeenCalledTimes(2);
  // Publishing asks for everything at once and waits for the last words too.
  const all = autosave.flush();
  await finish();
  expect(save).toHaveBeenLastCalledWith("c");
  await finish();
  expect(await all).toBe(true);
  expect(states.at(-1)).toBe("saved");
});
it("keeps failed words for the next try", async () => {
  const { states, save, autosave, finish } = fixture();
  autosave.change("a");
  const first = autosave.flush();
  await finish(false);
  expect(await first).toBe(false);
  expect(states.at(-1)).toBe("failed");
  const second = autosave.flush();
  await finish();
  expect(await second).toBe(true);
  expect(save.mock.calls).toEqual([["a"], ["a"]]);
});
it("still sends the last words after the screen closes, quietly", async () => {
  const { states, save, autosave, finish } = fixture();
  autosave.change("last");
  autosave.dispose();
  expect(save).toHaveBeenCalledWith("last");
  await finish();
  expect(states).toEqual(["unsaved"]);
});
it("forgets words that something else saved", async () => {
  const { states, save, autosave, finish } = fixture();
  autosave.change("a");
  await vi.advanceTimersByTimeAsync(100);
  autosave.change("b");
  autosave.settle();
  await finish();
  await vi.advanceTimersByTimeAsync(500);
  expect(save).toHaveBeenCalledOnce();
  expect(states.at(-1)).toBe("saved");
});
// Words written while a slow save was running once stayed on "Saving soon…" for ever: their pause
// ended during that save, and nothing was left to send them.
it("sends words written during a save that outlasts their pause", async () => {
  const { states, save, autosave, finish } = fixture();
  autosave.change("a");
  await vi.advanceTimersByTimeAsync(100);
  autosave.change("b");
  await vi.advanceTimersByTimeAsync(400);
  expect(save).toHaveBeenCalledOnce();
  await finish();
  expect(save).toHaveBeenLastCalledWith("b");
  await finish();
  expect(states.at(-1)).toBe("saved");
});
