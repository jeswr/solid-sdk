// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { createKeyedTurns, createSideBySide, createTurns } from "./side-by-side.js";

const settle = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
};
/** A step that ends when told to, and what has been started. */
function steps() {
  const started: string[] = [];
  const ends = new Map<string, { resolve: () => void; reject: (error: unknown) => void }>();
  const step = (name: string) => () => {
    started.push(name);
    return new Promise<void>((resolve, reject) => ends.set(name, { resolve, reject }));
  };
  const end = async (name: string, error?: unknown) => {
    if (error === undefined) ends.get(name)?.resolve();
    else ends.get(name)?.reject(error);
    await settle();
  };
  return { started, step, end };
}

describe("turns", () => {
  it("runs one step at a time, in order, and goes on after a failure", async () => {
    const { started, step, end } = steps();
    const turn = createTurns();
    const first = turn(step("a"));
    const second = turn(step("b"));
    await settle();
    expect(started).toEqual(["a"]);
    first.catch(() => {});
    await end("a", new Error("no"));
    await expect(first).rejects.toThrow("no");
    expect(started).toEqual(["a", "b"]);
    await end("b");
    await expect(second).resolves.toBeUndefined();
  });

  it("holds back only steps that share a key", async () => {
    const { started, step, end } = steps();
    const turn = createKeyedTurns();
    const all = [
      turn(["x"], step("a")),
      turn(["y"], step("b")),
      turn(["x", "y"], step("c")),
      turn(["x", "x"], step("d")),
      turn(["z"], step("e")),
    ];
    await settle();
    expect(started).toEqual(["a", "b", "e"]);
    all[0]?.catch(() => {});
    await end("a", new Error("no"));
    expect(started).not.toContain("c");
    await end("b");
    expect(started).toEqual(["a", "b", "e", "c"]);
    await end("c");
    expect(started.at(-1)).toBe("d");
    await end("d");
    await end("e");
    const again = turn(["x"], step("f"));
    await settle();
    expect(started.at(-1)).toBe("f");
    await end("f");
    await again;
  });
});

describe("side by side", () => {
  it("starts no more than the limit, and lets the caller read on when there is room", async () => {
    const { started, step, end } = steps();
    const work = createSideBySide(2);
    await work.start(step("a"));
    await work.start(step("b"));
    let admitted = false;
    const third = work.start(step("c")).then(() => {
      admitted = true;
    });
    await settle();
    expect([started, admitted]).toEqual([["a", "b"], false]);
    await end("b");
    await third;
    expect(started).toEqual(["a", "b", "c"]);
    let finished = false;
    const done = work.finish().then(() => {
      finished = true;
    });
    await end("a");
    expect(finished).toBe(false);
    await end("c");
    await done;
  });

  it("holds no more than the bytes allowed, but always one task", async () => {
    const { started, step, end } = steps();
    const work = createSideBySide(10, 100);
    await work.start(step("large"), 1000);
    const next = work.start(step("a"), 60);
    await settle();
    expect(started).toEqual(["large"]);
    await end("large");
    await next;
    await work.start(step("b"), 40);
    const over = work.start(step("c"), 1);
    await settle();
    expect(started).toEqual(["large", "a", "b"]);
    await end("a");
    await over;
    await end("b");
    await end("c");
    await work.finish();
  });

  it("starts nothing after a failure, and reports it once the others have settled", async () => {
    const { started, step, end } = steps();
    const work = createSideBySide(3);
    await work.start(step("a"));
    await work.start(step("b"));
    await end("a", new Error("first"));
    let settled: unknown;
    const refused = work.start(step("c")).catch((error: Error) => {
      settled = error.message;
    });
    await settle();
    expect(settled).toBeUndefined();
    await end("b", new Error("second"));
    await refused;
    expect(settled).toBe("first");
    expect(started).toEqual(["a", "b"]);
    await expect(work.finish()).rejects.toThrow("first");
  });
});
