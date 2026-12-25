// AUTHORED-BY Claude Opus 5.6
/** Who waits, and who is refused, when two changes in Drive want the same item. */
import { expect, it } from "vitest";
import { sourceOperation, whenMade } from "../src/apps/drive/lib/client/source-operations";
import { deferred } from "./drive-ui-dom";

const none = new Set<string>();
const waits = { waits: true };
const refused = { kind: "operation-in-progress" };
/** Work on `urls` that lasts until its gate opens. */
function begin(urls: string[], made: string[] = [], held?: ReadonlySet<string>) {
  const gate = deferred<void>();
  const done = sourceOperation(urls, () => gate.promise, held, { made, waits: true });
  return { done, finish: () => gate.resolve(), fail: (error: Error) => gate.reject(error) };
}

// A copy is listed as soon as the server has it, before Drive has finished checking it. Moving it
// at that moment was refused with "An operation for this item is already in progress".
it("a change to a copy that is still being made waits for it", async () => {
  const order: string[] = [];
  const copy = begin(["wait/a", "wait/copy of a"], ["wait/copy of a"]);
  const move = sourceOperation(
    ["wait/copy of a", "wait/b"],
    async () => order.push("moved"),
    none,
    waits,
  );
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(order).toEqual([]);
  order.push("copied");
  copy.finish();
  await Promise.all([copy.done, move]);
  expect(order).toEqual(["copied", "moved"]);
});

it("the change goes on when the copy fails, and says itself what is wrong", async () => {
  const copy = begin(["fail/a", "fail/b"], ["fail/b"]);
  const next = sourceOperation(["fail/b"], async () => "looked", none, waits);
  copy.fail(new Error("full"));
  await expect(copy.done).rejects.toThrow("full");
  expect(await next).toBe("looked");
});

it("of two changes that waited for the same copy, only the first is made", async () => {
  const copy = begin(["two/a", "two/b"], ["two/b"]);
  const [first, second] = [begin(["two/b"]), begin(["two/b"])];
  const late = expect(second.done).rejects.toMatchObject(refused);
  copy.finish();
  await late;
  first.finish();
  await Promise.all([copy.done, first.done]);
});

it("the item being copied is still refused, whatever else could be waited for", async () => {
  const copy = begin(["src/a", "src/b"], ["src/b"]);
  for (const urls of [["src/a"], ["src/b", "src/a"]])
    await expect(sourceOperation(urls, async () => 1, none, waits)).rejects.toMatchObject(refused);
  copy.finish();
  await copy.done;
});

it("work that already holds an item never waits, so two can't wait for each other", async () => {
  const copy = begin(["held/a", "held/b"], ["held/b"]);
  const inner = sourceOperation(["held/b"], async () => 1, new Set(["held/c"]), waits);
  await expect(inner).rejects.toMatchObject(refused);
  copy.finish();
  await copy.done;
  // What it makes itself is part of the larger change, which must end first.
  const part = begin(["held/d"], ["held/d"], new Set(["held/c"]));
  await expect(sourceOperation(["held/d"], async () => 1, none, waits)).rejects.toMatchObject(
    refused,
  );
  part.finish();
  await part.done;
});

it("waiting for a copy ends when the person cancels, and not otherwise", async () => {
  const copy = begin(["stop/a", "stop/b"], ["stop/b"]);
  const stop = new AbortController();
  const wait = (signal: AbortSignal) =>
    sourceOperation(["stop/b"], async () => 1, none, { waits: true, signal });
  const stopped = expect(wait(stop.signal)).rejects.toMatchObject({ name: "AbortError" });
  stop.abort();
  await stopped;
  await expect(wait(stop.signal)).rejects.toMatchObject({ name: "AbortError" });
  const other = wait(new AbortController().signal);
  copy.finish();
  await copy.done;
  expect(await other).toBe(1);
});

it("new contents for a copy that is still being made are refused, not kept waiting", async () => {
  const copy = begin(["write/a", "write/b"], ["write/b"]);
  await expect(sourceOperation(["write/b"], async () => 1)).rejects.toMatchObject(refused);
  copy.finish();
  await copy.done;
  expect(await sourceOperation(["write/b"], async () => 1)).toBe(1);
});

it("whoever wants the contents of an item waits until it is complete, also inside a folder", async () => {
  // A file moved into a folder was listed there, and could be downloaded, while it was still empty.
  const finish = Promise.withResolvers<void>();
  const work = sourceOperation(["w/a.txt", "w/new/"], () => finish.promise, none, {
    made: ["w/new/"],
    waits: true,
  });
  const seen: string[] = [];
  const all = ["w/new/", "w/new/deep/b.txt"].map((url) => whenMade(url).then(() => seen.push(url)));
  // The source is whole, and so is everything else.
  await whenMade("w/a.txt");
  await whenMade("w/new.txt");
  await Promise.resolve();
  expect(seen).toEqual([]);
  const closed = new AbortController();
  const left = whenMade("w/new/", closed.signal);
  closed.abort(new Error("closed"));
  await expect(left).rejects.toThrow("closed");
  finish.resolve();
  await work;
  await Promise.all(all);
  expect(seen).toHaveLength(2);
});
