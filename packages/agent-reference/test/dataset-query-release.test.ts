// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29f)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29d)
import { expect, it } from "vitest";
import { digestOf } from "../src/core/canonical.js";
import { releaseAllowed } from "../src/mechanisms/dataset-query.js";

type History = Parameters<typeof releaseAllowed>[0];
type Candidate = Parameters<typeof releaseAllowed>[1];
type Contribution = History["known"][number];
type Atom = { contribution: Contribution };
const keyOf = (entry: Contribution) => digestOf([entry.person, entry.rule, entry.records]);

function atom(person: string, rule: string, value: number): Atom {
  return { contribution: { person, rule: digestOf(rule), records: digestOf([{ value }]) } };
}

function population(sets: Atom[][], minimumPeople: number) {
  return {
    rules: sets.map((set) => ({ contributions: set.map(({ contribution }) => contribution) })),
    minimumPeople,
  };
}

// Eliminate using exact integers. Scaling by a nonzero pivot preserves rank over Q.
function rationalRank(matrix: bigint[][]): number {
  let rank = 0;
  const width = matrix[0]?.length ?? 0;
  for (let col = 0; col < width && rank < matrix.length; col++) {
    const pivotIndex = matrix.findIndex((row, index) => index >= rank && row[col] !== 0n);
    if (pivotIndex === -1) continue;
    const pivot = matrix[pivotIndex]!;
    matrix[pivotIndex] = matrix[rank]!;
    matrix[rank] = pivot;
    for (const row of matrix.slice(rank + 1)) {
      const factor = row[col]!;
      if (factor === 0n) continue;
      for (let j = col; j < width; j++) row[j] = pivot[col]! * row[j]! - factor * pivot[j]!;
    }
    rank++;
  }
  return rank;
}

function isolatesSmallSupport(history: History, atoms: Atom[]): boolean {
  const known = new Set(history.known.map(keyOf));
  const sums = history.populations.flatMap(({ rules, minimumPeople }) =>
    rules.map(({ contributions }) => ({
      members: new Set(contributions.map(keyOf)),
      minimumPeople,
    })),
  );
  const unknown = atoms
    .map(({ contribution }) => ({ key: keyOf(contribution), person: contribution.person }))
    .filter(({ key }) => !known.has(key) && sums.some(({ members }) => members.has(key)));
  // Each unknown atom has its own column, even when another atom belongs to the same person.
  const columns = unknown.map(({ key }) => sums.map(({ members }) => (members.has(key) ? 1n : 0n)));
  const minimums = unknown.map(({ key }) =>
    Math.max(
      0,
      ...sums.filter(({ members }) => members.has(key)).map(({ minimumPeople }) => minimumPeople),
    ),
  );
  const full = (1 << unknown.length) - 1;
  const ranks = new Map<number, number>();
  const rank = (mask: number) => {
    const cached = ranks.get(mask);
    if (cached !== undefined) return cached;
    const result = rationalRank(
      columns.flatMap((column, i) => (mask & (1 << i) ? [[...column]] : [])),
    );
    ranks.set(mask, result);
    return result;
  };
  for (let support = 1; support <= full; support++) {
    const size = new Set(unknown.filter((_, i) => support & (1 << i)).map(({ person }) => person))
      .size;
    const outside = full ^ support;
    for (const [i, minimum] of minimums.entries()) {
      const target = 1 << i;
      // The target lies outside the span of the off-support columns exactly when
      // some rational combination cancels all of them and keeps this target nonzero.
      if (support & target && size < minimum && rank(outside | target) > rank(outside)) return true;
    }
  }
  return false;
}

it("detects isolation by rational coefficients in the sum oracle", () => {
  const a = atom("A", "X", 10);
  const b = atom("B", "X", 20);
  const c = atom("C", "X", 30);
  const sums = [
    [a, b],
    [b, c],
    [a, c],
  ];
  expect(isolatesSmallSupport({ known: [], populations: [population(sums, 2)] }, [a, b, c])).toBe(
    true,
  );
  expect(
    isolatesSmallSupport({ known: [], populations: [population(sums.slice(0, 2), 2)] }, [a, b, c]),
  ).toBe(false);
});

it("detects an isolated changed value and treats known contributions as rule-specific", () => {
  const a = atom("A", "X", 10);
  const nextA = atom("A", "X", 17);
  const b = atom("B", "X", 20);
  const knownA = atom("A", "Y", 10);
  const base = population([[a, b]], 2);
  const changed = population([[nextA, b]], 2);
  const history = { known: [knownA.contribution], populations: [base] };
  expect(releaseAllowed(history, changed)).toBe(false);
  expect(releaseAllowed(history, { known: [a.contribution] })).toBe(false);
  expect(
    isolatesSmallSupport({ ...history, populations: [base, changed] }, [a, nextA, b, knownA]),
  ).toBe(true);
});

it("allows no rational combination isolating a below-minimum support across atom histories", () => {
  let seed = 0x6029f;
  const random = (limit: number) => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) % limit;
  };
  let allowed = 0;
  let refused = 0;
  for (let size = 2; size <= 6; size++) {
    const people = Array.from({ length: size }, (_, i) => String.fromCharCode(65 + i));
    for (let trial = 0; trial < 16; trial++) {
      const primary = people.map((person, i) => atom(person, "X", 10 * (i + 1)));
      const changed = atom("A", "X", 17);
      const secondary = people.slice(0, 3).map((person, i) => atom(person, "Y", 13 * (i + 1)));
      const atoms = [...primary, changed, ...secondary];
      const candidates: Candidate[] = [];
      for (let mask = 1; mask < 1 << size; mask++) {
        const cohort = primary.filter((_, i) => mask & (1 << i));
        const version = cohort.map((entry) =>
          entry === primary[0] && random(2) === 1 ? changed : entry,
        );
        const otherRule = secondary.filter((_, i) => mask & (1 << i));
        const sets = otherRule.length && random(3) === 0 ? [version, otherRule] : [version];
        candidates.push(population(sets, 2 + random(3)));
      }
      candidates.push(population([secondary], 2));
      candidates.push(...atoms.map(({ contribution }) => ({ known: [contribution] })));
      for (let i = candidates.length - 1; i > 0; i--) {
        const j = random(i + 1);
        [candidates[i], candidates[j]] = [candidates[j]!, candidates[i]!];
      }
      const history: History = { known: [], populations: [] };
      for (const candidate of candidates) {
        if (!releaseAllowed(history, candidate)) {
          refused++;
          continue;
        }
        allowed++;
        if ("known" in candidate) history.known.push(...candidate.known);
        else history.populations.push(candidate);
        if (isolatesSmallSupport(history, atoms)) {
          throw new Error(
            `isolating combination for size ${size}, trial ${trial}: ${JSON.stringify(history)}`,
          );
        }
      }
    }
  }
  expect(allowed).toBeGreaterThan(0);
  expect(refused).toBeGreaterThan(0);
});
