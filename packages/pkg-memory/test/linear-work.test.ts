// AUTHORED-BY Claude Sonnet 5.5
import { serialize } from "@jeswr/rdf-serialize";
import { DataFactory as df, Store } from "n3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { smallestOf } from "../src/belief.js";
import {
  buildNanopublications,
  classifyNanopublications,
  createFactAssertion,
  MAX_CLASSIFIED_NANOPUBLICATIONS,
  MAX_REPLACED_BY,
  MAX_SKIPPED_TARGETS,
  mergeNanopublications,
  type Nanopublication,
  type Nanopublications,
  parseNanopublications,
  parseNanopublicationsTolerant,
  TooManyNanopublicationsError,
} from "../src/index.js";
import { NS, RdfNode } from "../src/rdf.js";

const node = df.namedNode;
const owner = "https://example.org/people/avery#me";
afterEach(() => vi.restoreAllMocks());

/** Hand-made heads: classification reads only the nanopub fields and its provenance graph. */
function heads(assertions: number, perAssertion: number, link: "all" | "none"): Nanopublications {
  const ids = Array.from({ length: assertions }, (_, i) => `https://example.org/a/${i}`);
  const nanopubs: Nanopublication[] = [];
  for (const [a, assertionId] of ids.entries())
    for (let k = 0; k < perAssertion; k++)
      nanopubs.push({
        id: `https://example.org/np/${String(a).padStart(4, "0")}-${String(k).padStart(4, "0")}`,
        assertionId,
        provenanceId: "https://example.org/shared-provenance",
        pubinfoId: `https://example.org/info/${a}-${k}`,
        epistemic: "Documented",
        validity: "Current",
        categories: [],
        attributedTo: [],
        evidence: [],
        supersedes: link === "all" ? ids : [],
        contradicts: [],
        batch: "b",
        identifier: `b/${a}-${k}`,
        generatedAt: "2026-11-01T00:00:00+00:00",
        agent: "https://example.org/agent",
      });
  return { dataset: new Store(), nanopubs };
}
function setAdds<T>(run: () => T): { result: T; adds: number } {
  const spy = vi.spyOn(Set.prototype, "add");
  const result = run();
  const adds = spy.mock.calls.length;
  spy.mockRestore();
  return { result, adds };
}

describe("R1: replacements are stored per assertion, not per envelope pair", () => {
  it("grows linearly with envelopes when many assertions revise each other", () => {
    const small = setAdds(() => classifyNanopublications(heads(20, 4, "all")));
    const large = setAdds(() => classifyNanopublications(heads(20, 16, "all")));
    // Four times the envelopes over the same assertion links: linear is ~4x, pairs are ~16x.
    expect(large.adds / small.adds).toBeLessThan(6);
    // At most one bounded replacedBy set per envelope, plus the shared work.
    expect(large.adds).toBeLessThan(80 * 320);
    // The all-supersede-all shape: every envelope is past, its replacedBy is bounded and sorted.
    for (const np of large.result) {
      expect(np.belief).toBe("past");
      expect(np.replacedBy.length).toBeLessThanOrEqual(MAX_REPLACED_BY);
      expect(np.replacedBy).toEqual([...np.replacedBy].sort());
      expect(np.replacedBy).not.toContain(np.id);
    }
  });

  it("keeps the smallest replacer ids, excluding the envelope itself", () => {
    const value = heads(1, 70, "all");
    const result = classifyNanopublications(value);
    const ids = value.nanopubs.map((np) => np.id).sort();
    expect(result.find((np) => np.id === ids[0])?.replacedBy).toEqual(
      ids.slice(1, 1 + MAX_REPLACED_BY),
    );
    expect(result.find((np) => np.id === ids[69])?.replacedBy).toEqual(
      ids.slice(0, MAX_REPLACED_BY),
    );
  });

  it("lets an envelope-scoped revision take precedence over its assertion-wide links", () => {
    const value = heads(2, 1, "all");
    const [first, second] = value.nanopubs as [Nanopublication, Nanopublication];
    // `second` names `first` directly, so its assertion-wide links are ignored.
    value.dataset.addQuad(
      node(second.id),
      node(`${NS.prov}wasRevisionOf`),
      node(first.id),
      node(second.provenanceId),
    );
    const result = classifyNanopublications(value);
    expect(result.find((np) => np.id === first.id)).toMatchObject({
      belief: "past",
      replacedBy: [second.id],
    });
    // `first` still revises every assertion, `second`'s assertion included.
    expect(result.find((np) => np.id === second.id)).toMatchObject({
      belief: "past",
      replacedBy: [first.id],
    });
  });

  it("does not let an envelope replace itself through its own assertion", () => {
    const [only] = heads(1, 1, "all").nanopubs as [Nanopublication];
    const [result] = classifyNanopublications({ dataset: new Store(), nanopubs: [only] });
    expect(result).toMatchObject({ belief: "definitely", replacedBy: [] });
  });

  it("marks every other envelope of an assertion replaced by one revising envelope", () => {
    const value = heads(2, 3, "none");
    const reviser = value.nanopubs[3] as Nanopublication;
    reviser.supersedes = ["https://example.org/a/0"];
    const result = classifyNanopublications(value);
    expect(result.filter((np) => np.belief === "past").map((np) => np.assertionId)).toEqual([
      "https://example.org/a/0",
      "https://example.org/a/0",
      "https://example.org/a/0",
    ]);
    expect(result.filter((np) => np.belief !== "past")).toHaveLength(3);
  });
});

describe("R3: many envelopes of one assertion never refuse the read", () => {
  it("classifies far more envelopes of one assertion than any former per-assertion limit", () => {
    const result = classifyNanopublications(heads(1, 500, "none"));
    expect(result).toHaveLength(500);
    expect(result.every((np) => np.belief === "definitely" && np.corroboration === 500)).toBe(true);
  });

  it("still refuses a read above the total maximum, before reading any graph", () => {
    const value = heads(1, 1, "none");
    value.nanopubs = Array.from({ length: MAX_CLASSIFIED_NANOPUBLICATIONS + 1 }, (_, i) => ({
      ...(value.nanopubs[0] as Nanopublication),
      id: `https://example.org/np/${i}`,
    }));
    const match = vi.spyOn(Store.prototype, "match");
    expect(() => classifyNanopublications(value)).toThrow("Too many nanopublications");
    expect(match).not.toHaveBeenCalled();
  });
});

describe("R2: parse-time reads", () => {
  /** N identical claims, so every envelope shares one assertion; provenance shared too. */
  async function shared(count: number, revisions: number) {
    const built = await buildNanopublications(
      {
        batch_id: "linear",
        worker: { agent_id: "https://example.org/agent", agent_label: "Fictional" },
        claims: Array.from({ length: count }, (_, i) => ({
          id: `c${i}`,
          assertion: createFactAssertion(owner, {
            template: "condition",
            value: { id: "https://example.org/same", name: "Fictional condition" },
          }),
          epistemic: "SelfReportedExplicit" as const,
        })),
      },
      { owner, generatedAt: "2026-11-01T00:00:00Z" },
    );
    const target = (built.nanopubs[0] as Nanopublication).provenanceId;
    const subject = (built.nanopubs[0] as Nanopublication).assertionId;
    for (const np of built.nanopubs) {
      for (const q of built.dataset.getQuads(null, null, null, node(np.provenanceId))) {
        built.dataset.removeQuad(q);
        built.dataset.addQuad(q.subject, q.predicate, q.object, node(target));
      }
      built.dataset.removeQuad(
        node(np.id),
        node(`${NS.np}hasProvenance`),
        node(np.provenanceId),
        node(np.id),
      );
      built.dataset.addQuad(node(np.id), node(`${NS.np}hasProvenance`), node(target), node(np.id));
    }
    for (let i = 0; i < revisions; i++)
      built.dataset.addQuad(
        node(subject),
        node(`${NS.prov}wasRevisionOf`),
        node(`https://example.org/old/${i}`),
        node(target),
      );
    return serialize([...built.dataset], { format: "application/trig" });
  }

  it("never counts a whole graph per head, and reads shared assertion metadata once", async () => {
    const trig = await shared(12, 30);
    const count = vi.spyOn(Store.prototype, "countQuads");
    const terms = vi.spyOn(RdfNode.prototype, "terms");
    for (const parse of [
      (text: string) => parseNanopublications(text),
      parseNanopublicationsTolerant,
    ]) {
      count.mockClear();
      terms.mockClear();
      const parsed = await parse(trig);
      expect(parsed.nanopubs).toHaveLength(12);
      expect(parsed.nanopubs.every((np) => np.supersedes.length === 30)).toBe(true);
      expect(count).not.toHaveBeenCalled();
      const revisionReads = terms.mock.calls.filter(([p]) => p === `${NS.prov}wasRevisionOf`);
      expect(revisionReads).toHaveLength(1);
    }
  });

  // AUTHORED-BY Claude Opus 5.5
  it("gives every head sharing assertion metadata its own field arrays (sst-b0ch M3)", async () => {
    const parsed = await parseNanopublications(await shared(2, 2));
    const [first, second] = parsed.nanopubs as [Nanopublication, Nanopublication];
    expect(first.supersedes).toEqual(second.supersedes);
    for (const key of [
      "categories",
      "attributedTo",
      "evidence",
      "supersedes",
      "contradicts",
    ] as const)
      expect(first[key]).not.toBe(second[key]);
    first.categories.push("pd:Changed");
    expect(second.categories).not.toContain("pd:Changed");
  });

  it("refuses more heads than the maximum before reading any graph, strict and tolerant", async () => {
    const heads = Array.from(
      { length: MAX_CLASSIFIED_NANOPUBLICATIONS + 1 },
      (_, i) => `<urn:h:${i}> { <urn:h:${i}> np:hasAssertion <urn:a:${i}> . }`,
    ).join("\n");
    const trig = `@prefix np: <${NS.np}> .\n${heads}`;
    const match = vi.spyOn(Store.prototype, "match");
    const count = vi.spyOn(Store.prototype, "countQuads");
    for (const parse of [
      (text: string) => parseNanopublications(text),
      parseNanopublicationsTolerant,
    ])
      await expect(parse(trig)).rejects.toThrow("Too many nanopublications");
    expect(count).not.toHaveBeenCalled();
    expect(match.mock.calls.filter(([, , , g]) => g)).toHaveLength(0);
  }, 60_000);
});

// AUTHORED-BY Claude Opus 5.5
describe("sst-b0ch: classification work and limits", () => {
  it("merges sorted lists to their smallest entries like a full sort (M1)", () => {
    const lists = [["b", "d", "f"], [], ["a", "c"], ["e", "g", "h", "i"]];
    const all = lists.flat().sort();
    for (const limit of [0, 1, 3, 9, 20])
      expect(smallestOf(lists, limit)).toEqual(all.slice(0, limit));
    expect(smallestOf([], 5)).toEqual([]);
    let seed = 7;
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed;
    };
    const many = Array.from({ length: 40 }, () =>
      Array.from({ length: random() % 12 }, () => `id-${random() % 1000}`).sort(),
    );
    expect(smallestOf(many, 65)).toEqual(many.flat().sort().slice(0, 65));
  });

  it("counts a group once for a target listed twice (M2)", () => {
    const value = heads(1, 1, "none");
    const np = value.nanopubs[0] as Nanopublication;
    // The sole envelope of a self-revising assertion is not replaced by itself.
    np.supersedes = [np.assertionId, np.assertionId];
    expect(classifyNanopublications(value).map((item) => item.belief)).toEqual(["definitely"]);
  });

  it("refuses too many heads with an exported error class and code (M4)", () => {
    const value = heads(1, 1, "none");
    value.nanopubs = Array.from({ length: MAX_CLASSIFIED_NANOPUBLICATIONS + 1 }, (_, i) => ({
      ...(value.nanopubs[0] as Nanopublication),
      id: `https://example.org/np/${i}`,
    }));
    let error: unknown;
    try {
      classifyNanopublications(value);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(TooManyNanopublicationsError);
    expect(error).toMatchObject({ code: "too-many-nanopublications" });
  });

  it("caps merged skipped targets and marks the overflow (M5)", () => {
    const left = heads(1, 1, "none");
    const right = heads(1, 1, "none");
    Object.assign(right.nanopubs[0] as Nanopublication, {
      id: "https://example.org/np/right",
      assertionId: "https://example.org/a/right",
      provenanceId: "https://example.org/provenance/right",
      pubinfoId: "https://example.org/info/right",
    });
    const targets = (from: number) =>
      Array.from({ length: 6000 }, (_, i) => `urn:t:${String(from + i).padStart(6, "0")}`);
    left.skippedTargets = targets(0);
    right.skippedTargets = targets(6000);
    const merged = mergeNanopublications(left, right);
    expect(merged.skippedTargets).toHaveLength(MAX_SKIPPED_TARGETS);
    expect(merged.skippedTargets).toEqual(
      targets(0).concat(targets(6000)).slice(0, MAX_SKIPPED_TARGETS),
    );
    expect(merged.skippedTargetsOverflow).toBe(true);
    expect([...(merged.affected ?? [])].sort()).toEqual(merged.nanopubs.map((np) => np.id).sort());
    left.skippedTargets = targets(0).slice(0, 10);
    right.skippedTargets = targets(10).slice(0, 10);
    expect(mergeNanopublications(left, right).skippedTargetsOverflow).toBeUndefined();
  });
});
