// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29k)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29j)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29i)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29h)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29g)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29f)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29d)
import { expect, it } from "vitest";
import { releaseAllowed } from "../src/mechanisms/dataset-query.js";

type History = Parameters<typeof releaseAllowed>[0];
type Candidate = Parameters<typeof releaseAllowed>[1];
type InputRecord = History["populations"][number]["rules"][number]["records"][number];
type RecordValue = { person: string; kind: string; period: number; value: number; weight?: number };
type Evaluation = {
  aggregate: "sum" | "max" | "count";
  reads: number[];
  minimum: number;
  field?: "value" | "weight";
};
type Observation = { subject: Evaluation } | { evaluations: Evaluation[] };

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Missing record or fixture value");
  return value;
}

function candidateFor(universe: RecordValue[], observation: Observation): Candidate {
  const evaluation = ({ aggregate, reads, field = "value" }: Evaluation) => {
    const ordinals = new Map<string, number>();
    const records = reads.map((index): InputRecord => {
      const { person, kind, value, weight } = required(universe[index]);
      const values = { value, ...(weight !== undefined && { weight }) };
      const key = JSON.stringify([person, kind, values]);
      const ordinal = (ordinals.get(key) ?? 0) + 1;
      ordinals.set(key, ordinal);
      return { person, kind, values, ordinal };
    });
    return { aggregate, records, ...(aggregate !== "count" && { field }) };
  };
  return "subject" in observation
    ? {
        known: [
          {
            person: required(universe[required(observation.subject.reads[0])]).person,
            ...evaluation(observation.subject),
          },
        ],
      }
    : {
        minimumPeople: required(observation.evaluations[0]).minimum,
        rules: observation.evaluations.map((rule) => {
          const { aggregate, records, field } = evaluation(rule);
          return {
            aggregate,
            records,
            input: {
              kind: required(universe[required(rule.reads[0])]).kind,
              field: field ?? null,
              expandMonthly: true,
            },
          };
        }),
      };
}

// Integer elimination preserves rank over the rationals without roundoff.
function rationalRank(matrix: bigint[][]): number {
  let rank = 0;
  const width = matrix[0]?.length ?? 0;
  for (let col = 0; col < width && rank < matrix.length; col++) {
    const pivotIndex = matrix.findIndex((row, index) => index >= rank && row[col] !== 0n);
    if (pivotIndex === -1) continue;
    const pivot = required(matrix[pivotIndex]);
    matrix[pivotIndex] = required(matrix[rank]);
    matrix[rank] = pivot;
    for (const row of matrix.slice(rank + 1)) {
      const factor = required(row[col]);
      if (factor === 0n) continue;
      for (let j = col; j < width; j++)
        row[j] = required(pivot[col]) * required(row[j]) - factor * required(pivot[j]);
    }
    rank++;
  }
  return rank;
}

function sumIsolates(
  universe: RecordValue[],
  evaluations: Evaluation[],
  subjects: Evaluation[],
): boolean {
  const subjectSums = subjects.filter(
    ({ aggregate, reads }) => aggregate === "sum" || (aggregate === "max" && reads.length === 1),
  );
  const sums = evaluations.filter(({ aggregate }) => aggregate === "sum");
  const unknown = universe
    .map((_, index) => index)
    .filter((index) => [...sums, ...subjectSums].some(({ reads }) => reads.includes(index)));
  const columns = unknown.map((index) =>
    [...subjectSums, ...sums].map(({ reads }) =>
      BigInt(reads.filter((read) => read === index).length),
    ),
  );
  const minimums = unknown.map((index) =>
    Math.max(...sums.filter(({ reads }) => reads.includes(index)).map(({ minimum }) => minimum)),
  );
  const full = (1 << unknown.length) - 1;
  const ranks = new Map<number, number>();
  const rank = (mask: number, subjectOnly = false) => {
    const key = subjectOnly ? -mask - 1 : mask;
    const cached = ranks.get(key);
    if (cached !== undefined) return cached;
    const result = rationalRank(
      columns.flatMap((column, i) =>
        mask & (1 << i) ? [subjectOnly ? column.slice(0, subjectSums.length) : [...column]] : [],
      ),
    );
    ranks.set(key, result);
    return result;
  };
  for (let support = 1; support <= full; support++) {
    const people = new Set(
      unknown.filter((_, i) => support & (1 << i)).map((index) => required(universe[index]).person),
    );
    const outside = full ^ support;
    for (const [i, minimum] of minimums.entries()) {
      const target = 1 << i;
      // The target is independent of the off-support columns exactly when some
      // rational combination cancels every off-support value and retains the target.
      if (
        support & target &&
        people.size < minimum &&
        rank(outside | target) > rank(outside) &&
        rank(outside | target, true) === rank(outside, true)
      )
        return true;
    }
  }
  return false;
}

function evaluate({ aggregate, reads }: Evaluation, values: number[]): number {
  if (aggregate === "count") return reads.length;
  return aggregate === "sum"
    ? reads.reduce((sum, index) => sum + required(values[index]), 0)
    : Math.max(...reads.map((index) => required(values[index])));
}

function assignments(size: number, domain: number[]): number[][] {
  if (size === 0) return [[]];
  return assignments(size - 1, domain).flatMap((values) =>
    domain.map((value) => [...values, value]),
  );
}

function fixedMaxTargets(
  universe: RecordValue[],
  evaluations: Evaluation[],
  subjectOnly: number[][],
  consistent: number[][],
): Evaluation[] {
  const targets: Evaluation[] = [];
  const visible = new Set(evaluations.flatMap(({ reads }) => reads));
  for (const index of visible) {
    targets.push({ aggregate: "max", reads: [index], minimum: 2 });
  }
  for (const { reads, minimum } of evaluations) {
    const unknown = [...new Set(reads)];
    for (let mask = 1; mask < 1 << unknown.length; mask++) {
      const subset = unknown.filter((_, i) => mask & (1 << i));
      if (new Set(subset.map((index) => required(universe[index]).person)).size >= minimum)
        continue;
      targets.push({ aggregate: "max", reads: subset, minimum });
    }
  }
  const actual = universe.map(({ value }) => value);
  return targets.filter((target) => {
    const observed = evaluate(target, actual);
    return (
      subjectOnly.some((values) => evaluate(target, values) !== observed) &&
      consistent.every((values) => evaluate(target, values) === observed)
    );
  });
}

it("detects isolation by rational coefficients over overlapping records", () => {
  const universe = [1, 2, 3].map((value) => ({
    person: String(value),
    kind: "X",
    period: 1,
    value,
  }));
  const sums = [
    [0, 1],
    [1, 2],
    [0, 2],
  ].map((reads): Evaluation => ({ aggregate: "sum", reads, minimum: 2 }));
  expect(sumIsolates(universe, sums.slice(0, 2), [])).toBe(false);
  expect(sumIsolates(universe, sums, [])).toBe(true);
  expect(
    sumIsolates(universe, sums.slice(0, 1), [{ aggregate: "sum", reads: [0], minimum: 0 }]),
  ).toBe(true);
});

it("uses a combined subject sum as one observation across two periods", () => {
  const universe = [
    { person: "A", kind: "X", period: 1, value: 1 },
    { person: "B", kind: "X", period: 1, value: 2 },
    { person: "A", kind: "X", period: 2, value: 3 },
    { person: "B", kind: "X", period: 2, value: 4 },
  ];
  const january: Evaluation = { aggregate: "sum", reads: [0, 1], minimum: 2 };
  const february: Evaluation = { aggregate: "sum", reads: [2, 3], minimum: 2 };
  const subject: Evaluation = { aggregate: "sum", reads: [0, 2], minimum: 0 };
  expect(sumIsolates(universe, [january], [subject])).toBe(false);
  expect(sumIsolates(universe, [february], [subject])).toBe(false);
  expect(sumIsolates(universe, [january, february], [subject])).toBe(true);
});

it("detects when max fixes an unknown record and distinguishes a value-dependent limit", () => {
  const universe = [
    { person: "A", kind: "X", period: 1, value: 1 },
    { person: "B", kind: "X", period: 1, value: 2 },
    { person: "A", kind: "X", period: 2, value: 3 },
  ];
  const maxes: Evaluation[] = [
    { aggregate: "max", reads: [0, 1], minimum: 2 },
    { aggregate: "max", reads: [0, 1, 2], minimum: 2 },
  ];
  const domain = assignments(3, [1, 2, 3]);
  const actual = universe.map(({ value }) => value);
  const consistent = domain.filter((values) =>
    maxes.every((rule) => evaluate(rule, values) === evaluate(rule, actual)),
  );
  expect(fixedMaxTargets(universe, maxes, domain, consistent)).toContainEqual({
    aggregate: "max",
    reads: [2],
    minimum: 2,
  });

  // Grouping addresses isolation by overlap. Even a single max at the domain floor
  // fixes the values of all its members when the reader knows the domain.
  const floor = universe.slice(0, 2).map((record) => ({ ...record, value: 1 }));
  const observation = { evaluations: maxes.slice(0, 1) };
  expect(releaseAllowed({ known: [], populations: [] }, candidateFor(floor, observation))).toBe(
    true,
  );
  const floorAssignments = assignments(2, [1, 2, 3]).filter(
    (values) => evaluate(required(observation.evaluations[0]), values) === 1,
  );
  expect(
    fixedMaxTargets(floor, observation.evaluations, assignments(2, [1, 2, 3]), floorAssignments),
  ).toContainEqual({
    aggregate: "max",
    reads: [1],
    minimum: 2,
  });
});

it("allows no below-minimum isolation across generated multiset histories", () => {
  let seed = 0x6029a;
  const random = (limit: number) => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) % limit;
  };
  const domain = [1, 2, 3, 4, 5, 6];
  const allAssignments = assignments(6, domain);
  let releasedSums = 0;
  let releasedMaxes = 0;
  let releasedCounts = 0;
  let releasedDuplicates = 0;
  let checkedMaxHistories = 0;
  let releasedSubjects = 0;
  let refused = 0;
  for (let trial = 0; trial < 72; trial++) {
    const people = trial % 2 ? ["A", "B", "C"] : ["A", "B"];
    const records = people.flatMap((person) =>
      ["X", "Y"].flatMap((kind) => [1, 2].map((period) => ({ person, kind, period }))),
    );
    const values = domain.slice();
    const universe = Array.from(
      { length: domain.length },
      (): RecordValue => ({
        ...required(records.splice(random(records.length), 1)[0]),
        value: required(values.splice(random(values.length), 1)[0]),
      }),
    );
    // Give one projected duplicate its own unknown in the equations. The holder
    // knows these values coincide, but the reader sees only the released answers.
    const duplicateOf = random(universe.length - 1);
    const duplicate = universe.length - 1;
    universe[duplicate] = { ...required(universe[duplicateOf]) };
    const actual = universe.map(({ value }) => value);
    const reads = (people: string[], kind: string, periods: number[]) =>
      universe
        .slice(0, duplicate)
        .flatMap((record, i) =>
          people.includes(record.person) && record.kind === kind && periods.includes(record.period)
            ? [i]
            : [],
        );

    const observations: Observation[] = [];
    for (let i = 0; i < 20; i++) {
      const subject = required(people[random(people.length)]);
      const kind = random(2) ? "X" : "Y";
      const periods = required([[1], [2], [1, 2]][random(3)]);
      const multiset = (indices: number[]) =>
        indices.flatMap((index) =>
          index === duplicateOf && random(2) ? [index, duplicate] : [index],
        );
      const pickAggregate = () => required((["sum", "max", "count"] as const)[random(3)]);
      if (random(4) === 0) {
        const selected = multiset(reads([subject], kind, periods));
        if (selected.length)
          observations.push({
            subject: { aggregate: pickAggregate(), reads: selected, minimum: 0 },
          });
      } else {
        const cohort = people.filter(() => random(5) !== 0);
        const minimum = 2 + random(people.length - 1);
        const evaluations = [kind, random(2) ? "X" : "Y"]
          .slice(0, random(4) === 0 ? 2 : 1)
          .map(
            (inputKind): Evaluation => ({
              aggregate: pickAggregate(),
              reads: multiset(reads(cohort, inputKind, periods)),
              minimum,
            }),
          )
          .filter(({ reads }) => reads.length > 0);
        if (evaluations.length) observations.push({ evaluations });
      }
    }

    const history: History = { known: [], populations: [] };
    const subjects: Evaluation[] = [];
    const evaluations: Evaluation[] = [];
    let subjectOnly = allAssignments;
    let consistent = allAssignments;
    for (const observation of observations) {
      const candidate = candidateFor(universe, observation);
      if (!releaseAllowed(history, candidate)) {
        refused++;
        continue;
      }
      const constrain = (rule: Evaluation, assignments: number[][]) => {
        const observed = evaluate(rule, actual);
        return assignments.filter((values) => evaluate(rule, values) === observed);
      };
      if ("subject" in observation && "known" in candidate) {
        releasedSubjects++;
        history.known.push(...candidate.known);
        subjects.push(observation.subject);
        // Use the observed aggregate as one constraint, even when it reads
        // several records of the same person or includes duplicate occurrences.
        subjectOnly = constrain(observation.subject, subjectOnly);
        consistent = constrain(observation.subject, consistent);
      } else if ("evaluations" in observation && "rules" in candidate) {
        history.populations.push(candidate);
        evaluations.push(...observation.evaluations);
        for (const rule of observation.evaluations) {
          if (rule.aggregate === "sum") releasedSums++;
          if (rule.aggregate === "max") releasedMaxes++;
          if (rule.aggregate === "count") releasedCounts++;
          if (rule.reads.includes(duplicate)) releasedDuplicates++;
          consistent = constrain(rule, consistent);
        }
      }
      const context = `trial ${trial}, history ${JSON.stringify({ evaluations, subjects })}`;
      expect(sumIsolates(universe, evaluations, subjects), context).toBe(false);
      expect(consistent.length, context).toBeGreaterThan(0);
      // Scope max isolation to maximum-only observations. Mixed observations can
      // fix values through magnitude bounds, which DA-16 explicitly permits.
      if (
        !subjects.length &&
        evaluations.length &&
        evaluations.every(({ aggregate }) => aggregate === "max")
      ) {
        checkedMaxHistories++;
        expect(fixedMaxTargets(universe, evaluations, subjectOnly, consistent), context).toEqual(
          [],
        );
      }
    }
  }
  expect(releasedSums).toBeGreaterThan(0);
  expect(releasedMaxes).toBeGreaterThan(0);
  expect(releasedCounts).toBeGreaterThan(0);
  expect(releasedDuplicates).toBeGreaterThan(0);
  expect(checkedMaxHistories).toBeGreaterThan(0);
  expect(releasedSubjects).toBeGreaterThan(0);
  expect(refused).toBeGreaterThan(0);
});

type RecordBatch = RecordValue & {
  date: number;
  validUntil: number;
  currency: string;
  copies: number;
};
type PopulationProbe = {
  aggregate: Evaluation["aggregate"];
  field: "value" | "weight";
  cohort: string[];
  periods: number[];
  cutoff: number;
  at: number;
  currency: string;
};

function probeReads(probe: PopulationProbe, record: RecordBatch): boolean {
  return (
    probe.cohort.includes(record.person) &&
    probe.periods.includes(record.period) &&
    record.date <= probe.cutoff &&
    record.validUntil > probe.at &&
    record.currency === probe.currency
  );
}

function probeValue(probe: PopulationProbe, batches: RecordBatch[]): number {
  const inputs = batches.filter((batch) => probeReads(probe, batch));
  if (probe.aggregate === "max")
    return Math.max(...inputs.map((batch) => required(batch[probe.field])));
  return inputs.reduce(
    (total, batch) =>
      total + (probe.aggregate === "count" ? 1 : required(batch[probe.field])) * batch.copies,
    0,
  );
}

it("finds alternative individual totals and counts for generated mixed releases with fixed-weight fields", () => {
  let seed = 0x6029b;
  const random = (range: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed >>> 16) % range;
  };
  const people = ["A", "B", "C", "D"];
  const cohorts = [["A", "B"], ["C", "D"], ["A", "B", "C"], ["B", "C", "D"], people];
  let mixed = 0;
  let fixedWeight = 0;
  let refused = 0;
  for (let trial = 0; trial < 64; trial++) {
    const batches = [1, 2].flatMap((period) => {
      const value = 1 + random(8);
      const date = 2 + random(24);
      const validUntil = 1 + random(3);
      const currency = random(2) === 0 ? "USD" : "EUR";
      return people.map(
        (person): RecordBatch => ({
          person,
          kind: "X",
          period,
          value,
          weight: 2 + (trial % 3),
          date,
          validUntil,
          currency,
          copies: 2 + random(2),
        }),
      );
    });
    const universe = batches.flatMap((batch) => Array.from({ length: batch.copies }, () => batch));
    const history: History = { known: [], populations: [] };
    const released: PopulationProbe[] = [];
    for (let attempt = 0; attempt < 12; attempt++) {
      const aggregate = required((["sum", "count", "max", "sum"] as const)[attempt % 4]);
      const field = attempt % 4 === 3 ? "weight" : "value";
      const period = attempt < 4 || aggregate === "count" || field === "weight" ? 1 : 1 + random(2);
      const { currency } = required(batches.find((batch) => batch.period === period));
      const probe: PopulationProbe = {
        aggregate,
        field,
        cohort: attempt < 4 ? people : required(cohorts[random(cohorts.length)]),
        periods:
          attempt >= 4 && aggregate !== "count" && field !== "weight" && random(3) === 0
            ? [1, 2]
            : [period],
        cutoff: attempt < 4 ? 31 : 8 + random(24),
        at: attempt < 4 ? 0 : random(3),
        currency,
      };
      const reads = universe.flatMap((record, i) => (probeReads(probe, record) ? [i] : []));
      if (!reads.length) continue;
      const candidate = candidateFor(universe, {
        evaluations: [{ aggregate, field, reads, minimum: 2 }],
      });
      if (!("rules" in candidate)) throw new Error("Expected a population candidate");
      if (releaseAllowed(history, candidate)) {
        history.populations.push(candidate);
        released.push(probe);
      } else refused++;
    }
    if (new Set(released.map(({ aggregate }) => aggregate)).size === 3) mixed++;
    if (released.some(({ field }) => field === "weight")) fixedWeight++;

    // Each batch has at least two records, so transferring one copy preserves
    // the people who contributed and avoids inferring counts from a known floor.
    // Search alternative snapshots using only the numeric answers as constraints.
    const expected = released.map((probe) => probeValue(probe, batches));
    const alternatives = batches.flatMap((_, from) =>
      batches.flatMap((_, to) => {
        if (from === to) return [];
        const world = batches.map((batch, i) => ({
          ...batch,
          copies: batch.copies + Number(i === to) - Number(i === from),
        }));
        return released.every((probe, i) => probeValue(probe, world) === expected[i])
          ? [world]
          : [];
      }),
    );
    for (const probe of released) {
      for (const person of probe.cohort) {
        const own = (world: RecordBatch[]) =>
          world.filter((batch) => batch.person === person && probeReads(probe, batch));
        if (!own(batches).length) continue;
        const count = (world: RecordBatch[]) =>
          own(world).reduce((n, batch) => n + batch.copies, 0);
        const sum = (world: RecordBatch[]) =>
          own(world).reduce((n, batch) => n + batch.value * batch.copies, 0);
        const context = JSON.stringify({ trial, person, probe, released });
        expect(
          alternatives.some((world) => count(world) !== count(batches)),
          context,
        ).toBe(true);
        expect(
          alternatives.some((world) => sum(world) !== sum(batches)),
          context,
        ).toBe(true);
      }
    }
  }
  expect(mixed).toBe(64);
  expect(fixedWeight).toBe(64);
  expect(refused).toBeGreaterThan(0);
});
