// AUTHORED-BY Claude Opus 5.6
import { afterEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { applyUntrusted } from "./apply.js";
import { coversUpdates, sameBytes } from "./update-coverage.js";

vi.mock("yjs", async (original) => {
  const actual = await original<typeof import("yjs")>();
  return {
    ...actual,
    applyUpdate: vi.fn(actual.applyUpdate),
    mergeUpdates: vi.fn(actual.mergeUpdates),
  };
});
afterEach(() => vi.clearAllMocks());

/** What `coversUpdates` did before: write the document out twice and compare. */
function written(confirmed: Uint8Array, updates: readonly Uint8Array[]) {
  const probe = new Y.Doc();
  Y.applyUpdate(probe, confirmed);
  const durable = Y.snapshot(probe);
  const baseline = Y.encodeStateAsUpdate(probe);
  for (const update of updates) Y.applyUpdate(probe, update);
  return (
    Y.equalSnapshots(durable, Y.snapshot(probe)) &&
    sameBytes(Y.encodeStateAsUpdate(probe), baseline)
  );
}

/** Repeatable numbers, so a failure can be run again. */
function numbers(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return Math.floor((state / 2147483648) * below);
  };
}

/** Updates of two people who insert, delete and set, and sometimes read each other. */
function history(seed: number) {
  const pick = numbers(seed);
  const docs = [new Y.Doc(), new Y.Doc()] as const;
  const updates: Uint8Array[] = [];
  docs.forEach((doc, index) => {
    doc.clientID = index + 1;
    doc.on("update", (update: Uint8Array, origin: unknown) => {
      if (origin !== "read") updates.push(update);
    });
  });
  for (let step = 0; step < 24; step++) {
    const doc = docs[pick(2) as 0 | 1];
    const text = doc.getText("t");
    const action = pick(4);
    if (action === 0) text.insert(pick(text.length + 1), `s${step}`);
    else if (action === 1 && text.length > 0) text.delete(pick(text.length), 1);
    else if (action === 2) doc.getMap("m").set(`k${pick(3)}`, step);
    else Y.applyUpdate(docs[0], Y.encodeStateAsUpdate(docs[1]), "read");
  }
  return { updates, pick };
}

describe("coversUpdates", () => {
  it("answers as a comparison of the written documents does, whatever arrives", () => {
    const answers = { true: 0, false: 0 };
    for (let seed = 1; seed <= 400; seed++) {
      const { updates, pick } = history(seed);
      if (!updates.length) continue;
      // Leaving some out gives gaps, so parts of either side can still wait for others.
      const some = () => updates.filter(() => pick(5) > 0);
      const base = Y.mergeUpdates([new Uint8Array([0, 0]), ...some()]);
      const others = pick(3) ? some().slice(0, pick(4)) : [base];
      const answer = coversUpdates(base, others);
      expect(answer, `seed ${seed}`).toBe(written(base, others));
      answers[`${answer}`]++;
    }
    // The comparison means nothing unless both answers came up often.
    expect(answers.true).toBeGreaterThan(60);
    expect(answers.false).toBeGreaterThan(60);
  });

  it("does not take an update that waits for another as covered", () => {
    const doc = new Y.Doc();
    doc.getText("t").insert(0, "a");
    const base = Y.encodeStateAsUpdate(doc);
    doc.getText("t").insert(1, "b");
    const vector = Y.encodeStateVector(doc);
    doc.getText("t").insert(2, "c");
    const later = Y.encodeStateAsUpdate(doc, vector);
    expect(coversUpdates(base, [later])).toBe(false);
    const waiting = Y.mergeUpdates([base, later]);
    expect(coversUpdates(waiting, [later])).toBe(true);
    expect(coversUpdates(waiting, [Y.encodeStateAsUpdate(doc)])).toBe(false);
  });
});

it("compares updates byte for byte", () => {
  expect(sameBytes(new Uint8Array([1, 2]), new Uint8Array([1, 2]))).toBe(true);
  expect(sameBytes(new Uint8Array([1, 2]), new Uint8Array([1, 3]))).toBe(false);
  expect(sameBytes(new Uint8Array([1]), new Uint8Array([1, 2]))).toBe(false);
});

describe("applyUntrusted on an empty document", () => {
  const source = () => {
    const doc = new Y.Doc();
    doc.getText("t").insert(0, "hello");
    return doc;
  };
  const read = (update: Uint8Array) => {
    const doc = new Y.Doc();
    return { doc, result: applyUntrusted(doc, [update], "log") };
  };
  it("takes the only update as it is, with its origin and one event", () => {
    const update = Y.encodeStateAsUpdate(source());
    const doc = new Y.Doc();
    const heard: unknown[] = [];
    doc.on("update", (bytes: Uint8Array, origin: unknown) => heard.push([bytes, origin]));
    expect(applyUntrusted(doc, [update], "log")).toEqual({
      applied: 1,
      complete: true,
      errors: [],
    });
    expect(heard).toEqual([[update, "log"]]);
    expect(doc.getText("t").toString()).toBe("hello");
  });
  it("leaves the document alone when that update can't be read", () => {
    const { result, doc } = read(new Uint8Array([1, 1, 9]));
    expect(result.applied).toBe(0);
    expect(result.errors).toHaveLength(1);
    expect(doc.store.clients.size).toBe(0);
  });
  it("keeps an update that waits for another until that one arrives", () => {
    const from = source();
    const first = Y.encodeStateAsUpdate(from);
    const vector = Y.encodeStateVector(from);
    from.getText("t").insert(5, " there");
    const { doc } = read(Y.encodeStateAsUpdate(from, vector));
    expect(doc.getText("t").length).toBe(0);
    applyUntrusted(doc, [first], "log");
    expect(doc.getText("t").toString()).toBe("hello there");
  });
});

describe("applyUntrusted with updates in any order", () => {
  /** One update after another, as it was. */
  const oneByOne = (updates: Uint8Array[]) => {
    const doc = new Y.Doc();
    for (const update of updates) Y.applyUpdate(doc, update);
    return doc;
  };
  const shuffled = (updates: Uint8Array[], pick: (below: number) => number) =>
    updates
      .map((update) => [pick(1000), update] as const)
      .sort(([a], [b]) => a - b)
      .map(([, update]) => update);
  const same = (a: Y.Doc, b: Y.Doc) => {
    expect(Y.equalSnapshots(Y.snapshot(a), Y.snapshot(b))).toBe(true);
    expect(a.getText("t").toString()).toBe(b.getText("t").toString());
    expect(a.getMap("m").toJSON()).toEqual(b.getMap("m").toJSON());
  };

  it("gives the document that one after another gives, also when some are missing", () => {
    for (let seed = 1; seed <= 300; seed++) {
      const { updates, pick } = history(seed);
      const mixed = shuffled(updates, pick);
      const start = mixed.slice(0, pick(mixed.length));
      const rest = mixed.slice(start.length);
      const late = rest.splice(0, pick(3));
      const doc = oneByOne(start);
      expect(applyUntrusted(doc, rest, "log").complete).toBe(true);
      same(doc, oneByOne([...start, ...rest]));
      // What waited for the missing ones is still there when they come.
      applyUntrusted(doc, late, "log");
      same(doc, oneByOne(updates));
    }
  });

  it("does not go over the ones that wait again for each that arrives", () => {
    const from = new Y.Doc();
    const updates: Uint8Array[] = [];
    from.on("update", (update: Uint8Array) => updates.unshift(update));
    for (let index = 0; index < 50; index++) from.getText("t").insert(index, "x");
    const doc = new Y.Doc();
    vi.mocked(Y.applyUpdate).mockClear();
    applyUntrusted(doc, updates, "log");
    expect(doc.getText("t").length).toBe(50);
    // One trial each, then the live state, all of them at once, and the result.
    expect(vi.mocked(Y.applyUpdate).mock.calls.length).toBe(50 + 3);
  });

  it("fills an empty document with one event, exactly as the merged log would", () => {
    let waited = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const { updates, pick } = history(seed);
      if (updates.length < 4) continue;
      // Some are members that replaced earlier ones, and so overlap with what is still there.
      const folded = Y.mergeUpdates(updates.filter(() => pick(4) > 0).concat(updates.slice(0, 1)));
      const log = shuffled([...updates.filter(() => pick(3) > 0), folded], pick);
      const doc = new Y.Doc();
      const heard: unknown[] = [];
      doc.on("update", (_bytes: Uint8Array, origin: unknown) => heard.push(origin));
      const result = applyUntrusted(doc, log, "log");
      expect(result).toEqual({ applied: log.length, complete: true, errors: [] });
      expect(heard, `seed ${seed}`).toEqual(doc.store.clients.size ? ["log"] : []);
      const merged = new Y.Doc();
      Y.applyUpdate(merged, Y.mergeUpdates(log));
      same(doc, merged);
      if (doc.store.pendingStructs) waited++;
      applyUntrusted(doc, updates, "log");
      same(doc, oneByOne(updates));
      expect(doc.store.pendingStructs, `seed ${seed}`).toBeNull();
    }
    expect(waited).toBeGreaterThan(30);
  });

  it("reads the long member of a log twice and never writes it out", () => {
    const from = new Y.Doc();
    from.getArray("rows").insert(
      0,
      Array.from({ length: 2000 }, (_, i) => `row ${i}`),
    );
    const long = Y.encodeStateAsUpdate(from);
    const updates: Uint8Array[] = [];
    from.on("update", (update: Uint8Array) => updates.push(update));
    for (let i = 0; i < 5; i++) from.getMap("m").set(`k${i}`, i);
    vi.mocked(Y.applyUpdate).mockClear();
    vi.mocked(Y.mergeUpdates).mockClear();
    const doc = new Y.Doc();
    applyUntrusted(doc, [...updates, long], "log");
    same(doc, from);
    expect(doc.getArray("rows").length).toBe(2000);
    const lengths = vi.mocked(Y.applyUpdate).mock.calls.map(([, update]) => update.length);
    // Once to try it and once for the document. It was four times, with two writings between.
    expect(lengths.filter((length) => length >= long.length)).toEqual([long.length, long.length]);
    expect(vi.mocked(Y.mergeUpdates).mock.calls).toEqual([[updates]]);
  });

  it("skips and reports the ones that can't be read, long or short, and keeps the rest", () => {
    const { updates } = history(7);
    const long = new Uint8Array(5000).fill(9);
    const short = new Uint8Array([1, 1, 9]);
    for (const bad of [[long], [short], [short, long]]) {
      const doc = new Y.Doc();
      const result = applyUntrusted(doc, [...bad, ...updates], "log");
      expect(result).toMatchObject({ applied: updates.length, complete: true });
      expect(result.errors).toHaveLength(bad.length);
      same(doc, oneByOne(updates));
    }
  });

  it("takes them one after another when they can't be merged", () => {
    const { updates } = history(7);
    vi.mocked(Y.mergeUpdates).mockImplementationOnce(() => {
      throw new Error("unreadable");
    });
    const doc = new Y.Doc();
    expect(applyUntrusted(doc, updates, "log")).toMatchObject({ complete: true, errors: [] });
    same(doc, oneByOne(updates));
  });
});
