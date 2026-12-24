// AUTHORED-BY Claude Opus 5.6
import {
  addElement,
  deleteElements,
  emptyScene,
  moveElements,
  parseScene,
  rectangle,
  type Scene,
  serializeScene,
  text,
  writtenIn,
} from "@jeswr/excalidraw-scene";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  bringBack,
  COMMENTS_KEY,
  editMessage,
  pinOf,
  placeAt,
  removeMessage,
  reply,
  resolveThread,
  startThread,
  threadsOf,
  withoutComments,
} from "../src/apps/whiteboard/lib/comments";
import { LOOK_MS, lookOften } from "../src/apps/whiteboard/lib/look";
import { mergeScenes } from "../src/apps/whiteboard/lib/merge";
import { addNotes, afterNote, linesForNotes, makeNote } from "../src/apps/whiteboard/lib/notes";
import { comment, commit, history, redo, undo } from "../src/apps/whiteboard/state/history";
import { kindOf } from "../src/apps/whiteboard/state/style";

const ANA = "https://ana.example/profile#me";
const BEN = "https://ben.example/profile#me";
const box = rectangle(100, 100, 200, 100, { id: "box" });
const plan = addElement(emptyScene(), box);
const said = (scene: Scene) =>
  threadsOf(scene).map(({ messages }) => messages.map(({ text: words }) => words));
const first = (scene: Scene) => threadsOf(scene)[0] as ReturnType<typeof threadsOf>[number];
const begin = (scene: Scene, words: string, by = ANA) =>
  startThread(scene, placeAt(scene, [150, 125], "box"), by, words);

describe("comments on a board", () => {
  it("are kept in the board's file, and a file without any has no field for them", () => {
    const talked = begin(plan, "  Is this the right size? ");
    const read = parseScene(serializeScene(talked));
    expect(said(read)).toEqual([["Is this the right size?"]]);
    expect(
      COMMENTS_KEY in removeMessage(read, first(read).id, first(read).messages[0]?.id ?? ""),
    ).toBe(false);
    expect(serializeScene(withoutComments(read))).not.toContain("right size");
    expect(withoutComments(plan)).toBe(plan);
  });
  it("move with their shape, and stay where they were once it has gone", () => {
    const talked = begin(plan, "Here");
    expect(pinOf(talked, first(talked))).toEqual([150, 125]);
    const moved = moveElements(talked, ["box"], 40, -10);
    expect(pinOf(moved, first(moved))).toEqual([190, 115]);
    const gone = deleteElements(moved, ["box"]);
    expect(pinOf(gone, first(gone))).toEqual([150, 125]);
    expect(placeAt(plan, [1, 2])).not.toHaveProperty("shape");
    expect(placeAt(plan, [1, 2], "no-such-shape")).not.toHaveProperty("shape");
    // A flat line has no height to share out.
    const flat = { ...rectangle(0, 0, 0, 0, { id: "flat" }), width: 0, height: 0 };
    const on = placeAt({ ...plan, elements: [flat] }, [5, 5], "flat");
    expect(on.shape).toEqual({ id: "flat", across: 0, down: 0 });
  });
  it("are answered, resolved, opened again by an answer, corrected and taken away", () => {
    let scene = begin(plan, "Bigger?");
    const { id } = first(scene);
    const other = begin(scene, "Another matter");
    expect(said(reply(other, id, BEN, "Yes"))).toEqual([["Bigger?", "Yes"], ["Another matter"]]);
    expect(said(removeMessage(other, id, first(other).messages[0]?.id as string))).toEqual([
      ["Another matter"],
    ]);
    scene = resolveThread(scene, id, true);
    expect(first(scene).resolved).toBe(true);
    scene = reply(scene, id, BEN, "Yes, by half");
    expect(first(scene).resolved).toBe(false);
    const answer = first(scene).messages[1]?.id as string;
    scene = editMessage(scene, id, answer, "Yes, double it");
    expect(said(scene)).toEqual([["Bigger?", "Yes, double it"]]);
    const before = first(scene);
    const without = removeMessage(scene, id, answer);
    expect(said(without)).toEqual([["Bigger?"]]);
    // Undo brings it back beside what was said since, and a whole thread as it was.
    expect(said(bringBack(reply(without, id, ANA, "Why?"), before))).toEqual([
      ["Bigger?", "Yes, double it", "Why?"],
    ]);
    expect(said(bringBack(withoutComments(scene), before))).toEqual(said(scene));
  });
  it("leaves out what is not a comment, and never trusts who or how much", () => {
    const good = {
      id: "t",
      x: 1,
      y: 2,
      messages: [{ id: "m", by: ANA, at: "2026-12-24T10:00:00Z", text: "x".repeat(9000) }],
    };
    const [written] = good.messages;
    const unreadable = [
      "words",
      { ...written, id: "" },
      { ...written, at: 5 },
      { ...written, at: "yesterday" },
      { ...written, text: 5 },
      { ...written, text: "  " },
      { ...written, by: 5 },
      { ...written, by: `https://ana.example/${"a".repeat(2000)}` },
    ];
    const wrong = { ...good.messages[0], by: "javascript:alert(1)" };
    const scene = {
      ...plan,
      [COMMENTS_KEY]: [
        null,
        { id: "none", x: 1, y: 2, messages: [] },
        { ...good, id: "far", x: 1e300 },
        { ...good, id: "who", messages: [wrong, { ...wrong, by: "nobody" }] },
        { ...good, id: "nonsense", messages: unreadable },
        { ...good, id: "" },
        { ...good, id: "low", y: "2" },
        { ...good, shape: { id: "box" } },
        good,
      ],
    };
    const threads = threadsOf(scene);
    expect(threads.map(({ id }) => id)).toEqual(["t"]);
    expect(threads[0]?.messages[0]?.text).toHaveLength(5000);
    expect(threads[0]).not.toHaveProperty("shape");
    expect(threadsOf({ ...plan, [COMMENTS_KEY]: "none" })).toEqual([]);
  });
  it("are no step to undo: Undo takes back the drawing and leaves what was said", () => {
    let state = commit(history(plan), moveElements(plan, ["box"], 5, 5));
    state = comment(state, begin(state.present, "Moved it"));
    expect(state.past).toHaveLength(1);
    expect(comment(state, state.present)).toBe(state);
    state = undo(state);
    expect(state.present.elements[0]?.x).toBe(100);
    expect(said(state.present)).toEqual([["Moved it"]]);
    expect(said(redo(state).present)).toEqual([["Moved it"]]);
    // Said, then taken away: an older drawing does not bring it back.
    const quiet = comment(state, withoutComments(state.present));
    expect(COMMENTS_KEY in redo(quiet).present).toBe(false);
  });
  it("from two people at once all stay", () => {
    const base = begin(plan, "Start");
    const { id } = first(base);
    const mine = begin(reply(base, id, ANA, "Mine"), "New from me");
    const theirs = resolveThread(reply(base, id, BEN, "Theirs"), id, true);
    const merged = mergeScenes(base, mine, theirs);
    expect(said(merged)[0]).toHaveLength(3);
    expect(said(merged)[0]).toEqual(expect.arrayContaining(["Start", "Mine", "Theirs"]));
    expect(said(merged)[1]).toEqual(["New from me"]);
    expect(first(merged).resolved).toBe(true);
    // One takes it away and the other leaves it be: it goes. If the other answered, it stays.
    const empty = withoutComments(base);
    expect(COMMENTS_KEY in mergeScenes(base, base, empty)).toBe(false);
    expect(COMMENTS_KEY in mergeScenes(base, empty, base)).toBe(false);
    expect(said(mergeScenes(base, empty, theirs))[0]).toContain("Theirs");
    // Neither copy knows what the board was before: both answers stay.
    const apart = mergeScenes(plan, resolveThread(base, id, true), reply(base, id, BEN, "Yes"));
    expect(said(apart)).toEqual([["Start", "Yes"]]);
    expect(first(apart).resolved).toBe(true);
    const root = first(base).messages[0]?.id as string;
    const corrected = mergeScenes(base, base, editMessage(base, id, root, "Begin"));
    expect(said(corrected)).toEqual([["Begin"]]);
    const both = mergeScenes(base, editMessage(base, id, root, "Mine"), theirs);
    expect(said(both)[0]).toContain("Mine");
  });
});

describe("sticky notes in quantity", () => {
  it("come one from each line, without list marks", () => {
    expect(linesForNotes("- Buy bulbs\r\n\n 2) Dig\n• Water \n-5 degrees")).toEqual([
      "Buy bulbs",
      "Dig",
      "Water",
      "-5 degrees",
    ]);
    const made = addNotes(plan, ["One", "Two", "Three"], [0, 300]);
    const notes = made.scene.elements.filter((e) => made.ids.includes(e.id));
    expect(notes.map(kindOf)).toEqual(["note", "note", "note"]);
    expect(notes.map(({ x, y }) => [x, y])).toEqual([
      [0, 300],
      [200, 300],
      [0, 500],
    ]);
    expect(made.scene.elements.filter((e) => e.type === "text").map(writtenIn)).toEqual([
      "One",
      "Two",
      "Three",
    ]);
    expect(() => serializeScene(made.scene)).not.toThrow();
  });
  it("go beside the last one, past whatever is there", () => {
    const note = makeNote([0, 0]);
    const free = addElement(emptyScene(), note);
    expect(afterNote(free, note)).toEqual([200, 0]);
    const taken = addElement(free, text(250, 20, "Here already"));
    expect(afterNote(taken, note)[0]).toBeGreaterThan(200);
  });
});

describe("looking for what others drew", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  it("goes on while the page is on screen, until it is stopped", () => {
    vi.useFakeTimers();
    const page = { visibilityState: "visible" };
    vi.stubGlobal("document", page);
    const check = vi.fn();
    const stop = lookOften(check);
    vi.advanceTimersByTime(LOOK_MS * 2);
    expect(check).toHaveBeenCalledTimes(2);
    page.visibilityState = "hidden";
    vi.advanceTimersByTime(LOOK_MS * 2);
    expect(check).toHaveBeenCalledTimes(2);
    page.visibilityState = "visible";
    vi.advanceTimersByTime(LOOK_MS);
    expect(check).toHaveBeenCalledTimes(3);
    stop();
    vi.advanceTimersByTime(LOOK_MS * 2);
    expect(check).toHaveBeenCalledTimes(3);
  });
});
