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

describe("when the allergy list is only partly readable", () => {
  async function fixture(id = "a") {
    const { emptyHealthDocument, Details } = await import("../src/apps/health/lib/model");
    const { DataFactory } = await import("n3");
    const { HealthAllergy } = await import("@jeswr/solid-health");
    const store = setup();
    const doc = emptyHealthDocument();
    const path = `records/allergy-${id}.ttl`;
    const url = store.base + path;
    const iri = `${url}#it`;
    const entity = new HealthAllergy.Wrapper(iri, doc, DataFactory).mark();
    const details = new Details(iri, doc, DataFactory);
    await store.initialize();
    const write = () => store.write(path, doc, { create: true });
    return { store, doc, url, iri, entity, details, write, DataFactory, Details };
  }
  it("keeps a named allergy without verification and distinguishes a refuted one", async () => {
    const { store, entity, details, write } = await fixture();
    details.name = "Milk";
    entity.clinicalStatus = "active";
    await write();
    const list = await loadAllergies(store);
    expect(list).toMatchObject([{ name: "Milk", verification: "unconfirmed" }]);
    expect(matchAllergy(list, "milk")).toBeTruthy();
    for (const status of ["refuted", "entered-in-error"]) {
      const other = await fixture();
      other.details.name = "Milk";
      other.entity.verificationStatus = status;
      await other.write();
      expect(await loadAllergies(other.store)).toEqual([]);
    }
  });
  it.each([
    "no name",
    "invalid verification",
    "wrong date",
    "both kinds",
    "bad severity",
    "blank name",
    "bad kind",
    "bad status",
    "reserved name",
  ])("stops a misleading summary for %s", async (issue) => {
    const { store, entity, details, write, doc, iri, DataFactory } = await fixture();
    const { NoKnownAllergies } = await import("@jeswr/solid-health");
    if (issue !== "no name") details.name = "Drug";
    entity.verificationStatus = "confirmed";
    if (issue === "invalid verification") entity.verificationStatus = "guess";
    if (issue === "bad severity") entity.reactionSeverity = "major";
    if (issue === "bad kind") entity.allergyKind = "food";
    if (issue === "bad status") entity.clinicalStatus = "ended";
    if (issue === "blank name") details.name = "   ";
    if (issue === "reserved name") details.name = "No known allergies";
    if (issue === "wrong date" || issue === "both kinds") {
      const statement = new NoKnownAllergies.Wrapper(iri, doc, DataFactory).mark();
      if (issue === "both kinds") statement.statedOn = new Date("2026-02-01");
    }
    await write();
    await saveAllergy(store, "none", { ...sample, kind: "none" });
    await expect(loadAllergies(store)).rejects.toThrow(/allerg/i);
  });
  it("shows the entries it can still read but never treats an incomplete list as an absence", async () => {
    const { readAllergies } = await import("../src/apps/health/lib/data/allergies");
    const store = setup();
    await saveAllergy(store, "one", sample);
    await saveAllergy(store, "two", { ...sample, kind: "none" });
    const partial = {
      ...store,
      read: async (path: string) => {
        if (path.endsWith("-one.ttl")) throw new Error("refused");
        return store.read(path);
      },
    };
    await expect(readAllergies(partial)).resolves.toEqual({ items: [], incomplete: true });
    await saveAllergy(store, "three", { ...sample, name: "Milk" });
    await expect(readAllergies(partial)).resolves.toMatchObject({
      items: [{ name: "Milk" }],
      incomplete: true,
    });
    await expect(loadAllergies(partial)).rejects.toThrow();
    const odd = { ...store, listing: async () => [`${store.base}records/allergy-??.ttl`] };
    await expect(loadAllergies(odd)).rejects.toThrow();
    await expect(
      loadAllergies({
        ...store,
        listing: async () => {
          throw new Error("No access");
        },
      }),
    ).rejects.toThrow(/allerg/i);
    await expect(
      saveAllergy(store, "invalid", { ...sample, status: "not-a-status" }),
    ).rejects.toThrow();
  });
  it("refuses to change document kind or delete other subjects along with the allergy", async () => {
    const { store, details, entity, write, iri, doc, DataFactory, Details } = await fixture();
    details.name = "Drug";
    entity.verificationStatus = "confirmed";
    new Details(`${iri}-other`, doc, DataFactory).name = "Separate data";
    await write();
    const old = (await loadAllergies(store))[0] as Allergy;
    await expect(saveAllergy(store, "a", { ...sample, kind: "none" }, old)).rejects.toThrow();
    await expect(removeAllergy(store, old)).rejects.toThrow();
    expect((await loadAllergies(store))[0]?.name).toBe("Drug");
  });
});

it("writes no medicine from a file if its accompanying allergy cannot be saved", async () => {
  const { saveHealthFile } = await import("../src/apps/health/lib/data/fhir-import");
  const { loadRecords } = await import("../src/apps/health/lib/data/records");
  const store = setup();
  await store.initialize();
  const deny = {
    ...store,
    write: ((path, ...args) => {
      if (path.includes("allergy-")) throw new Error("Denied");
      return store.write(path, ...args);
    }) as typeof store.write,
  };
  await expect(
    saveHealthFile(
      deny,
      root,
      {
        allergies: [sample],
        readings: [],
        workouts: 0,
        doses: 0,
        unsupported: 0,
        conflictingMedicines: [],
        records: [
          {
            kind: "medications",
            id: "pill",
            draft: {
              name: sample.name,
              dose: "",
              note: "",
              date: "2026-11-01",
              frequency: "daily",
              times: ["08:00"],
              timeZone: "UTC",
            },
          },
        ],
      },
      () => {},
      new AbortController().signal,
    ),
  ).rejects.toThrow("Denied");
  expect(await loadRecords(store, "medications")).toEqual([]);
});

describe("allergy writes whose replies are lost", () => {
  const lost = new TypeError("Disconnected");
  it("checks the stored edit and its access, even on a later retry", async () => {
    const store = setup();
    await saveAllergy(store, "one", sample);
    const original = (await loadAllergies(store))[0] as Allergy;
    let confirmations = 0;
    const uncertain = {
      ...store,
      write: (async (...args) => {
        await store.write(...args);
        throw lost;
      }) as typeof store.write,
      confirm: (async (...args) => {
        confirmations++;
        await store.confirm(...args);
      }) as typeof store.confirm,
    };
    const change = { ...sample, reaction: "New wording" };
    await saveAllergy(uncertain, "one", change, original);
    expect(confirmations).toBe(1);
    await saveAllergy(uncertain, "one", change, original);
    expect(confirmations).toBe(2);
    await expect(saveAllergy(uncertain, "one", sample, original)).rejects.toMatchObject({
      status: 412,
    });
    expect(await loadAllergies(store)).toMatchObject([change]);
  });
  it("does not turn a failed edit, a newer revision or a privacy refusal into success", async () => {
    const { HealthPrivacyError } = await import("../src/apps/health/lib/model/privacy");
    const store = setup();
    await saveAllergy(store, "one", sample);
    const old = (await loadAllergies(store))[0] as Allergy;
    const change = { ...sample, note: "New note" };
    await expect(
      saveAllergy(
        {
          ...store,
          write: async () => {
            throw lost;
          },
        },
        "one",
        change,
        old,
      ),
    ).rejects.toThrow("Disconnected");
    await expect(
      saveAllergy(
        {
          ...store,
          write: async () => {
            throw new HealthPrivacyError(false, true);
          },
        },
        "one",
        sample,
        old,
      ),
    ).rejects.toBeInstanceOf(HealthPrivacyError);
    await expect(
      saveAllergy(
        {
          ...store,
          write: async () => {
            await saveAllergy(store, "one", { ...sample, note: "Newer change" }, old);
            throw lost;
          },
        },
        "one",
        change,
        old,
      ),
    ).rejects.toThrow("Disconnected");
    expect((await loadAllergies(store))[0]?.note).toBe("Newer change");
  });
  it("offers a conditional Undo when the DELETE succeeded and its reply was lost", async () => {
    const store = setup();
    await saveAllergy(store, "one", sample);
    const old = (await loadAllergies(store))[0] as Allergy;
    const uncertain = {
      ...store,
      remove: (async (...args) => {
        await store.remove(...args);
        throw lost;
      }) as typeof store.remove,
    };
    const undo = await removeAllergy(uncertain, old);
    expect(await loadAllergies(store)).toHaveLength(0);
    await undo();
    expect(await loadAllergies(store)).toMatchObject([sample]);
    await expect(
      removeAllergy(
        {
          ...store,
          remove: async () => {
            throw lost;
          },
        },
        (await loadAllergies(store))[0] as Allergy,
      ),
    ).rejects.toThrow("Disconnected");
  });
  it("retains the original for Undo if the network drops during DELETE and stays down", async () => {
    const store = setup();
    await saveAllergy(store, "one", sample);
    const old = (await loadAllergies(store))[0] as Allergy;
    let offline = false;
    const uncertain = {
      ...store,
      remove: (async (...args) => {
        await store.remove(...args);
        offline = true;
        throw lost;
      }) as typeof store.remove,
      read: (async (...args) => {
        if (offline) throw lost;
        return store.read(...args);
      }) as typeof store.read,
    };
    const error = (await removeAllergy(uncertain, old).catch((error: unknown) => error)) as {
      undo: () => Promise<void>;
    };
    expect(error.undo).toBeTypeOf("function");
    offline = false;
    await error.undo();
    expect(await loadAllergies(store)).toMatchObject([sample]);
  });
});

describe("restoring an older allergy list", () => {
  const range = { start: new Date("2026-01-01"), end: new Date("2026-02-01") };
  const options = { clock: () => range.end, uuid: () => crypto.randomUUID(), unsaved: [] };
  it("never reactivates a resolved allergy or retrieves a note that was cleared", async () => {
    const { exportHealth } = await import("../src/apps/health/lib/data/export");
    const { previewHealthFile, saveHealthFile } = await import(
      "../src/apps/health/lib/data/fhir-import"
    );
    const store = setup();
    await saveAllergy(store, "original", sample);
    const { json } = await exportHealth(store, range, options);
    const file = previewHealthFile(json);
    const restore = () => saveHealthFile(store, root, file, () => {}, new AbortController().signal);
    const old = (await loadAllergies(store))[0] as Allergy;
    await saveAllergy(store, "original", { ...sample, status: "resolved", note: "" }, old);
    expect.soft(await restore()).toMatchObject({ kept: 1, added: 0 });
    expect
      .soft(await loadAllergies(store))
      .toMatchObject([{ ...sample, status: "resolved", note: "" }]);
    const resolved = (await loadAllergies(store)).find((item) => item.id === "original") as Allergy;
    await saveAllergy(
      store,
      "original",
      { ...resolved, reaction: "Corrected description", date: "2023-05-03" },
      resolved,
    );
    expect((await restore()).added).toEqual(0);
    expect(await loadAllergies(store)).toMatchObject([
      { name: sample.name, reaction: "Corrected description", status: "resolved", note: "" },
    ]);
    const second = setup();
    await saveHealthFile(second, root, file, () => {}, new AbortController().signal);
    const saved = (await loadAllergies(second))[0] as Allergy;
    await saveAllergy(second, saved.id, { ...saved, name: "Edited" }, saved);
    const after = await exportHealth(second, range, options);
    expect(JSON.parse(after.json).entry[0].resource.id).toEqual(
      JSON.parse(json).entry[0].resource.id,
    );
    expect(
      (await saveHealthFile(second, root, file, () => {}, new AbortController().signal)).kept,
    ).toBe(1);
  });
  it("recognises a legacy file without relying on mutable severity, note and verification", async () => {
    const { serialiseFhirBundle } = await import("../src/apps/health/lib/fhir");
    const { allergyFile } = await import("../src/apps/health/lib/data/allergy-file");
    const { previewHealthFile, saveHealthFile } = await import(
      "../src/apps/health/lib/data/fhir-import"
    );
    const store = setup();
    await saveAllergy(store, "original", {
      ...sample,
      note: "",
      status: "resolved",
      severity: "",
      verification: "unconfirmed",
    });
    const json = serialiseFhirBundle(
      {
        observations: [],
        medications: [],
        conditions: [],
        allergies: [
          allergyFile(sample, 0),
          allergyFile({ ...sample, reaction: "A second reaction" }, 1),
        ],
      },
      { clock: options.clock, uuid: options.uuid },
    );
    expect(
      await saveHealthFile(
        store,
        root,
        previewHealthFile(json),
        () => {},
        new AbortController().signal,
      ),
    ).toMatchObject({ kept: 1, added: 1 });
    expect(await loadAllergies(store)).toHaveLength(2);
  });
});

describe("FHIR R4 allergy constraints", () => {
  const options = { clock: () => new Date("2026-12-01"), uuid: () => crypto.randomUUID() };
  const blank = { observations: [], medications: [], conditions: [] };
  it("does not give a caller's allergy to a different patient or read past the combined limit", async () => {
    const { buildFhirBundle, MAX_FHIR_RECORDS } = await import("../src/apps/health/lib/fhir");
    const { allergyFile } = await import("../src/apps/health/lib/data/allergy-file");
    const mine = {
      ...allergyFile(sample, 0),
      patient: { reference: "https://example.org/Patient/a" },
    };
    expect
      .soft(() =>
        buildFhirBundle(
          { ...blank, allergies: [mine] },
          { ...options, patientReference: "https://example.org/Patient/b" },
        ),
      )
      .toThrow();
    expect
      .soft(() =>
        buildFhirBundle(
          { ...blank, observations: new Array(MAX_FHIR_RECORDS), allergies: new Array(1) },
          options,
        ),
      )
      .toThrow(/Too many/);
  });
  it("requires clinical status except on an entry made in error and preserves uncertainty in old backups", async () => {
    const { buildFhirBundle, assertFhirBundle } = await import("../src/apps/health/lib/fhir");
    const { previewHealthFile } = await import("../src/apps/health/lib/data/fhir-import");
    const { allergyFile } = await import("../src/apps/health/lib/data/allergy-file");
    const value = allergyFile(sample, 0);
    const data = buildFhirBundle({ ...blank, allergies: [value] }, options);
    const copy = JSON.parse(JSON.stringify(data));
    const resource = copy.entry[0].resource;
    resource.verificationStatus.coding[0].code = "entered-in-error";
    expect.soft(() => assertFhirBundle(copy)).toThrow();
    expect.soft(previewHealthFile(JSON.stringify(copy)).allergies).toBeUndefined();
    delete resource.clinicalStatus;
    expect(assertFhirBundle(copy).entry).toHaveLength(1);
    resource.verificationStatus.coding[0].code = "confirmed";
    expect.soft(() => assertFhirBundle(copy)).toThrow();
    expect.soft(previewHealthFile(JSON.stringify(copy)).allergies?.[0]?.status).toBe("unknown");
    delete value.clinicalStatus;
    expect.soft(() => buildFhirBundle({ ...blank, allergies: [value] }, options)).toThrow();
    const presumed = allergyFile({ ...sample, verification: "presumed" }, 0);
    expect.soft(presumed.verificationStatus?.coding[0].code).toEqual("unconfirmed");
    const other = JSON.parse(JSON.stringify(data));
    other.entry[0].resource.verificationStatus.coding[0].code = "presumed";
    expect.soft(() => assertFhirBundle(other)).toThrow();
    expect(previewHealthFile(JSON.stringify(other)).allergies?.[0]?.verification).toBe("presumed");
  });
  it("keeps a reporter distinct from a verifier in the file, the record and the appointment", async () => {
    const { allergyDraft, allergyFile } = await import("../src/apps/health/lib/data/allergy-file");
    const { allergySummary } = await import("../src/apps/health/lib/data/allergies");
    const { allergyResource } = await import("../src/apps/health/lib/fhir/allergy");
    const patient = { display: "Patient not supplied" as const };
    const resource = allergyResource(
      allergyFile({ ...sample, verification: "unconfirmed", confirmedBy: "" }, 0),
      patient,
    );
    resource.asserter = { display: "Patient" };
    const draft = allergyDraft(resource) as AllergyDraft;
    expect.soft(draft).toMatchObject({ reportedBy: "Patient", confirmedBy: "" });
    expect.soft(allergySummary(draft)).not.toContain("Confirmed by Patient");
    expect.soft(allergySummary(draft)).toContain("Reported by Patient");
    const store = setup();
    await saveAllergy(store, "one", draft);
    const original = (await loadAllergies(store))[0] as Allergy;
    expect.soft(original).toMatchObject({ reportedBy: "Patient", verification: "unconfirmed" });
    const updated = { ...original, confirmedBy: "Clinic", verification: "confirmed" };
    await saveAllergy(store, "one", updated, original);
    const file = allergyFile((await loadAllergies(store))[0] as Allergy, 0);
    expect.soft(file.asserter?.display).toBe("Patient");
    expect(allergyDraft(allergyResource(file, patient))).toMatchObject({
      reportedBy: "Patient",
      confirmedBy: "Clinic",
    });
  });
});

it("names the record to review when an unknown clinical status prevents export", async () => {
  const { exportHealth } = await import("../src/apps/health/lib/data/export");
  const store = setup();
  await saveAllergy(store, "one", { ...sample, status: "unknown" });
  const end = new Date("2026-11-10");
  await expect(
    exportHealth(
      store,
      { start: new Date("2026-01-02"), end },
      { clock: () => end, uuid: () => crypto.randomUUID(), unsaved: [] },
    ),
  ).rejects.toThrow(/status.*Example/i);
});
