// AUTHORED-BY Claude Opus 5.5
import { expect, it } from "vitest";
import {
  MAX_THREAD_DEPTH,
  mainTimeline,
  type ThreadMessage,
  threadMessages,
  threadRoots,
  threadSummaries,
} from "../src/apps/chat/lib/timeline";

const at = (minute: number) => `2026-11-01T10:${String(minute).padStart(2, "0")}:00.000Z`;
const root: ThreadMessage = { id: "r", published: at(0), author: "alice" };
const other: ThreadMessage = { id: "o", published: at(1), author: "bob" };
const first: ThreadMessage = { id: "a", inReplyTo: "r", published: at(2), author: "bob" };
const nested: ThreadMessage = { id: "b", inReplyTo: "a", published: at(3), author: "carol" };
const again: ThreadMessage = { id: "c", inReplyTo: "r", published: at(4), author: "bob" };
const orphan: ThreadMessage = { id: "d", inReplyTo: "missing", published: at(5) };

it("flattens replies to replies into the root's thread and keeps orphans in the main timeline", () => {
  const all = [root, other, first, nested, again, orphan];
  expect(threadRoots(all)).toEqual(
    new Map([
      ["a", "r"],
      ["b", "r"],
      ["c", "r"],
    ]),
  );
  expect(mainTimeline(all).map((message) => message.id)).toEqual(["r", "o", "d"]);
  expect(threadMessages(all, "r").map((message) => message.id)).toEqual(["r", "a", "b", "c"]);
});

it("summarises live replies: count, newest reply time and authors in order of first reply", () => {
  const deleted = { ...again, id: "e", published: at(6), deleted: true };
  const timeless: ThreadMessage = { id: "f", inReplyTo: "r" };
  expect(threadSummaries([root, first, nested, again, deleted, timeless, other])).toEqual(
    new Map([["r", { count: 4, lastReply: at(4), authors: ["bob", "carol"] }]]),
  );
  // A thread whose replies are all deleted has no summary; deleted replies keep their place.
  expect(threadSummaries([root, { ...first, deleted: true }]).size).toBe(0);
  expect(threadMessages([root, { ...first, deleted: true }], "r")).toHaveLength(2);
});

it("orders replies by time, then identifier, whatever order they arrive in", () => {
  const timeless: ThreadMessage = { id: "t", inReplyTo: "r" };
  for (const order of [
    [root, first, timeless],
    [root, timeless, first],
  ])
    expect(threadMessages(order, "r").map((message) => message.id)).toEqual(["r", "t", "a"]);
  const twin = { ...first, id: "a2" };
  expect(threadMessages([twin, again, root, first], "r").map((message) => message.id)).toEqual([
    "r",
    "a",
    "a2",
    "c",
  ]);
});

it("refuses missing roots, replies as roots, cycles, self-replies and over-deep chains", () => {
  expect(threadMessages([root], "missing")).toEqual([]);
  expect(threadMessages([root, first], "a")).toEqual([]);
  const loopA: ThreadMessage = { id: "x", inReplyTo: "y" };
  const loopB: ThreadMessage = { id: "y", inReplyTo: "x" };
  const self: ThreadMessage = { id: "s", inReplyTo: "s" };
  expect(threadRoots([loopA, loopB, self]).size).toBe(0);
  expect(mainTimeline([loopA, loopB, self])).toHaveLength(3);
  const chain: ThreadMessage[] = [{ id: "m0" }];
  for (let index = 1; index <= MAX_THREAD_DEPTH + 1; index++)
    chain.push({ id: `m${index}`, inReplyTo: `m${index - 1}` });
  const roots = threadRoots(chain);
  expect(roots.get(`m${MAX_THREAD_DEPTH}`)).toBe("m0");
  expect(roots.has(`m${MAX_THREAD_DEPTH + 1}`)).toBe(false);
});
