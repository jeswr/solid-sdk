// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import {
  assertFhirBundle,
  buildFhirBundle,
  type HealthRecords,
  MAX_FHIR_RECORDS,
} from "../src/apps/health/lib/fhir";

const observation = {
  id: "night",
  metric: "sleepDuration" as const,
  value: 7.5,
  unit: "h",
  effective: "2026-10-02T07:00:00Z",
  source: "Fictional watch",
};
const vaccine = { id: "flu", name: "Fictional vaccine", occurrence: "2026-10-01" };
function build(partial: Partial<HealthRecords>) {
  let sequence = 0;
  return buildFhirBundle(
    { observations: [], medications: [], conditions: [], ...partial },
    {
      clock: () => new Date("2026-10-26T12:00:00Z"),
      uuid: () => `00000000-0000-4000-8000-${String(++sequence).padStart(12, "0")}`,
    },
  );
}
const resources = (bundle: ReturnType<typeof build>) =>
  bundle.entry?.map(({ resource }) => resource);

describe("sleep, workouts and immunisations in the FHIR file", () => {
  it("writes them with their codes, units and R4's required elements", () => {
    const bundle = build({
      observations: [
        { ...observation, detail: "The time is when this sleep began." },
        {
          ...observation,
          id: "run",
          metric: "exerciseDuration",
          unit: "min",
          value: 31.5,
          effective: "2026-10-03T07:00:00Z",
        },
      ],
      immunizations: [vaccine, { ...vaccine, id: "earlier", occurrence: "2020-01-05" }],
    });
    const category = [
      {
        coding: [
          {
            system: "http://terminology.hl7.org/CodeSystem/observation-category",
            code: "activity",
          },
        ],
      },
    ];
    const immunization = {
      resourceType: "Immunization",
      status: "completed",
      vaccineCode: { text: "Fictional vaccine" },
      patient: { display: "Patient not supplied" },
    };
    expect(resources(bundle)).toEqual([
      { ...immunization, id: "earlier", occurrenceDateTime: "2020-01-05" },
      { ...immunization, id: "flu", occurrenceDateTime: "2026-10-01" },
      {
        resourceType: "Observation",
        id: "night",
        status: "final",
        category,
        code: { coding: [{ system: "http://loinc.org", code: "93832-4" }] },
        effectiveDateTime: "2026-10-02T07:00:00Z",
        valueQuantity: { value: 7.5, unit: "h", system: "http://unitsofmeasure.org", code: "h" },
        note: [{ text: "Source: Fictional watch\nThe time is when this sleep began." }],
      },
      {
        resourceType: "Observation",
        id: "run",
        status: "final",
        category,
        code: { coding: [{ system: "http://loinc.org", code: "55411-3" }] },
        effectiveDateTime: "2026-10-03T07:00:00Z",
        valueQuantity: {
          value: 31.5,
          unit: "min",
          system: "http://unitsofmeasure.org",
          code: "min",
        },
        note: [{ text: "Source: Fictional watch" }],
      },
    ]);
    expect(assertFhirBundle(JSON.parse(JSON.stringify(bundle)))).toEqual(bundle);
  });
  it.each([
    { ...vaccine, id: "bad/id" },
    { ...vaccine, name: " " },
    { ...vaccine, occurrence: "2026-02-30" },
    { ...vaccine, extra: true },
  ])("refuses a malformed immunisation %j", (value) => {
    expect(() => build({ immunizations: [value] })).toThrow(
      expect.objectContaining({ code: "INVALID_INPUT" }),
    );
  });
  it("refuses an empty detail, and counts immunisations towards the limit", () => {
    expect(() => build({ observations: [{ ...observation, detail: "" }] })).toThrow(
      expect.objectContaining({ code: "INVALID_INPUT" }),
    );
    expect(() =>
      build({
        observations: [observation],
        immunizations: Array.from({ length: MAX_FHIR_RECORDS }, () => vaccine),
      }),
    ).toThrow(expect.objectContaining({ code: "TOO_MANY_RECORDS" }));
  });
  it.each([
    ["status", "not-done"],
    ["vaccineCode", { text: "" }],
    ["vaccineCode", { text: "Fictional vaccine", coding: [] }],
    ["patient", { reference: "Patient/a" }],
    ["occurrenceDateTime", "soon"],
    ["subject", { display: "Patient not supplied" }],
  ])("the self-check refuses an Immunization with a wrong %s", (field, value) => {
    const bundle = JSON.parse(JSON.stringify(build({ immunizations: [vaccine] })));
    bundle.entry[0].resource[field] = value;
    expect(() => assertFhirBundle(bundle)).toThrow(
      expect.objectContaining({ code: "INVALID_BUNDLE" }),
    );
  });
});
