// AUTHORED-BY Claude Opus 5.6
import { createRequire } from "node:module";
import {
  addElement,
  emptyScene,
  moveElements,
  rectangle,
  type Scene,
  type SceneElement,
} from "@jeswr/excalidraw-scene";
import { StorageError } from "@jeswr/storage-client";
import { afterEach, describe, expect, it, vi } from "vitest";
import "./drive-ui-dom";
import { ArrivalMarks, MARKED_MS } from "../src/apps/whiteboard/components/arrival-marks";
import { BoardEditor } from "../src/apps/whiteboard/components/editor";
import { arrivedShapes, MOST_MARKS } from "../src/apps/whiteboard/lib/arrivals";
import { placeAt, startThread } from "../src/apps/whiteboard/lib/comments";
import type { Board } from "../src/apps/whiteboard/lib/repository";
import { type Arrival, BoardAutosave } from "../src/apps/whiteboard/state/autosave";

const { act, cleanup, render } = createRequire(
  new URL("../../../packages/suite-ui/package.json", import.meta.url),
)(
  "@testing-library/react",
) as typeof import("../../../packages/suite-ui/node_modules/@testing-library/react");
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const shape = (id: string, x = 0) => rectangle(x, 0, 10, 10, { id });
const sceneOf = (...elements: SceneElement[]): Scene => ({ ...emptyScene(), elements });
const many = (count: number, prefix = "s") =>
  Array.from({ length: count }, (_, i) => shape(`${prefix}${i}`, i * 20));
const edited = (e: SceneElement, patch: object) =>
  ({ ...e, ...patch, version: e.version + 1, versionNonce: e.versionNonce + 1 }) as SceneElement;

describe("which shapes someone else has drawn", () => {
  const base = sceneOf(...many(8));
  const [s0, s1, s2, ...others] = base.elements as [SceneElement, SceneElement, SceneElement];
  it("are those added or changed, not those deleted or only talked about", () => {
    const theirs = sceneOf(s0, edited(s1, { x: 500 }), edited(s2, { isDeleted: true }), ...others);
    expect(arrivedShapes([{ base, theirs: addElement(theirs, shape("new")) }])).toEqual([
      "s1",
      "new",
    ]);
    const talked = startThread(base, placeAt(base, [5, 5], "s0"), "https://ana.example/#me", "Hi");
    expect(arrivedShapes([{ base, theirs: talked }])).toEqual([]);
    // One that was deleted is new when it comes back.
    expect(arrivedShapes([{ base: theirs, theirs: { ...theirs, elements: [s2] } }])).toEqual([
      "s2",
    ]);
  });
  it("leave out one that only had an arrow attached, and count a label as its shape", () => {
    const attached = edited(s0, { boundElements: [{ id: "arrow", type: "arrow" }] });
    const label = { ...shape("label"), containerId: "s1" } as unknown as SceneElement;
    const loose = { ...shape("loose"), containerId: "gone" } as unknown as SceneElement;
    const theirs = sceneOf(attached, s1, s2, ...others, label, loose);
    expect(arrivedShapes([{ base, theirs }])).toEqual(["s1", "loose"]);
  });
  it("are none when the whole board is different, unless it holds only a few", () => {
    expect(arrivedShapes([{ base, theirs: sceneOf(...many(8, "t")) }])).toEqual([]);
    expect(arrivedShapes([{ base, theirs: moveElements(base, ["s0", "s1"], 5, 5) }])).toEqual([
      "s0",
      "s1",
    ]);
    expect(arrivedShapes([{ base: emptyScene(), theirs: sceneOf(s0) }])).toEqual(["s0"]);
  });
  it("come from every change that was waiting, up to a limit", () => {
    const more = sceneOf(...base.elements, ...many(MOST_MARKS + 5, "t"));
    const last = addElement(more, shape("last"));
    const found = arrivedShapes([
      { base, theirs: more },
      { base: more, theirs: last },
    ]);
    expect([found.length, found[0], found.at(-1)]).toEqual([MOST_MARKS, "t6", "last"]);
  });
});

describe("the outline round them", () => {
  const elements = many(3);
  const marks = (arrived: readonly string[], zoom = 1) => (
    <svg>
      <title>Board</title>
      <ArrivalMarks arrived={arrived} elements={elements} area={null} zoom={zoom} />
    </svg>
  );
  const drawn = () => [...document.querySelectorAll(".wb-arrivals rect")];
  it("shows for a moment, one width at every zoom, and out of the way", () => {
    vi.useFakeTimers();
    const { rerender } = render(marks([]));
    expect(document.querySelector(".wb-arrivals")).toBeNull();
    const one = ["s0", "gone"];
    rerender(marks(one, 0.5));
    expect(drawn().map((e) => e.getAttribute("stroke-width"))).toEqual(["5"]);
    const group = document.querySelector(".wb-arrivals");
    expect(group?.getAttribute("aria-hidden")).toBe("true");
    expect(group?.getAttribute("pointer-events")).toBe("none");
    act(() => void vi.advanceTimersByTime(MARKED_MS / 2));
    // The next change leaves the first to fade, and each shape has one outline.
    rerender(marks(["s1"]));
    expect(drawn()).toHaveLength(2);
    act(() => void vi.advanceTimersByTime(MARKED_MS / 2));
    expect(drawn().map((e) => e.getAttribute("x"))).toEqual(["15"]);
    rerender(marks(["s1", "s2"]));
    expect(drawn()).toHaveLength(2);
    act(() => void vi.advanceTimersByTime(MARKED_MS));
    expect(document.querySelector(".wb-arrivals")).toBeNull();
  });
  it("comes with a change to an open board", async () => {
    const url = "https://pod.example/whiteboards/plan.ttl";
    const board = {
      id: url,
      descriptor: url,
      title: "Plan",
      etag: '"1"',
      metadata: { sceneDocument: "" },
      scene: sceneOf(...elements),
    } as unknown as Board;
    const theirs = { ...board, etag: '"2"', scene: addElement(board.scene, shape("new", 100)) };
    let check: () => unknown = () => {};
    render(
      <BoardEditor
        board={board}
        repository={{ save: vi.fn(), version: async () => '"2"', read: async () => theirs }}
        onBack={() => {}}
        onChange={() => {}}
        retain={() => {}}
        onCopy={() => {}}
        hasDraft={false}
        watch={(look) => {
          check = look;
          return () => {};
        }}
      />,
    );
    expect(drawn()).toHaveLength(0);
    let news: unknown;
    await act(async () => {
      news = await check();
    });
    expect(news).toBe(true);
    expect(drawn().map((e) => e.getAttribute("x"))).toEqual(["95"]);
  });
});

describe("whether something new has come in", () => {
  const start = sceneOf(shape("a"));
  const open = () => {
    const pod = { etag: "1", scene: start };
    const board = { id: "b", descriptor: "b", title: "B", etag: "1", scene: start };
    const now = () => ({ ...board, ...pod }) as unknown as Board;
    const version = vi.fn(async () => pod.etag);
    const save = vi.fn(async (from: Board, scene: Scene) => {
      if (from.etag !== pod.etag)
        throw new StorageError("precondition-failed", { method: "PUT", url: "b" });
      Object.assign(pod, { etag: `${Number(pod.etag) + 1}`, scene });
      return now();
    });
    const arrived = vi.fn((_: Arrival) => {});
    const writer = new BoardAutosave(
      { read: async () => now(), version, save },
      now(),
      () => {},
      0,
      arrived,
      true,
    );
    const theirs = (id: string) =>
      Object.assign(pod, {
        etag: `${Number(pod.etag) + 1}`,
        scene: addElement(pod.scene, shape(id)),
      });
    return { writer, theirs, version, arrived };
  };
  it("is said once, to everyone who asks at the same time", async () => {
    const { writer, theirs, version } = open();
    expect(await writer.refresh()).toBe(false);
    theirs("b");
    expect(await Promise.all([writer.refresh(), writer.refresh()])).toEqual([true, true]);
    expect(await writer.refresh()).toBe(false);
    theirs("c");
    // It joins a look already under way for something else.
    const before = version.mock.calls.length;
    const confirming = writer.confirm();
    await Promise.resolve();
    const news = await writer.refresh();
    expect(await confirming).toBe(true);
    expect([news, version.mock.calls.length - before]).toEqual([true, 1]);
    version.mockRejectedValueOnce(new Error("offline"));
    const both = await Promise.allSettled([writer.refresh(), writer.refresh()]);
    expect(both.map(({ status }) => status)).toEqual(["rejected", "fulfilled"]);
  });
  it("is also said of what a save here brought in", async () => {
    const { writer, theirs, arrived } = open();
    theirs("b");
    writer.update(addElement(start, shape("mine")));
    await writer.flush();
    expect(arrived).toHaveBeenCalledOnce();
    expect(await writer.refresh()).toBe(true);
    expect(await writer.refresh()).toBe(false);
  });
});
