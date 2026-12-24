// AUTHORED-BY Claude Opus 5.6
import { canonicalize } from "@jeswr/suite-vocab";
import type { Quad } from "@rdfjs/types";
import { DataFactory, Parser, Store } from "n3";
import { describe, expect, it } from "vitest";
import {
  buildDose,
  buildObservation,
  DOSE_STATUS,
  type DoseData,
  HEALTH,
  HealthDose,
  loincCode,
  parseDoses,
  parseObservations,
} from "../src/index.js";

const id = "https://pod.test/health/doses/2026-11.ttl#dose-1";
const patient = "https://pod.test/profile#me";
const statement = "https://pod.test/health/medications/pill.ttl#it";
const medication = "https://pod.test/health/medications/pill.ttl#medicine";
const due = "2026-11-10T08:00:00.000Z";
const at = "2026-11-10T08:05:00.000Z";

// What the Health app's doses.ts writes, triple for triple, in all four combinations.
const app = (triples: string) => `
@prefix dct: <http://purl.org/dc/terms/> .
@prefix health: <https://jeswr.org/ns/sectors/health#> .
@prefix schema: <https://schema.org/> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
<${id}> a schema:ConsumeAction ; dct:references <${statement}> ; health:patient <${patient}> ;
  dct:created "${at}"^^xsd:dateTime ; ${triples} .`;
const taken = app(`health:medication <${medication}> ;
  schema:actionStatus schema:CompletedActionStatus ;
  schema:scheduledTime "${due}"^^xsd:dateTime ; schema:startTime "${at}"^^xsd:dateTime`);
const written: [string, string, DoseData][] = [
  [
    "a scheduled dose taken",
    taken,
    {
      statement,
      patient,
      medication,
      status: DOSE_STATUS.taken,
      scheduledTime: new Date(due),
      startTime: new Date(at),
      created: new Date(at),
    },
  ],
  [
    "a dose taken as needed",
    app(`schema:actionStatus schema:CompletedActionStatus ;
      schema:startTime "${at}"^^xsd:dateTime`),
    {
      statement,
      patient,
      status: DOSE_STATUS.taken,
      startTime: new Date(at),
      created: new Date(at),
    },
  ],
  [
    "a scheduled dose skipped",
    app(`schema:actionStatus schema:FailedActionStatus ;
      schema:scheduledTime "${due}"^^xsd:dateTime`),
    {
      statement,
      patient,
      status: DOSE_STATUS.skipped,
      scheduledTime: new Date(due),
      created: new Date(at),
    },
  ],
  [
    "a dose without a due time skipped",
    app("schema:actionStatus schema:FailedActionStatus"),
    { statement, patient, status: DOSE_STATUS.skipped, created: new Date(at) },
  ],
];
const parse = (turtle: string) => new Store(new Parser().parse(turtle));
const text = (quads: Iterable<Quad>) =>
  [...quads]
    .map(({ subject, predicate, object }) =>
      [
        subject.value,
        predicate.value,
        object.termType,
        object.value,
        object.termType === "Literal" ? object.datatype.value : "",
      ].join(" "),
    )
    .sort();
const data = written[0]?.[2] as DoseData;

describe("doses", () => {
  it.each(written)("reads %s as the app stored it, and writes the same triples", (_, stored, d) => {
    expect(parseDoses(parse(stored))).toEqual([{ id, ...d }]);
    expect(text(buildDose(id, d))).toEqual(text(parse(stored)));
  });
  it("reads every dose of a month, beside readings", () => {
    const store = parse(taken + taken.replaceAll("dose-1", "dose-2"));
    const reading = "https://pod.test/health/doses/2026-11.ttl#steps";
    for (const quad of buildObservation(reading, {
      ...loincCode("55423-8"),
      type: HEALTH.Steps,
      measuredValue: 1,
      unitCode: "1",
      dateTime: at,
    }))
      store.add(quad);
    expect(parseDoses(store).map((dose) => dose.id)).toEqual([id, id.replace("dose-1", "dose-2")]);
    expect(parseObservations(store).map((observation) => observation.id)).toEqual([reading]);
  });
  it("keeps addresses exactly as written, so they still match the medication record", () => {
    const addresses = {
      statement: "https://pod.test/médicaments/x.ttl#it",
      medication: "https://POD.test/a/../b#it",
      patient: "https://alice.example",
    };
    expect(parseDoses(buildDose(id, { ...data, ...addresses }))).toEqual([
      { id, ...data, ...addresses },
    ]);
  });
  it("takes times as text with a timezone", () => {
    const [dose] = parseDoses(
      buildDose(id, { ...data, scheduledTime: "2026-11-10T09:00:00+01:00" }),
    );
    expect(dose?.scheduledTime?.toISOString()).toBe(due);
  });
  it.each<[string, Partial<Record<keyof DoseData, unknown>>]>([
    ["no medication record", { statement: undefined }],
    ["an unsafe medication record", { statement: "javascript:alert(1)" }],
    ["no patient", { patient: undefined }],
    ["an unsafe patient", { patient: "urn:uuid:1" }],
    ["an unsafe medicine", { medication: "javascript:alert(1)" }],
    ["no outcome", { status: undefined }],
    ["another outcome", { status: "https://schema.org/ActiveActionStatus" }],
    ["a start time though skipped", { status: DOSE_STATUS.skipped }],
    ["no time at all", { scheduledTime: undefined, startTime: undefined }],
    ["a time without a timezone", { created: "2026-11-10T08:05:00" }],
    ["an impossible date", { created: "2026-02-30T08:05:00Z" }],
    ["an invalid date", { created: new Date(Number.NaN) }],
  ])("refuses to write a dose with %s", (_, patch) => {
    expect(() => buildDose(id, { ...data, ...patch } as DoseData)).toThrow();
  });
  it.each([
    "https://pod.test/health/doses/2026-11.ttl",
    "dose.ttl#a",
  ])("refuses the address %s", (address) => expect(() => buildDose(address, data)).toThrow());
  it.each([
    ["dct:references", `<${statement}>`],
    ["health:patient", `<${patient}>`],
    ["schema:actionStatus", "schema:CompletedActionStatus"],
  ])("leaves out a dose without, or with two of, %s", (predicate, object) => {
    const triple = `${predicate} ${object} ;`;
    expect(taken).toContain(triple);
    expect(parseDoses(parse(taken.replace(triple, "")))).toEqual([]);
    const second = predicate === "schema:actionStatus" ? "schema:FailedActionStatus" : "<#other>";
    const twice = taken.replace(triple, `${predicate} ${object}, ${second} ;`);
    expect(parseDoses(new Store(new Parser({ baseIRI: id }).parse(twice)))).toEqual([]);
  });
  it("leaves out a dose without a time, a timezone or an address of its own", () => {
    const undated = taken
      .replace(`schema:scheduledTime "${due}"^^xsd:dateTime ;`, "")
      .replace(`; schema:startTime "${at}"^^xsd:dateTime`, "")
      .replace(` schema:startTime "${at}"^^xsd:dateTime`, "");
    expect(undated).not.toContain("startTime");
    expect(parseDoses(parse(undated))).toEqual([]);
    expect(parseDoses(parse(taken.replaceAll(".000Z", "")))).toEqual([]);
    expect(parseDoses(parse(taken.replace(`<${id}>`, "_:dose")))).toEqual([]);
  });
  it("drops an unusable medicine but still reads the dose", () => {
    const [dose] = parseDoses(parse(taken.replace(medication, "javascript:alert(1)")));
    expect(dose).toMatchObject({ id, statement });
    expect(dose).not.toHaveProperty("medication");
  });
  it("reads older addresses once the app has replaced them, as for observations", () => {
    const old = parse(
      taken
        .replace("https://jeswr.org/ns/sectors/", "https://w3id.org/jeswr/sectors/")
        .replace("https://schema.org/", "http://schema.org/"),
    );
    expect(parseDoses(old)).toEqual([]);
    const { namedNode, quad } = DataFactory;
    const current = [...old].map((q) =>
      quad(
        q.subject,
        namedNode(canonicalize(q.predicate.value)),
        q.object.termType === "NamedNode" ? namedNode(canonicalize(q.object.value)) : q.object,
      ),
    );
    expect(parseDoses(new Store(current))).toEqual([{ id, ...data }]);
  });
  it("exposes the generated record and limits what it reads", () => {
    expect(new HealthDose(id, parse(taken), DataFactory).patient).toBe(patient);
    expect(() => parseDoses(new Store(), 0)).toThrow("Invalid dose limit");
    expect(() => parseDoses(parse(taken + taken.replaceAll("dose-1", "dose-2")), 1)).toThrow(
      "Health dose budget exceeded",
    );
  });
});
