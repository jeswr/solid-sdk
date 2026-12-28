// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { validLink } from "../src/apps/docs/lib/editor/logic";
import {
  type AxisChange,
  axisIndex,
  newAxisIds,
  reconcileAxis,
  spliceAxis,
} from "../src/apps/sheets/lib/collaboration/model";
import { painted, pause } from "../src/apps/sheets/lib/pause";
import { harness } from "./sheets-workbook-helpers";

/**
 * A sheet of 20,000 rows used to take a minute and a half to import and half a second to edit. These
 * hold the quick versions of the rules for rows and columns to what the slow ones did.
 */
const pick = (seed: number) => {
  let state = seed;
  return (below: number) => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return Math.floor((state / 2147483648) * below);
  };
};
const letters = "abcdefghijklmnop".split("");

describe("identities of rows and columns", () => {
  it("are short, all different, and enough for the longest sheet", () => {
    const ids = newAxisIds(50_000);
    expect(new Set(ids).size).toBe(50_000);
    for (const id of ids.slice(-100)) expect(id).toMatch(/^[0-9a-z]{14}$/);
    expect(newAxisIds(0)).toEqual([]);
  });

  it("are looked up in an index made once for each order of the rows", () => {
    const ids = ["a", "b"];
    expect(axisIndex(ids).get("b")).toBe(1);
    expect(axisIndex(ids)).toBe(axisIndex(ids));
    expect(axisIndex(["b", "a"]).get("b")).toBe(0);
  });
});

describe("inserting and deleting rows in the log", () => {
  /** One row at a time, as it was. */
  function slowly(array: Y.Array<string>, index: number, count: number, insert: string[]) {
    const ids = [...new Set(array.toArray())];
    const removed = new Set(ids.slice(index, index + count));
    for (let i = array.length - 1; i >= 0; i--) if (removed.has(array.get(i))) array.delete(i, 1);
    const before = ids.filter((id) => !removed.has(id))[index];
    array.insert(before === undefined ? array.length : array.toArray().indexOf(before), insert);
  }
  it("gives the same rows as doing it one at a time, also when two people moved a row", () => {
    for (let seed = 1; seed <= 300; seed++) {
      const next = pick(seed);
      const [fast, slow] = [new Y.Doc().getArray<string>("a"), new Y.Doc().getArray<string>("a")];
      // A row that two people moved at once is in the log twice.
      const start = Array.from({ length: next(12) }, () => letters[next(10)] as string);
      const edit = [next(12), next(5), letters.slice(10, 10 + next(4))] as const;
      for (const array of [fast, slow]) array.insert(0, start);
      spliceAxis(fast, ...edit);
      slowly(slow, ...edit);
      expect(fast.toArray(), `seed ${seed}`).toEqual(slow.toArray());
    }
  });
  it("deletes 5,000 rows next to each other in one step", () => {
    const array = new Y.Doc().getArray<string>("a");
    array.insert(0, newAxisIds(20_000));
    const remove = vi.spyOn(array, "delete");
    spliceAxis(array, 10, 5000, []);
    expect(remove.mock.calls).toEqual([[10, 5000]]);
    expect(array.length).toBe(15_000);
  });
});

it("turns one order of rows into another, whatever the two are", () => {
  for (let seed = 1; seed <= 300; seed++) {
    const next = pick(seed);
    const shuffled = () =>
      letters
        .map((id) => [next(1000), id] as const)
        .sort(([a], [b]) => a - b)
        .map(([, id]) => id)
        .slice(0, next(letters.length));
    const [from, to] = [shuffled(), shuffled()];
    const rows = [...from];
    let position = 0;
    reconcileAxis(from, to, (edit: AxisChange) => {
      if (edit.kind === "insert") {
        // What is inserted is named by where it ends up.
        rows.splice(edit.index, 0, ...to.slice(edit.index, edit.index + edit.count));
      } else {
        const taken = rows.splice(edit.index, edit.count);
        if (edit.kind === "move") rows.splice(edit.destination as number, 0, ...taken);
      }
      position++;
    });
    expect(rows, `seed ${seed} after ${position} steps`).toEqual(to);
  }
});

describe("telling a link from the text of a cell", () => {
  it("does not try to read ordinary text as an address", () => {
    const read = vi.spyOn(globalThis, "URL");
    for (const text of ["Person 12", "2026-01-04", "12:30", "javascript:alert(1)", "north/south"])
      expect(validLink(text)).toBeNull();
    expect(read).not.toHaveBeenCalled();
    read.mockRestore();
    expect(validLink("HTTPS://example.org/a")).toBe("https://example.org/a");
    expect(validLink("mailto:a@example.org")).toBe("mailto:a@example.org");
  });
});

describe("letting the page draw", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("answers a key between reading the old workbook and writing the new one", async () => {
    const h = await harness();
    const book = await h.service.create({ title: "Long" });
    const order: string[] = [];
    h.setHook((call) => {
      if (call.method === "GET" && call.url.endsWith("index.ttl") && !order.length) {
        order.push("read");
        const { port1, port2 } = new MessageChannel();
        port1.onmessage = () => {
          order.push("key");
          port1.close();
        };
        port2.postMessage(null);
      }
      if (call.method === "PUT" && call.url.endsWith("workbook.json")) order.push("write");
      return undefined;
    });
    await h.service.save(book.container, book.snapshot, book.version);
    expect(order).toEqual(["read", "key", "write"]);
  });
  it("goes on after other waiting work", async () => {
    const order: string[] = [];
    setTimeout(() => order.push("key"), 0);
    await new Promise((resolve) => setTimeout(resolve, 5));
    await pause();
    order.push("work");
    expect(order).toEqual(["key", "work"]);
  });
  it("waits for a frame, but not for ever in a tab out of sight", async () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => frames.push(run));
    let drawn = false;
    const wait = painted().then(() => {
      drawn = true;
    });
    frames.shift()?.(0);
    await pause();
    expect(drawn).toBe(false);
    frames.shift()?.(0);
    await wait;
    expect(drawn).toBe(true);
    const from = performance.now();
    await painted();
    expect(performance.now() - from).toBeGreaterThan(200);
  });
});
