// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29d)
import { expect, it } from "vitest";
import { releaseAllowed } from "../src/mechanisms/dataset-query.js";

type History = Parameters<typeof releaseAllowed>[0];
type Candidate = Parameters<typeof releaseAllowed>[1];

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

function isolatesSmallSupport(history: History, people: string[]): boolean {
  const unknown = people.filter((person) => !history.subjects.includes(person));
  const sums = history.populations.flatMap(({ contributors, minimumPeople }) =>
    contributors.map((members) => ({ members, minimumPeople })),
  );
  // Each column of the released-sum matrix gives one person's coefficients.
  const columns = unknown.map((person) =>
    sums.map(({ members }) => (members.includes(person) ? 1n : 0n)),
  );
  const minimums = unknown.map((person) =>
    Math.max(
      0,
      ...sums
        .filter(({ members }) => members.includes(person))
        .map(({ minimumPeople }) => minimumPeople),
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
    const size = unknown.filter((_, i) => support & (1 << i)).length;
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
  const sums = [
    ["A", "B"],
    ["B", "C"],
    ["A", "C"],
  ];
  const history = { subjects: [], populations: [{ contributors: sums, minimumPeople: 2 }] };
  expect(isolatesSmallSupport(history, ["A", "B", "C"])).toBe(true);
  expect(
    isolatesSmallSupport(
      { subjects: [], populations: [{ contributors: sums.slice(0, 2), minimumPeople: 2 }] },
      ["A", "B", "C"],
    ),
  ).toBe(false);
});

it("allows no rational combination isolating a below-minimum support across small universes", () => {
  let seed = 0x6029d;
  const random = (limit: number) => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) % limit;
  };
  for (let size = 1; size <= 6; size++) {
    const people = Array.from({ length: size }, (_, i) => String.fromCharCode(65 + i));
    for (let trial = 0; trial < 16; trial++) {
      const candidates: Candidate[] = Array.from({ length: 1 << size }, (_, mask) => ({
        contributors: [people.filter((_, i) => mask & (1 << i))],
        minimumPeople: trial % 2 ? 2 : 2 + random(3),
      }));
      // Half the trials mix in subject releases. Every trial tries every cohort subset.
      if (trial % 2) candidates.push(...people.map((subject) => ({ subject })));
      for (let i = candidates.length - 1; i > 0; i--) {
        const j = random(i + 1);
        [candidates[i], candidates[j]] = [candidates[j]!, candidates[i]!];
      }
      const history: History = { subjects: [], populations: [] };
      for (const candidate of candidates) {
        if (!releaseAllowed(history, candidate)) continue;
        if ("subject" in candidate) history.subjects.push(candidate.subject);
        else history.populations.push(candidate);
        if (isolatesSmallSupport(history, people)) {
          throw new Error(
            `isolating combination for size ${size}, trial ${trial}: ${JSON.stringify(history)}`,
          );
        }
      }
    }
  }
});
