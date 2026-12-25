// AUTHORED-BY Claude Opus 5.6
import {
  addElement,
  emptyScene,
  line,
  parseScene,
  polygon,
  rectangle,
  type Scene,
  serializeScene,
  text,
  updateElements,
} from "@jeswr/excalidraw-scene";
import { describe, expect, it } from "vitest";
import {
  placeAt,
  startThread,
  threadsOf,
  withoutComments,
} from "../src/apps/whiteboard/lib/comments";
import { mergeScenes } from "../src/apps/whiteboard/lib/merge";
import { makeNote } from "../src/apps/whiteboard/lib/notes";
import { STICKER_DATA, stickersOn } from "../src/apps/whiteboard/lib/stickers";
import {
  arrangeByVotes,
  type BoardRound,
  choicesOf,
  closeRound,
  giveVote,
  MOST_EACH,
  ROUNDS_KEY,
  removeRound,
  resultOf,
  roundsOf,
  startRound,
  takeVote,
  votesBy,
  withRounds,
} from "../src/apps/whiteboard/lib/votes";
import { comment, commit, history, undo } from "../src/apps/whiteboard/state/history";
import { kindOf, stylesFor } from "../src/apps/whiteboard/state/style";

const ANA = "https://ana.example/profile#me";
const BEN = "https://ben.example/profile#me";
const notes = ["a", "b", "c"].map((id, i) => makeNote([i * 300, 0], { id }));
const board: Scene = {
  ...emptyScene(),
  elements: [...notes, rectangle(0, 500, 50, 50, { id: "box" })],
};
const first = (scene: Scene) => roundsOf(scene)[0] as BoardRound;
const started = startRound(board, { topic: "  Which first? ", each: 2 }, ANA);
const { id } = first(started);
const give = (scene: Scene, by: string, ...shapes: string[]) =>
  shapes.reduce((now, shape) => giveVote(now, id, shape, by), scene);
const counts = (scene: Scene) =>
  resultOf(scene, first(scene)).map(({ shape, votes }) => `${shape}${votes}`);

describe("votes on a board", () => {
  it("are kept in the board's file, which has no field for them without any", () => {
    const read = parseScene(serializeScene(give(started, BEN, "b")));
    expect(first(read)).toMatchObject({ topic: "Which first?", by: ANA, each: 2, closed: false });
    expect(first(read).votes).toMatchObject([{ by: BEN, shape: "b" }]);
    expect(ROUNDS_KEY in removeRound(read, id)).toBe(false);
    expect(roundsOf(board)).toEqual([]);
  });
  it("are as many as each person was given, and can be taken back while the vote is open", () => {
    const voted = give(started, BEN, "b", "b", "c");
    expect(counts(voted)).toEqual(["b2", "a0", "c0"]);
    expect(votesBy(first(voted), BEN)).toHaveLength(2);
    const moved = give(takeVote(voted, id, "b", BEN), BEN, "c");
    expect(counts(moved)).toEqual(["b1", "c1", "a0"]);
    expect(counts(takeVote(moved, id, "a", BEN))).toEqual(["b1", "c1", "a0"]);
    const over = closeRound(moved, id);
    expect(counts(takeVote(over, id, "b", BEN))).toEqual(["b1", "c1", "a0"]);
    expect(counts(give(over, ANA, "a"))).toEqual(["b1", "c1", "a0"]);
  });
  it("are for every sticky note, or for the shapes that were chosen", () => {
    expect(choicesOf(board)).toEqual(["a", "b", "c"]);
    const some = startRound(board, { topic: "", each: 0, on: ["box", "a"] }, ANA);
    expect(first(some).each).toBe(1);
    expect(choicesOf(some, first(some).on)).toEqual(["a", "box"]);
    // A shape that has gone takes its votes with it.
    const voted = give(started, BEN, "b");
    const gone = { ...voted, elements: voted.elements.filter((e) => e.id !== "b") };
    expect(counts(gone)).toEqual(["a0", "c0"]);
  });
  it("go on one at a time, with room made for new ones", () => {
    expect(() => startRound(started, { topic: "", each: 1 }, BEN)).toThrow("already going on");
    let scene = closeRound(started, id);
    for (let i = 0; i < 50; i++) {
      scene = startRound(scene, { topic: `${i}`, each: 99 }, ANA);
      scene = closeRound(scene, roundsOf(scene).at(-1)?.id as string);
    }
    expect(roundsOf(scene)).toHaveLength(50);
    expect(roundsOf(scene).map((round) => round.id)).not.toContain(id);
    expect(roundsOf(scene).at(-1)?.each).toBe(MOST_EACH);
  });
  it("read only what is a vote from a file that others write", () => {
    const good = { ...first(started), votes: [{ id: "v1", by: BEN, shape: "a" }] };
    const read = (value: unknown) => roundsOf({ ...board, [ROUNDS_KEY]: value } as Scene);
    expect(read("no")).toEqual([]);
    expect(read([good, good])).toHaveLength(1);
    for (const bad of [
      null,
      { ...good, votes: 3 },
      { ...good, id: "" },
      { ...good, topic: 1 },
      { ...good, by: "javascript:alert(1)" },
      { ...good, at: 5 },
      { ...good, at: "yesterday" },
      { ...good, each: 0 },
      { ...good, each: 1.5 },
      { ...good, each: 1000 },
    ])
      expect(read([bad])).toEqual([]);
    const vote = { id: "v", by: BEN, shape: "a" };
    const votes = [7, { ...vote, id: 1 }, { ...vote, by: "ben" }, { ...vote, shape: null }];
    // Stuffed with votes for one person, and with the same vote twice.
    const many = [vote, vote, ...["x", "y", "z"].map((other) => ({ ...vote, id: other }))];
    const [round] = read([{ ...good, on: ["a", 4], votes: [...votes, ...many] }]);
    expect(round?.on).toEqual(["a"]);
    expect(round?.votes.map((v) => v.id)).toEqual(["v", "x"]);
  });
  it("from two people at once all count, and nobody gets more by voting in two places", () => {
    const mine = give(started, ANA, "a", "b");
    const theirs = closeRound(give(started, BEN, "b"), id);
    const both = mergeScenes(started, mine, theirs);
    expect(counts(both)).toEqual(["b2", "a1", "c0"]);
    expect(first(both).closed).toBe(true);
    expect(first(mergeScenes(started, theirs, mine)).closed).toBe(true);
    const twice = mergeScenes(started, mine, give(started, ANA, "c", "c"));
    expect(votesBy(first(twice), ANA)).toHaveLength(2);
    expect(counts(mergeScenes(mine, takeVote(mine, id, "a", ANA), give(mine, BEN, "c")))).toEqual([
      "b1",
      "c1",
      "a0",
    ]);
    // The same vote with another answer is still one vote.
    const [vote] = first(mine).votes;
    const changed = withRounds(mine, [
      { ...first(mine), votes: [{ ...vote, shape: "c" } as never] },
    ]);
    expect(first(mergeScenes(started, changed, mine)).votes).toHaveLength(2);
    // Without a common start both people's votes are still there.
    expect(counts(mergeScenes(board, mine, give(started, BEN, "c")))).toEqual(["a1", "b1", "c1"]);
  });
  it("stay through Undo, beside the comments, and are left out of copies", () => {
    const state = history(started);
    const drawn = commit(state, addElement(state.present, rectangle(9, 9, 9, 9)));
    const talked = startThread(drawn.present, placeAt(drawn.present, [0, 0]), BEN, "Hm");
    const back = undo(comment(drawn, give(talked, BEN, "a"))).present;
    expect(counts(back)).toEqual(["a1", "b0", "c0"]);
    expect(threadsOf(back)).toHaveLength(1);
    expect(back.elements.filter((e) => !e.isDeleted)).toHaveLength(4);
    expect(serializeScene(withoutComments(back))).not.toContain("ben.example");
  });
  it("put what won first, with the stickers on it, and leave locked shapes alone", () => {
    const sticker = { ...text(310, 10, "👍", { id: "thumb" }), customData: STICKER_DATA };
    const voted = give(addElement(started, sticker), BEN, "b", "c");
    const next = arrangeByVotes(voted, first(voted));
    const at = (which: string) => {
      const e = next.elements.find((other) => other.id === which);
      return [e?.x, e?.y];
    };
    expect(["b", "c", "a", "box"].map(at)).toEqual([
      [0, 0],
      [200, 0],
      [0, 200],
      [0, 500],
    ]);
    expect(at("thumb")).toEqual([10, 10]);
    const locked = updateElements(voted, ["b", "c"], { locked: true });
    expect(arrangeByVotes(locked, first(locked))).toBe(locked);
  });
  it("can be put back after being deleted", () => {
    expect(roundsOf(withRounds(removeRound(started, id), roundsOf(started)))).toEqual(
      roundsOf(started),
    );
  });
});

describe("shapes made of a closed line", () => {
  const star = polygon("star", 0, 0, 100, 100, { id: "star" });
  it("have a fill and an outline to choose, and no path", () => {
    expect(kindOf(star)).toBe("star");
    const styles = stylesFor("star");
    expect(styles).toEqual(expect.arrayContaining(["backgroundColor", "fillStyle", "strokeWidth"]));
    expect(styles).not.toContain("path");
  });
  it("carry what is stuck to them, as a loose line does not", () => {
    const loose = line(200, 0, [
      [0, 0],
      [100, 100],
    ]);
    const stuck = [40, 230].map((x) => ({ ...text(x, 40, "👍"), customData: STICKER_DATA }));
    const scene = { ...emptyScene(), elements: [star, loose, ...stuck] };
    expect([...stickersOn(scene).values()]).toEqual(["star"]);
  });
});
