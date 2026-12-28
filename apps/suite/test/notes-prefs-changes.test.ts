// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import {
  type NoteColour,
  type NotesPreferences,
  notesPreferencesSchema,
} from "../src/apps/notes/lib/model/prefs";
import {
  adoptChanges,
  type LookChanges,
  movedCards,
  type NoteLook,
  parseChanges,
  reconcile,
  recordChanges,
  sameLooks,
  settleChanges,
  writeChanges,
} from "../src/apps/notes/lib/prefs/changes";

const ROOT = "https://pod.example/";
const u = (name: string) => `${ROOT}notes/${name}.ttl`;
const NONE: LookChanges = new Map();
const prefs = (value: Partial<NotesPreferences> = {}) => notesPreferencesSchema.parse(value);
const look = (value: Partial<NoteLook> = {}): NoteLook => ({
  pinned: false,
  colour: "default",
  modified: 10,
  ...value,
});

/** A device and what it has not sent, and a pod they all write to. */
function devices() {
  let pod = new Map<string, NoteLook>();
  let clock = 100;
  return {
    pod: () => pod,
    device(start: Partial<NotesPreferences> = {}) {
      let local = prefs(start);
      let changes = adoptChanges(local, ROOT);
      return {
        prefs: () => local,
        change(edit: Partial<NotesPreferences>) {
          const next = { ...local, ...edit };
          changes = recordChanges(changes, local, next, ROOT, ++clock);
          local = next;
        },
        sync() {
          const result = reconcile(local, changes, pod, ROOT, ++clock);
          pod = new Map([...pod, ...result.updates]);
          local = result.prefs;
          changes = settleChanges(changes, changes);
          expect(changes.size).toBe(0);
          // What was brought together needs nothing more.
          expect(reconcile(local, changes, pod, ROOT, clock).updates.size).toBe(0);
          return result.updates.size;
        },
      };
    },
  };
}

describe("which cards moved", () => {
  it.each([
    ["abcde", "abcde", ""],
    ["abcde", "acdeb", "b"],
    ["abcde", "eabcd", "e"],
    ["abcde", "bacde", "b"],
    ["abc", "xabc", "x"],
    ["abc", "ac", "b"],
    ["", "abc", "abc"],
    ["abc", "", "abc"],
    ["abcdef", "fbcdea", "fa"],
  ])("%s to %s: %s", (before, after, moved) => {
    expect(movedCards([...before], [...after]).join("")).toBe(moved);
  });
});

describe("recording what a person changes", () => {
  it("keeps what each thing was before, and nothing for a change of view", () => {
    const before = prefs({ pinned: [u("a")], colours: { [u("a")]: "red" } });
    const listed = prefs({ ...before, view: "list" });
    expect(recordChanges(NONE, before, listed, ROOT, 5)).toBe(NONE);
    const after = prefs({ colours: { [u("a")]: "teal", [u("b")]: "default" }, order: [u("b")] });
    const changes = recordChanges(NONE, before, after, ROOT, 5);
    expect([...changes]).toEqual([
      [u("a"), { pinned: [5, true], colour: [6, "red"] }],
      [u("b"), { placed: 5 }],
    ]);
    // Changing it back keeps the first value it had, and is never dated before the last change.
    const back = recordChanges(changes, after, before, ROOT, 3, (url) => (url === u("b") ? 40 : 0));
    expect([...back]).toEqual([
      [u("a"), { pinned: [7, true], colour: [8, "red"] }],
      [u("b"), { placed: 41 }],
    ]);
    expect(parseChanges(writeChanges(back))).toEqual(back);
    expect(() => parseChanges('[["a",{"pinned":true}]]')).toThrow();
  });

  it("leaves notes in other people's pods alone", () => {
    const foreign = "https://bob.example/notes/a.ttl";
    const kept = prefs({ pinned: [foreign], colours: { [foreign]: "red" }, order: [foreign] });
    expect(adoptChanges(kept, ROOT).size).toBe(0);
    const { prefs: next, updates } = reconcile(kept, NONE, new Map(), ROOT, 9);
    expect(next).toEqual(kept);
    expect(updates.size).toBe(0);
  });

  it("settles what was sent and keeps what changed since", () => {
    const sent = parseChanges(
      JSON.stringify([
        [u("a"), { pinned: [1, false], colour: [1, "red"], placed: 1 }],
        [u("b"), { pinned: [1, false] }],
      ]),
    );
    const now = parseChanges(
      JSON.stringify([
        [u("a"), { pinned: [2, false], colour: [2, "red"], placed: 2 }],
        [u("b"), { pinned: [1, false] }],
        [u("c"), { colour: [1, "red"] }],
      ]),
    );
    expect([...settleChanges(now, sent).keys()]).toEqual([u("a"), u("c")]);
    expect(settleChanges(now, sent).get(u("a"))).toEqual(now.get(u("a")));
    expect(settleChanges(now, now).size).toBe(0);
  });
});

describe("bringing devices together", () => {
  it("moves what two devices kept to the pod once, losing nothing", () => {
    const s = devices();
    const laptop = s.device({
      pinned: [u("a")],
      colours: { [u("a")]: "red", [u("b")]: "blue" },
      order: [u("a"), u("b"), u("c")],
      view: "list",
    });
    const phone = s.device({
      pinned: [u("d")],
      colours: { [u("b")]: "green", [u("d")]: "pink" },
      order: [u("c"), u("d"), u("a")],
    });
    expect(laptop.sync()).toBe(3);
    // Where both say something about the same note, the pod's stands; the rest is added.
    expect(phone.sync()).toBe(1);
    expect(laptop.sync()).toBe(0);
    for (const { prefs } of [laptop, phone]) {
      expect(new Set(prefs().pinned)).toEqual(new Set([u("a"), u("d")]));
      expect(prefs().colours).toEqual({ [u("a")]: "red", [u("b")]: "blue", [u("d")]: "pink" });
      expect(prefs().order).toEqual([u("a"), u("b"), u("c"), u("d")]);
    }
    expect(laptop.prefs().view).toBe("list");
    expect(phone.prefs().view).toBe("grid");
  });

  it("keeps changes to different notes, and to different things about one note", () => {
    const s = devices();
    const start = { pinned: [u("a")], order: ["a", "b", "c", "d", "e"].map(u) };
    const laptop = s.device(start);
    laptop.sync();
    const phone = s.device();
    phone.sync();
    expect(phone.prefs()).toMatchObject(start);
    laptop.change({ pinned: [], order: ["b", "a", "c", "d", "e"].map(u) });
    phone.change({ colours: { [u("a")]: "teal" }, order: ["a", "b", "c", "e", "d"].map(u) });
    laptop.change({ pinned: [u("e")] });
    phone.sync();
    laptop.sync();
    phone.sync();
    for (const { prefs } of [laptop, phone])
      expect(prefs()).toMatchObject({
        pinned: [u("e")],
        colours: { [u("a")]: "teal" },
        order: ["b", "a", "c", "e", "d"].map(u),
      });
  });

  it("takes the later change of the same thing, whichever device speaks first", () => {
    for (const lateFirst of [true, false]) {
      const s = devices();
      const early = s.device({ order: ["a", "b", "c"].map(u) });
      early.sync();
      const late = s.device();
      late.sync();
      early.change({ colours: { [u("a")]: "red" }, order: ["b", "c", "a"].map(u) });
      early.change({ pinned: [u("b")] });
      early.change({ pinned: [] });
      late.change({ colours: { [u("a")]: "blue" }, order: ["b", "a", "c"].map(u) });
      for (const device of lateFirst ? [late, early, late] : [early, late, early]) device.sync();
      for (const { prefs } of [early, late]) {
        expect(prefs().colours).toEqual({ [u("a")]: "blue" });
        expect(prefs().pinned).toEqual([]);
        expect(prefs().order.slice(0, 1)).toEqual([u("b")]);
      }
      expect(early.prefs().order).toEqual(late.prefs().order);
    }
  });

  it("clears a colour, a pin and the whole order everywhere", () => {
    const s = devices();
    const laptop = s.device({
      pinned: [u("a")],
      colours: { [u("a")]: "red" },
      order: [u("a"), u("b")],
    });
    laptop.sync();
    const phone = s.device();
    phone.sync();
    phone.change({ pinned: [], colours: {}, order: [] });
    phone.sync();
    laptop.sync();
    expect(laptop.prefs()).toEqual(prefs());
  });

  it("dates what it adopts, and never goes back before what the pod says", () => {
    const local = prefs({ pinned: [u("a"), u("b")] });
    const pod = new Map([[u("b"), look({ colour: "red" })]]);
    const { updates } = reconcile(local, adoptChanges(local, ROOT), pod, ROOT, 77);
    expect(updates.get(u("a"))?.modified).toBe(77);
    const early = parseChanges(JSON.stringify([[u("b"), { pinned: [3, false] }]]));
    expect(reconcile(local, early, pod, ROOT, 77).updates.get(u("b"))).toEqual(
      look({ colour: "red", pinned: true }),
    );
    // Pinned here and unpinned there later: a different thing was changed since.
    const later = parseChanges(JSON.stringify([[u("b"), { pinned: [3, true], placed: 3 }]]));
    const settled = reconcile(
      prefs({ pinned: [u("b")], order: [u("b")] }),
      later,
      new Map([[u("b"), look({ position: "V" })]]),
      ROOT,
      77,
    );
    expect(settled.updates.size).toBe(0);
    expect(settled.prefs.pinned).toEqual([]);
  });

  it("puts cards with the same key in one order everywhere", () => {
    const pod = new Map([
      [u("c"), look({ position: "V" })],
      [u("b"), look({ position: "k" })],
      [u("d"), look({ position: "V" })],
      [u("a"), look({ position: "V" })],
    ]);
    expect(reconcile(prefs(), NONE, pod, ROOT, 1).prefs.order).toEqual(["a", "c", "d", "b"].map(u));
  });

  it("compares looks without regard to how they are kept", () => {
    const a = prefs({ pinned: ["1", "2"], colours: { "1": "default" } });
    expect(sameLooks(a, prefs({ pinned: ["2", "1"], view: "list" }))).toBe(true);
    expect(sameLooks(a, prefs({ pinned: ["1", "2"], order: ["1"] }))).toBe(false);
  });

  it("handles thousands of notes quickly, with short keys", () => {
    const names = Array.from({ length: 3000 }, (_, index) => u(`note-${index}`));
    const s = devices();
    const laptop = s.device({
      order: names,
      pinned: names.filter((_, index) => index % 50 === 0),
      colours: Object.fromEntries(names.map((url) => [url, "blue" as NoteColour])),
    });
    const start = performance.now();
    expect(laptop.sync()).toBe(3000);
    laptop.change({ order: [names[2999] as string, ...names.slice(0, 2999)] });
    expect(laptop.sync()).toBe(1);
    expect(performance.now() - start).toBeLessThan(2000);
    expect(laptop.prefs().order[0]).toBe(names[2999]);
    expect(
      Math.max(...[...s.pod().values()].map((note) => note.position?.length ?? 0)),
    ).toBeLessThan(5);
  });
});
