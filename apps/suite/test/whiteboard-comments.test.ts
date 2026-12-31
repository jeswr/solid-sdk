// AUTHORED-BY GPT-6.3 Astra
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
import { Deletions } from "../src/apps/whiteboard/lib/deletions";
import type { BoardDrafts } from "../src/apps/whiteboard/lib/drafts";
import {
  BUSY_FOR_MS,
  BUSY_LOOK_MS,
  LOOK_MS,
  lookOften,
  QUIET_AFTER_MS,
  QUIET_LOOK_MS,
} from "../src/apps/whiteboard/lib/look";
import { mergeScenes } from "../src/apps/whiteboard/lib/merge";
import { addNotes, afterNote, linesForNotes, makeNote } from "../src/apps/whiteboard/lib/notes";
import type { Board } from "../src/apps/whiteboard/lib/repository";
import { COPY_GAP, SharedDraft } from "../src/apps/whiteboard/lib/shared-draft";
import {
  carryStickers,
  isSticker,
  STICKER_DATA,
  stickersOn,
  withStickers,
} from "../src/apps/whiteboard/lib/stickers";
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
    // Asked again of the same drawing, as each pin on it does.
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
  it("keep the one that began the talk first, whatever the clocks say", () => {
    const base = begin(plan, "Question", ANA);
    const { id } = first(base);
    const early = reply(base, id, BEN, "Answer", new Date("2001-01-01"));
    const both = mergeScenes(base, resolveThread(base, id, true), early);
    expect(said(both)).toEqual([["Question", "Answer"]]);
    // Two whole boards with nothing in common to start from.
    expect(said(mergeScenes(plan, base, early))).toEqual([["Question", "Answer"]]);
  });
  it("say so when no more fit, and change nothing", () => {
    let scene = begin(plan, "0");
    const { id } = first(scene);
    for (let i = 1; i < 200; i++) scene = reply(scene, id, ANA, `${i}`);
    expect(() => reply(scene, id, ANA, "200")).toThrow("This conversation is full");
    const thread = first(begin(plan, "One"));
    const full = {
      ...plan,
      [COMMENTS_KEY]: Array.from({ length: 1000 }, (_, i) => ({ ...thread, id: `t${i}` })),
    } as Scene;
    expect(threadsOf(full)).toHaveLength(1000);
    expect(() => begin(full, "Another")).toThrow("can't hold any more comments");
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
  it("deleting the opening comment keeps replies and undo leaves later corrections alone", () => {
    const question = begin(plan, "Where?");
    const { id } = first(question);
    const before = reply(question, id, BEN, "Over there");
    const [opening, other] = first(before).messages;
    const removed = removeMessage(before, id, opening?.id as string);
    expect(said(removed)).toEqual([["Over there"]]);
    const corrected = editMessage(removed, id, other?.id as string, "Near the door");
    expect(said(bringBack(corrected, first(before)))).toEqual([["Where?", "Near the door"]]);
  });
  it("keeps a reply sent while the opening comment is being removed", () => {
    const question = begin(plan, "Where?");
    const { id, messages } = first(question);
    const answer = reply(question, id, BEN, "Outside");
    const removed = removeMessage(question, id, messages[0]?.id as string);
    for (const [one, two] of [
      [removed, answer],
      [answer, removed],
    ] as const)
      expect(said(mergeScenes(question, one, two))).toEqual([["Outside"]]);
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
  it("start a new row under the first after five, and so on", () => {
    let scene = emptyScene();
    let note = makeNote([0, 0]);
    const places: number[][] = [];
    for (let i = 0; i < 12; i++) {
      scene = addElement(scene, note);
      note = makeNote(afterNote(scene, note));
      places.push([note.x, note.y]);
    }
    expect(places.slice(3, 6)).toEqual([
      [800, 0],
      [0, 200],
      [200, 200],
    ]);
    expect(places[9]).toEqual([0, 400]);
  });
});

describe("stickers", () => {
  const sticker = (id: string, x: number, y: number) => ({
    ...text(x, y, "👍", { id }),
    customData: STICKER_DATA,
  });
  const under = rectangle(0, 0, 200, 200, { id: "under" });
  const over = rectangle(100, 0, 200, 200, { id: "over" });
  const board: Scene = {
    ...emptyScene(),
    elements: [
      under,
      over,
      sticker("both", 120, 50),
      sticker("one", 20, 50),
      sticker("off", 900, 0),
    ],
  };
  it("are on the topmost shape under their middle, and go where it goes", () => {
    expect([...stickersOn(board)]).toEqual([
      ["both", "over"],
      ["one", "under"],
    ]);
    expect(withStickers(board, ["over"])).toEqual(["over", "both"]);
    expect(withStickers(board, ["off"])).toEqual(["off"]);
    expect(withStickers(plan, ["box"])).toEqual(["box"]);
    // Ordinary text over a shape is not stuck to it, nor is anything stuck to a sticker.
    const words = { ...board, elements: [under, text(20, 50, "Words", { id: "words" })] };
    expect(stickersOn(words).size).toBe(0);
    expect(isSticker(under)).toBe(false);
    const pile = { ...board, elements: [sticker("a", 0, 0), sticker("b", 0, 0)] };
    expect(stickersOn(pile).size).toBe(0);
  });
  it("ride along when shapes are laid out, without being laid out themselves", () => {
    const laid: string[][] = [];
    const layOut = (scene: Scene, ids: string[]) => {
      laid.push(ids);
      return moveElements(scene, ["over"], 30, 10, { preview: true });
    };
    const next = carryStickers(board, ["under", "over", "one"], layOut);
    const at = (id: string) => next.elements.find((e) => e.id === id);
    expect(laid).toEqual([["under", "over"]]);
    expect(at("both")).toMatchObject({ x: 150, y: 60 });
    expect(at("one")).toMatchObject({ x: 20, y: 50 });
    expect(carryStickers(board, ["under", "over"], (scene) => scene)).toBe(board);
    expect(carryStickers(board, ["off"], (scene) => scene)).toBe(board);
  });
});

describe("boards on their way out", () => {
  const memory = () => {
    const kept = new Map<string, string>();
    return {
      kept,
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
      removeItem: (key: string) => void kept.delete(key),
    } as unknown as Storage & { kept: Map<string, string> };
  };
  const board = { id: "b1", etag: '"1"', descriptorEtag: '"2"' } as Board;
  it("are remembered for one account until they are gone or wanted again", () => {
    const storage = memory();
    const list = new Deletions(storage, ANA, "https://ana.example/");
    list.add(board, 5);
    list.add(board, 7);
    expect(list.list()).toEqual([{ ...board, at: 7 }]);
    expect(list.due(board)?.at).toBe(7);
    expect(new Deletions(storage, BEN, "https://ana.example/").list()).toEqual([]);
    // Changed since, so it is no longer what was deleted.
    expect(list.due({ ...board, etag: '"9"' })).toBeUndefined();
    expect(list.due({ ...board, descriptorEtag: '"9"' })).toBeUndefined();
    list.remove("other");
    expect(list.list()).toHaveLength(1);
    list.remove("b1");
    expect(storage.kept.size).toBe(0);
  });
  it("are left alone when the note about them can't be read or written", () => {
    const storage = memory();
    const list = new Deletions(storage, ANA, "https://ana.example/");
    list.add(board);
    const [key] = storage.kept.keys();
    for (const bad of ["{", "3", "[null, 4, {}]"]) {
      storage.kept.set(key as string, bad);
      expect(list.list()).toEqual([]);
    }
    storage.setItem = () => {
      throw new Error("Full");
    };
    expect(() => list.add(board)).not.toThrow();
  });
  it("closes only the files left by that move, even if another tab has since made a new request", () => {
    const list = new Deletions(memory(), ANA, "https://ana.example/");
    const b = { ...board, blob: "file", scene: emptyScene() };
    const changed = { ...b, etag: '"3"' };
    list.add(b, 1, "draft");
    expect(list.due(b, b, "other")).toBeUndefined();
    // A copy changed by an older tab has no revision.
    expect(list.due(b, b, null)).toBeUndefined();
    expect(list.due(changed, { ...b, blob: "elsewhere" }, "draft")).toBeUndefined();
    expect(
      list.due(changed, { ...b, scene: addElement(b.scene, rectangle(1, 2, 3, 4)) }, "draft"),
    ).toBeUndefined();
    expect(list.due(changed, b, "draft")?.at).toBe(1);
    list.add({ ...b, id: "b2" }, 2, null);
    list.closing("b1", 1);
    expect(list.due(b)).toBeUndefined();
    expect(list.due({ ...b, id: "b2" })?.at).toBe(2);
    list.add(b, 3, null);
    list.closing("b1", 1);
    list.remove("b1", 1);
    expect(list.due(b)?.at).toBe(3);
    list.remove("b1", 3);
    expect(list.matches("b1", null)).toBeUndefined();
  });
  it("retains the first file list through a save and ignores late lists after Undo or closing", () => {
    const list = new Deletions(memory(), ANA, "https://ana.example/");
    list.add(board, 1);
    list.remove(board.id, 1);
    list.rememberParts(board.id, 1, ["old"]);
    expect(list.list()).toEqual([]);
    list.add(board, 2, "draft");
    list.rememberParts(board.id, 2, ["first"]);
    list.add({ ...board, etag: '"new"' }, 2, "saved");
    list.rememberParts(board.id, 2, ["later"]);
    expect(list.list()[0]?.parts).toEqual(["first"]);
    list.closing(board.id, 2);
    list.rememberParts(board.id, 2, ["later"]);
    expect(list.list()[0]?.parts).toEqual(["first"]);
    list.add(board, 3);
    expect(list.list()[0]?.parts).toBeUndefined();
  });
  it("uses only intact file lists from a pending deletion", () => {
    const storage = memory();
    const list = new Deletions(storage, ANA, "https://ana.example/");
    list.add(board, 1);
    const [key] = storage.kept.keys();
    for (const parts of ["file", [null], {}]) {
      storage.kept.set(key as string, JSON.stringify([{ ...board, at: 1, parts }]));
      expect(list.due(board)).toBeUndefined();
    }
  });
  it("retires a move before the final deletion even when the browser has run out of space", () => {
    const storage = memory();
    const list = new Deletions(storage, ANA, "https://ana.example/");
    list.add(board, 1, "draft");
    const write = storage.setItem;
    storage.setItem = () => {
      throw new Error("Full");
    };
    expect(list.closing(board.id, 1)).toBe(true);
    expect(list.due(board)).toBeUndefined();
    storage.setItem = write;
    list.add(board, 2, "draft");
    list.add({ ...board, id: "other" }, 3, null);
    storage.setItem = () => {
      throw new Error("Blocked");
    };
    expect(list.closing(board.id, 2)).toBe(false);
    expect(list.matches("other")?.at).toBe(3);
  });
  it("waits for a person's decision if neither version could be checked on reload", () => {
    const list = new Deletions(memory(), ANA, "https://ana.example/");
    const unverified = { ...board, etag: null, descriptorEtag: null };
    list.add(unverified, 1);
    expect(list.due(unverified)).toBeUndefined();
    list.add({ ...board, etag: null }, 2);
    expect(list.due({ ...board, etag: null })).toBeUndefined();
  });
});

describe("a drawing on someone else's board that could not be sent", () => {
  afterEach(() => vi.useRealTimers());
  const board = { id: "b1", scene: plan } as Board;
  const store = (written: boolean | "fenced" = true) => {
    const drafts = { read: vi.fn(() => [board]), write: vi.fn(() => written), remove: vi.fn() };
    return { drafts, draft: new SharedDraft(drafts as unknown as BoardDrafts, "b1") };
  };
  it("is kept in this browser until the pod has it", () => {
    const { drafts, draft } = store();
    expect(draft.read()).toBe(board);
    expect(draft.unsent).toBeNull();
    draft.keep(board, true);
    expect(drafts.write).toHaveBeenCalledWith(board);
    expect([draft.unsent, draft.atRisk]).toEqual([board, false]);
    draft.keep(board, false);
    expect(drafts.remove).toHaveBeenCalledWith("b1");
    expect([draft.unsent, draft.atRisk]).toEqual([null, false]);
    draft.write();
    expect(drafts.write).toHaveBeenCalledOnce();
    draft.keep(board, true);
    draft.drop();
    // The closing editor's last try to save doesn't bring the copy back.
    draft.keep(board, true);
    expect(draft.unsent).toBeNull();
    expect(drafts.remove).toHaveBeenCalledTimes(2);
    // It can be drawn on once more.
    expect(draft.resume()).toBe(board);
    draft.keep(board, true);
    expect(draft.unsent).toBe(board);
  });
  it("is known to be at risk when it can't be kept, or not yet", () => {
    vi.useFakeTimers();
    const full = store(false).draft;
    full.keep(board, true);
    expect(full.atRisk).toBe(true);
    const none = new SharedDraft(null, "b1");
    none.keep(board, true);
    expect([none.read(), none.atRisk]).toEqual([undefined, true]);
    none.keep(board, false);
    expect(none.atRisk).toBe(false);
    const { drafts, draft } = store();
    const large = { ...board, scene: addElement(plan, text(0, 0, "x".repeat(300_000))) };
    draft.keep(large, true);
    draft.keep(large, true);
    expect([draft.atRisk, drafts.write.mock.calls.length]).toEqual([true, 0]);
    vi.advanceTimersByTime(COPY_GAP);
    expect([draft.atRisk, drafts.write.mock.calls.length]).toEqual([false, 1]);
  });
});

describe("looking for what others drew", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const page = () => {
    vi.useFakeTimers();
    const target = Object.assign(new EventTarget(), { visibilityState: "visible" });
    vi.stubGlobal("document", target);
    return {
      does: (event: string) => target.dispatchEvent(new Event(event)),
      turns: (visibilityState: string) => {
        target.visibilityState = visibilityState;
        target.dispatchEvent(new Event("visibilitychange"));
      },
    };
  };
  const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  it("goes on while the page is on screen, until it is stopped", async () => {
    const { turns } = page();
    const check = vi.fn();
    const stop = lookOften(check);
    await pass(LOOK_MS * 2);
    expect(check).toHaveBeenCalledTimes(2);
    turns("hidden");
    await pass(LOOK_MS * 20);
    expect(check).toHaveBeenCalledTimes(2);
    // Shown again, it looks at once and goes on from there.
    turns("visible");
    await pass(0);
    expect(check).toHaveBeenCalledTimes(3);
    await pass(LOOK_MS);
    expect(check).toHaveBeenCalledTimes(4);
    stop();
    turns("visible");
    await pass(LOOK_MS * 2);
    expect(check).toHaveBeenCalledTimes(4);
  });
  it("looks sooner for a minute after something new, and seldom once nothing happens", async () => {
    const { does } = page();
    const check = vi.fn(async () => false);
    const stop = lookOften(check);
    const looksIn = async (ms: number) => {
      const before = check.mock.calls.length;
      await pass(ms);
      return check.mock.calls.length - before;
    };
    check.mockResolvedValueOnce(true);
    await pass(LOOK_MS);
    expect(await looksIn(10_000)).toBe(10_000 / BUSY_LOOK_MS);
    await pass(BUSY_FOR_MS);
    expect(await looksIn(LOOK_MS * 10)).toBe(10);
    // Using the board counts as something happening, but doesn't make it look sooner.
    does("pointerdown");
    expect(await looksIn(LOOK_MS * 10)).toBe(10);
    await pass(QUIET_AFTER_MS);
    expect(await looksIn(QUIET_LOOK_MS * 6)).toBe(6);
    does("keydown");
    await pass(LOOK_MS);
    expect(await looksIn(LOOK_MS * 10)).toBe(10);
    stop();
  });
  it("waits for an answer before it asks again, and goes on after a failure", async () => {
    const { turns } = page();
    let answer = (_: boolean) => {};
    const check = vi.fn(() => new Promise<boolean>((resolve) => (answer = resolve)));
    const stop = lookOften(check);
    await pass(LOOK_MS * 10);
    turns("hidden");
    turns("visible");
    await pass(LOOK_MS * 10);
    expect(check).toHaveBeenCalledTimes(1);
    answer(false);
    check.mockRejectedValueOnce(new Error("offline"));
    await pass(LOOK_MS);
    expect(check).toHaveBeenCalledTimes(2);
    await pass(LOOK_MS);
    expect(check).toHaveBeenCalledTimes(3);
    // Stopped while asking: the answer starts nothing.
    stop();
    answer(true);
    await pass(LOOK_MS * 10);
    expect(check).toHaveBeenCalledTimes(3);
  });
});
