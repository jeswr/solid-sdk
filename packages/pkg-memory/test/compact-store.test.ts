// AUTHORED-BY Claude Opus 5.5
import { DataFactory as df, Store } from "n3";
import { expect, it, vi } from "vitest";
import { compactStore } from "../src/rdf.js";

const ex = (name: string) => df.namedNode(`https://example.org/${name}`);
const quads = [
  df.quad(ex("s"), ex("p"), ex("o"), ex("g")),
  df.quad(ex("s"), ex("p"), df.literal("Fictional", "en"), ex("g")),
  df.quad(ex("s"), ex("q"), df.literal("42", ex("datatype")), ex("h")),
  df.quad(ex("t"), ex("p"), ex("o")),
  df.quad(df.blankNode("b"), ex("p"), ex("s"), ex("g")),
  // A duplicate must not be counted twice.
  df.quad(ex("s"), ex("p"), ex("o"), ex("g")),
];

/**
 * The compact store overrides N3's private `_addToIndex` (verified against the resolved
 * n3 2.1.1). If an n3 update renames or reshapes that hook, this test fails instead of
 * the index silently diverging from N3's own behaviour.
 */
it("the private index override is used and agrees with a plain N3 Store", () => {
  const hook = "_addToIndex";
  const prototype = Object.getPrototypeOf(compactStore([])) as Record<
    string,
    (...args: unknown[]) => boolean
  >;
  const spy = vi.spyOn(prototype, hook);
  const compact = compactStore(quads);
  // N3 calls the hook three times (subject, predicate, object index) per new quad.
  expect(spy).toHaveBeenCalled();
  spy.mockRestore();
  const plain = new Store(quads);
  expect(compact.size).toBe(plain.size);
  expect(compact.size).toBe(5);
  const patterns = [
    [null, null, null, null],
    [ex("s"), null, null, null],
    [null, ex("p"), null, null],
    [null, null, ex("o"), null],
    [null, null, null, ex("g")],
    [null, null, null, df.defaultGraph()],
    [ex("s"), ex("p"), null, ex("g")],
    [df.blankNode("b"), null, null, null],
  ] as const;
  const key = (q: { subject: unknown; predicate: unknown; object: unknown; graph: unknown }) =>
    JSON.stringify([q.subject, q.predicate, q.object, q.graph]);
  for (const [s, p, o, g] of patterns)
    expect([...compact.match(s, p, o, g)].map(key).sort()).toEqual(
      [...plain.match(s, p, o, g)].map(key).sort(),
    );
  for (const q of quads) expect(compact.has(q)).toBe(true);
  expect(compact.has(df.quad(ex("s"), ex("p"), ex("o")))).toBe(
    plain.has(df.quad(ex("s"), ex("p"), ex("o"))),
  );
  const first = quads[0] as (typeof quads)[number];
  expect(compact.removeQuad(first)).toBe(plain.removeQuad(first));
  expect(compact.size).toBe(plain.size);
  expect(compact.has(first)).toBe(false);
  // Re-adding after removal is reported as a new quad, as in N3.
  expect(compact.addQuad(first)).toBe(plain.addQuad(first));
  expect(compact.size).toBe(plain.size);
});

it("overrides the hook on the compact store's own prototype", () => {
  const compact = compactStore([]);
  const own = Object.getPrototypeOf(compact) as object;
  const hook = "_addToIndex";
  expect(Object.hasOwn(own, hook)).toBe(true);
  expect(typeof (Store.prototype as unknown as Record<string, unknown>)[hook]).toBe("function");
});
