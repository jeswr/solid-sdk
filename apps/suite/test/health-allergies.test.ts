// AUTHORED-BY GPT-6.3 Astra
import { describe, expect, it } from "vitest";
import {
  type Allergy,
  type AllergyDraft,
  loadAllergies,
  matchAllergy,
  removeAllergy,
  saveAllergy,
} from "../src/apps/health/lib/data/allergies";
import { createHealthDataStore } from "../src/apps/health/lib/data/store";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const root = "https://clinical.example/";
const setup = () => createHealthDataStore(createDemoPod({ root }).fetch, root, `${root}me`);
const sample: AllergyDraft = {
  name: "Example",
  kind: "intolerance",
  reaction: "Nausea",
  severity: "moderate",
  date: "2024-02-29",
  confirmedBy: "Clinic",
  status: "active",
  verification: "confirmed",
  note: "Original",
};
describe("private allergy records", () => {
  it("round trips, warns only for plain active matches and refuses stale edits and deletion", async () => {
    const store = setup();
    await store.initialize();
    expect(await loadAllergies(store)).toEqual([]);
    await saveAllergy(store, "one", sample);
    const before = await loadAllergies(store);
    expect(before).toMatchObject([sample]);
    expect(matchAllergy(before, "  EXAMPLE  ")).toBeTruthy();
    expect(matchAllergy(before, "Other example")).toBeFalsy();
    const old = before[0] as Allergy;
    await saveAllergy(store, "one", { ...sample, status: "resolved" }, old);
    expect(matchAllergy(await loadAllergies(store), "Example")).toBeFalsy();
    await expect(saveAllergy(store, "one", sample, old)).rejects.toThrow();
    await expect(removeAllergy(store, old)).rejects.toThrow();
    const undo = await removeAllergy(store, (await loadAllergies(store))[0] as Allergy);
    expect(await loadAllergies(store)).toEqual([]);
    await undo();
    expect(await loadAllergies(store)).toMatchObject([{ ...sample, status: "resolved" }]);
  });
  it("keeps a dated statement separate and never overwrites another edit on Undo", async () => {
    const store = setup();
    await saveAllergy(store, "none", { ...sample, kind: "none", date: "2026-01-01" });
    const [statement] = await loadAllergies(store);
    expect(statement).toMatchObject({
      name: "No known allergies",
      kind: "none",
      date: "2026-01-01",
    });
    const undo = await removeAllergy(store, statement as Allergy);
    await saveAllergy(store, "none", sample);
    await expect(undo()).rejects.toThrow();
    expect(await loadAllergies(store)).toMatchObject([sample]);
  });
});

it("puts allergy details in the appointment and restores a FHIR file once, excluding refutations", async () => {
  const { appointment, loadAppointment } = await import("../src/apps/health/lib/data/appointment");
  const { exportHealth } = await import("../src/apps/health/lib/data/export");
  const { previewHealthFile, saveHealthFile } = await import(
    "../src/apps/health/lib/data/fhir-import"
  );
  const store = setup(),
    other = setup(),
    range = { start: new Date("2026-11-01"), end: new Date("2026-11-11") };
  await saveAllergy(store, "test", sample);
  const visit = await loadAppointment(store, range);
  expect(visit.allergies).toMatchObject([sample]);
  expect(appointment(visit, range, range.end).allergies).toMatchObject([sample]);
  const { json } = await exportHealth(store, range, {
    clock: () => range.end,
    uuid: () => crypto.randomUUID(),
    unsaved: [],
  });
  const file = JSON.parse(json);
  const resource = file.entry[0].resource;
  expect(resource.resourceType).toBe("AllergyIntolerance");
  const save = () =>
    saveHealthFile(other, root, previewHealthFile(json), () => {}, new AbortController().signal);
  expect((await save()).added).toBe(1);
  expect((await save()).kept).toBe(1);
  expect(await loadAllergies(other)).toMatchObject([sample]);
  for (const status of ["refuted", "entered-in-error"]) {
    resource.verificationStatus.coding[0].code = status;
    expect(previewHealthFile(JSON.stringify(file)).allergies ?? []).toEqual([]);
  }
});

it("validates allergy addresses and works with optional details", async () => {
  const { allergyText, allergyIn, blankAllergy } = await import(
    "../src/apps/health/lib/data/allergies"
  );
  const { emptyHealthDocument, Details } = await import("../src/apps/health/lib/model");
  const { DataFactory } = await import("n3");
  const { HealthAllergy } = await import("@jeswr/solid-health");
  const store = setup();
  await expect(saveAllergy(store, "../other", sample)).rejects.toThrow();
  await expect(saveAllergy(store, "blank", blankAllergy)).rejects.toThrow();
  await expect(saveAllergy(store, "bad", { ...sample, date: "2025-02-29" })).rejects.toThrow();
  await saveAllergy(store, "a", { ...blankAllergy, name: "A" });
  await saveAllergy(store, "b", { ...sample, name: "B", kind: "allergy", date: "" });
  const list = await loadAllergies(store);
  expect(list.map((x) => allergyText(x))).toEqual([
    "A · kind not sure · active",
    "B · allergy · active · Nausea · moderate · Confirmed by Clinic",
  ]);
  expect(allergyText(sample, true)).toContain("Original");
  const doc = emptyHealthDocument();
  const url = `${root}records/allergy-record.ttl`;
  expect(allergyIn(`${root}workouts/route.gpx`, doc)).toBeUndefined();
  expect(allergyText({ ...sample, kind: "none" })).toBe("No known allergies · stated 2024-02-29");
  expect(allergyIn(url, doc)).toBeUndefined();
  const entity = new HealthAllergy.Wrapper(`${url}#it`, doc, DataFactory).mark();
  expect(allergyIn(url, doc)).toBeUndefined();
  new Details(`${url}#it`, doc, DataFactory).name = "Example";
  entity.verificationStatus = "refuted";
  expect(allergyIn(url, doc)).toBeUndefined();
  entity.verificationStatus = "presumed";
  expect(allergyIn(url, doc)).toMatchObject({
    name: "Example",
    status: "unknown",
    note: "",
    reaction: "",
    severity: "",
    confirmedBy: "",
  });
});

it("keeps dates, unknowns and partial allergy details distinct in exchange files", async () => {
  const { allergyDraft, allergyFile } = await import("../src/apps/health/lib/data/allergy-file");
  const { blankAllergy, noneName } = await import("../src/apps/health/lib/data/allergies");
  const { allergyResource } = await import("../src/apps/health/lib/fhir/allergy");
  const patient = { display: "Patient not supplied" as const };
  for (const item of [
    { ...blankAllergy, kind: "none" as const, name: noneName, date: "2026-01-01" },
    { ...blankAllergy, name: "Food", status: "unknown" },
    { ...blankAllergy, name: "Drug", kind: "allergy" as const, severity: "mild" },
    { ...blankAllergy, name: "Dust", reaction: "Sneezes" },
  ]) {
    const resource = allergyResource(allergyFile(item, 0), patient);
    expect(allergyDraft(resource)).toEqual(item);
    if (item.kind === "none") {
      delete resource.recordedDate;
      expect(allergyDraft(resource)).toBeUndefined();
    }
  }
  expect(
    allergyDraft({
      patient,
      id: "one",
      resourceType: "AllergyIntolerance",
      code: { text: "Dust" },
    }),
  ).toMatchObject({ verification: "unconfirmed", status: "unknown" });
});

it("restores two different reactions to the same substance on the same day without overwriting edits", async () => {
  const { saveHealthFile } = await import("../src/apps/health/lib/data/fhir-import");
  const store = setup();
  await store.initialize();
  const save = () =>
    saveHealthFile(
      store,
      root,
      {
        allergies: [sample, { ...sample, reaction: "Different reaction" }],
        records: [],
        readings: [],
        conflictingMedicines: [],
        workouts: 0,
        doses: 0,
        unsupported: 0,
      },
      () => {},
      new AbortController().signal,
    );
  expect((await save()).added).toBe(2);
  const first = (await loadAllergies(store))[0] as Allergy;
  await saveAllergy(store, first.id, { ...first, note: "Updated" }, first);
  expect((await save()).kept).toBe(2);
  expect((await loadAllergies(store)).map((item) => item.note)).toContain("Updated");
});

it("orders allergy exports with a first date, a statement date or neither, and handles missing verification", async () => {
  const { allergyResource } = await import("../src/apps/health/lib/fhir/allergy");
  const { allergyDraft, allergyFile } = await import("../src/apps/health/lib/data/allergy-file");
  const { blankAllergy, noneName } = await import("../src/apps/health/lib/data/allergies");
  const { serialiseFhirBundle } = await import("../src/apps/health/lib/fhir");
  const missing = allergyFile({ ...blankAllergy, name: "Food" }, 0);
  delete missing.verificationStatus;
  const person = { display: "Patient not supplied" as const };
  expect(allergyDraft(allergyResource(missing, person))?.verification).toBe("unconfirmed");
  const json = serialiseFhirBundle(
    {
      observations: [],
      conditions: [],
      medications: [],
      allergies: [
        allergyFile(sample, 1),
        missing,
        allergyFile({ ...blankAllergy, name: noneName, kind: "none", date: "2020-01-01" }, 2),
      ],
    },
    { clock: () => new Date(), uuid: () => crypto.randomUUID() },
  );
  expect(JSON.parse(json).entry).toHaveLength(3);
});

describe("what can be presented as current allergy information", () => {
  const absence = { ...sample, kind: "none" as const, name: "No known allergies" };
  const range = { start: new Date("2026-11-01"), end: new Date("2026-11-11") };
  it("retains dated history but only shares the latest statement, or the actual records if any", async () => {
    const { appointment, loadAppointment } = await import(
      "../src/apps/health/lib/data/appointment"
    );
    const { exportHealth } = await import("../src/apps/health/lib/data/export");
    const store = setup();
    const download = (includeAllergyNotes: boolean) =>
      exportHealth(store, range, {
        clock: () => range.end,
        uuid: () => crypto.randomUUID(),
        unsaved: [],
        includeAllergyNotes,
      });
    await saveAllergy(store, "statement", absence);
    await saveAllergy(store, "earlier", { ...absence, date: "2022-09-12" });
    const earlier = await loadAppointment(store, range);
    expect.soft(earlier.allergies?.map((x) => x.date)).toEqual([absence.date]);
    const only = await download(false);
    expect.soft(only.counts.allergies).toEqual(1);
    expect.soft(only.json).toContain('"unconfirmed"');
    await saveAllergy(store, "one", sample);
    const data = await loadAppointment(store, range);
    expect.soft(data.allergies).toMatchObject([sample]);
    expect
      .soft(
        appointment({ ...data, allergies: await loadAllergies(store) }, range, range.end).allergies,
      )
      .toMatchObject([sample]);
    const file = await download(false);
    expect.soft(file.json).not.toContain(absence.name);
    expect.soft(file.json).not.toContain(sample.note);
    expect.soft(file.json).toContain(sample.reaction);
    expect.soft((await download(true)).json).toContain(sample.note);
    expect(await loadAllergies(store)).toHaveLength(3);
  });

  it("keeps an imported absence out of a mixed preview or a pod that already lists an allergy", async () => {
    const { allergyFile } = await import("../src/apps/health/lib/data/allergy-file");
    const { serialiseFhirBundle } = await import("../src/apps/health/lib/fhir");
    const { previewHealthFile, saveHealthFile } = await import(
      "../src/apps/health/lib/data/fhir-import"
    );
    const file = (list: AllergyDraft[]) =>
      previewHealthFile(
        serialiseFhirBundle(
          {
            observations: [],
            conditions: [],
            medications: [],
            allergies: list.map(allergyFile),
          },
          { clock: () => range.end, uuid: () => crypto.randomUUID() },
        ),
      );
    const combined = file([absence, sample]);
    expect.soft(combined.allergies).toEqual([sample]);
    expect.soft(combined.unsupported).toBe(1);
    const store = setup();
    await saveAllergy(store, "one", sample);
    const saved = await saveHealthFile(
      store,
      root,
      file([absence]),
      () => {},
      new AbortController().signal,
    );
    expect.soft(saved).toMatchObject({ added: 0, kept: 1 });
    expect(await loadAllergies(store)).toMatchObject([sample]);
  });

  it("does not recognise a reaction or an unverified free-text name as a statement", async () => {
    const { allergyFile, allergyDraft } = await import("../src/apps/health/lib/data/allergy-file");
    const { allergyResource } = await import("../src/apps/health/lib/fhir/allergy");
    const store = setup();
    await expect(
      saveAllergy(store, "fake", { ...sample, name: "   NO KNOWN allergies " }),
    ).rejects.toThrow();
    const patient = { display: "Patient not supplied" as const };
    const statement = allergyResource(allergyFile(absence, 0), patient);
    expect(allergyDraft({ ...statement, type: "allergy" })).toBeUndefined();
    expect(allergyDraft({ ...statement, note: [{ text: "Follow up" }] })).toBeUndefined();
    delete statement.verificationStatus;
    expect(allergyDraft(statement)).toBeUndefined();
    const literal = { ...sample, reaction: "Reaction not recorded" };
    expect(allergyDraft(allergyResource(allergyFile(literal, 0), patient))).toEqual(literal);
  });
});
