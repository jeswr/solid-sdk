// AUTHORED-BY Claude Sonnet 5.5
// AUTHORED-BY Claude Fable 5.2
import { expect, it } from "vitest";
import {
  correctionBlocker,
  correctionCode,
  correctionProductIri,
  endsBeforeStart,
  isUncertain,
  knowledgeStats,
  needsReview,
  preserveTemporal,
  sourceCounts,
  timelineSpan,
  uncertaintyLabel,
  uncertaintySuffix,
} from "../src/apps/health/lib/knowledge/view-model";
import { condition, viewOf } from "./knowledge-fact-fixtures";

it("K1: ranks review items by evidence time without spreading a huge evidence list", () => {
  const evidence = Array.from({ length: 300_000 }, (_, i) => ({
    source: "https://example.org/fictional/source",
    timestamp: `2025-01-01T00:00:${String(i % 60).padStart(2, "0")}Z`,
  }));
  const fact = condition(1, { belief: "might" });
  fact.provenance = { ...fact.provenance, evidence };
  expect(() => needsReview(viewOf([fact]))).not.toThrow();
  expect(needsReview(viewOf([fact]))).toHaveLength(1);
});

it("K1: counts sources in one pass", () => {
  const source = { iri: "https://example.org/fictional/s", batch: "b" };
  const fact = condition(1);
  fact.provenance = { ...fact.provenance, sources: [source as never, source as never] };
  const view = { ...viewOf([fact, condition(2)]), sources: [source as never] };
  expect(sourceCounts(view)[0]?.count).toBe(1);
});

it("K2, K-C: an unread later update leaves the current count; missing source records do not", () => {
  const view = viewOf([
    condition(1),
    condition(2, { affectedBySkipped: true }),
    condition(3, { provenanceUnavailable: true }),
  ]);
  expect(knowledgeStats(view).conditions).toBe(2);
  expect(view.facts.map(uncertaintyLabel)).toEqual([
    "",
    "May be out of date",
    "Source details missing",
  ]);
  expect(view.facts.map(uncertaintySuffix)).toEqual([
    "",
    " (may be out of date)",
    " (source details missing)",
  ]);
  // Both flags: the stronger caveat is the one shown.
  expect(uncertaintyLabel({ affectedBySkipped: true, provenanceUnavailable: true })).toBe(
    "May be out of date",
  );
  expect(isUncertain(view.facts[1] as never)).toBe(true);
  expect(needsReview(view).map((f) => f.label)).toEqual(
    expect.arrayContaining(["Fictional condition 2", "Fictional condition 3"]),
  );
  expect(needsReview(view)).toHaveLength(2);
});

it("K3: recorded dateTime literals are preserved and zoned dates are reported as unsupported", () => {
  expect(preserveTemporal("2025-03-03T10:00:00Z")).toEqual({
    value: "2025-03-03T10:00:00Z",
    datatype: "dateTime",
  });
  expect(preserveTemporal("2025-03")).toEqual({ value: "2025-03", datatype: "gYearMonth" });
  expect(preserveTemporal("2025-03-03+01:00")).toBe("unsupported");
  expect(preserveTemporal(undefined)).toBeUndefined();
});

it("K3: correction is disabled when the fact holds data the form cannot keep", () => {
  expect(correctionBlocker(condition(1, { period: { start: "2025-03-03T10:00:00Z" } }))).toBe("");
  expect(correctionBlocker(condition(1, { period: { start: "2025-03-03+01:00" } }))).not.toBe("");
  const medication = (dose: unknown, doseSchedule?: string) =>
    condition(1, {
      kind: "medication",
      product: { name: "Fictional medicine" },
      dose,
      doseSchedule,
    } as never);
  expect(correctionBlocker(medication({ value: "1.5", unit: "tablet" }))).toBe("");
  expect(correctionBlocker(medication({ value: "1-2", unit: "tablet" }))).not.toBe("");
  expect(correctionBlocker(medication(undefined, "twice daily"))).not.toBe("");
  // K-D: the replacement writes the product's ATC code only, so any other code would be lost.
  const coded = (code: unknown, atcCode?: string) =>
    condition(1, {
      kind: "medication",
      product: { name: "Fictional medicine", ...(atcCode ? { atcCode } : {}) },
      code,
    } as never);
  expect(correctionBlocker(coded({ value: "A01", system: "atc" }, "A01"))).toBe("");
  expect(correctionBlocker(coded({ value: "B02", system: "atc" }, "A01"))).not.toBe("");
  expect(correctionBlocker(coded({ value: "A01", system: "dmd" }, "A01"))).not.toBe("");
  expect(
    correctionBlocker(coded({ value: "A01", system: "atc", iri: "https://example.org/c" }, "A01")),
  ).not.toBe("");
  const allergy = (substance: string) =>
    condition(1, { kind: "allergy", label: "Fictional allergy", substance } as never);
  expect(correctionBlocker(allergy("Fictional allergy"))).toBe("");
  expect(correctionBlocker(allergy("Fictional birch pollen"))).not.toBe("");
});

it("K4: places zoned dates from the reader's instants and gives a partial end its whole period", () => {
  const day = Date.UTC(2025, 2, 3);
  // A zoned date the app cannot parse itself is placed from the instant the reader parsed.
  expect(timelineSpan({ start: "2025-03-03Z" }, { start: "2025-03-03Z", startTime: day })).toEqual({
    start: day,
  });
  // The reader's instant is used only for the value it was parsed from.
  expect(timelineSpan({ start: "2025-03-04" }, { start: "2025-03-03Z", startTime: day })).toEqual({
    start: Date.UTC(2025, 2, 4),
  });
  // A start inside the month its end names: the end is the month's end, not its first day.
  expect(timelineSpan({ start: "2025-06-15", end: "2025-06" })).toEqual({
    start: Date.UTC(2025, 5, 15),
    end: Date.UTC(2025, 6, 1),
  });
  expect(timelineSpan({ start: "2025-06-15", end: "2025" }).end).toBe(Date.UTC(2026, 0, 1));
  expect(timelineSpan({ start: "2025-06-15", end: "2025-06-20" }).end).toBe(Date.UTC(2025, 5, 21));
  expect(timelineSpan({ start: "2025-06-15", end: "2025-06-20T10:00:00Z" }).end).toBe(
    Date.UTC(2025, 5, 20, 10),
  );
  expect(timelineSpan({ start: "unknown", end: "unknown" })).toEqual({});
});

it("K11, K-D: compares a correction's dates as instants, across precisions", () => {
  expect(endsBeforeStart("2025-03", "2025")).toBe(false);
  expect(endsBeforeStart("2025-03-03T10:00:00Z", "2025-03-03")).toBe(false);
  expect(endsBeforeStart("2025-03-03", "2025-03-03")).toBe(false);
  expect(endsBeforeStart("2025-03-03T10:00:00Z", "2025-03-03T10:00:00Z")).toBe(false);
  expect(endsBeforeStart("2025-03-03T10:00:00Z", "2025-03-03T09:59:00Z")).toBe(true);
  expect(endsBeforeStart("2025-03", "2025-02")).toBe(true);
  expect(endsBeforeStart("2026", "2025-12-31")).toBe(true);
  // An empty or unplaceable bound is not an ordering error.
  expect(endsBeforeStart("", "2025")).toBe(false);
  expect(endsBeforeStart("2025", "")).toBe(false);
});

it("K12: medications that differ only in their fragment get different product nodes", () => {
  const a = correctionProductIri("https://example.org/fictional/meds#a");
  const b = correctionProductIri("https://example.org/fictional/meds#b");
  expect(a).toBe("https://example.org/fictional/meds#a-product");
  expect(a).not.toBe(b);
  expect(correctionProductIri("https://example.org/fictional/meds/a")).toBe(
    "https://example.org/fictional/meds/a#product",
  );
});

it("K12: a correction reuses the recorded product node and mints one only when none is recorded", () => {
  expect(
    correctionProductIri(
      "https://example.org/fictional/meds#a",
      "https://example.org/fictional/meds#recorded",
    ),
  ).toBe("https://example.org/fictional/meds#recorded");
  expect(correctionProductIri("https://example.org/fictional/meds#a", undefined)).toBe(
    "https://example.org/fictional/meds#a-product",
  );
});

it("K3: a condition's code is written back on its concept node with its exactMatch", () => {
  const concept = "https://example.org/fictional/codes/local";
  const exactMatch = "http://snomed.info/id/195967001";
  expect(correctionCode({ iri: exactMatch, concept, exactMatch, value: "EX" })).toEqual({
    id: concept,
    value: "EX",
    exactMatch,
  });
  expect(correctionCode({ iri: concept, concept, value: "EX" })).toEqual({
    id: concept,
    value: "EX",
  });
  // A blank concept node (no `concept`) or a code without a value cannot be written back whole.
  expect(correctionCode({ iri: exactMatch, exactMatch, value: "EX" })).toBeUndefined();
  expect(correctionCode({ iri: concept, concept })).toBeUndefined();
  expect(correctionBlocker(condition(1, { code: { iri: concept, concept, value: "EX" } }))).toBe(
    "",
  );
  expect(
    correctionBlocker(condition(1, { code: { iri: exactMatch, exactMatch, value: "EX" } })),
  ).not.toBe("");
});

it("F2: a correction does not reuse a product node outside the medication's own document", () => {
  const subject = "https://example.org/fictional/meds#a";
  const derived = "https://example.org/fictional/meds#a-product";
  expect(correctionProductIri(subject, "https://example.org/fictional/meds#p1")).toBe(
    "https://example.org/fictional/meds#p1",
  );
  for (const recorded of [
    subject,
    "https://example.org/profile/card#me",
    "https://other.example/drug#x",
    "https://example.org/fictional/meds",
  ])
    expect(correctionProductIri(subject, recorded)).toBe(derived);
});
