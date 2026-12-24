// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { applyUntrusted } from "./apply.js";
import { coversUpdates, sameBytes } from "./update-coverage.js";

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
