// AUTHORED-BY Claude Opus 5.6
/** Health's files as Ask reads them: the demo's own, then the kinds of record that it has none of. */
import { answerQuestion, type PodItem } from "@jeswr/pod-ask";
import { NS } from "@jeswr/suite-vocab";
import { DataFactory, Parser, Store, Writer } from "n3";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { fillDemoSamples } from "../../src/apps/ask/lib/demo-samples";
import { podItems } from "../../src/apps/ask/lib/items";
import { readPodItems } from "../../src/apps/ask/lib/pod-items";
import { logDoses } from "../../src/apps/health/lib/data/doses";
import {
  type ClinicalKind,
  loadRecords,
  type RecordDraft,
  saveRecord,
} from "../../src/apps/health/lib/data/records";
import { createHealthDataStore } from "../../src/apps/health/lib/data/store";
import { saveUnits } from "../../src/apps/health/lib/data/unit-settings";
import { emptyHealthDocument } from "../../src/apps/health/lib/model/io";
import { addMeasurement, type MetricKind } from "../../src/apps/health/lib/model/metrics";
import { DEMO_ROOT, DEMO_WEBID } from "../../src/lib/demo-pod/constants";
import { createDemoPod } from "../../src/lib/demo-pod/pod";
import type { PodSession } from "../../src/lib/session/pod-session";

// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
const now = new Date("2026-12-23T12:00:00Z");
const timeZone = "Europe/London";
const sessionOver = async (mode: PodSession["mode"] = "demo") => {
  const pod = createDemoPod({ root: DEMO_ROOT, seed: [] });
  return {
    mode,
    webId: DEMO_WEBID,
    storageUrl: DEMO_ROOT,
    fetch: vi.fn(pod.fetch),
  } as unknown as PodSession;
};
const itemsOf = async (session: PodSession) =>
  (
    await readPodItems(session, { signal: new AbortController().signal, now, timeZone })
  ).items.filter(({ kind }) => kind === "health");
const facts = (item: PodItem | undefined) =>
  Object.fromEntries((item?.facts ?? []).map(({ label, value }) => [label, value]));

describe("the demo pod", () => {
  let items: readonly PodItem[];
  beforeAll(async () => {
    vi.useFakeTimers({ now, toFake: ["Date"] });
    const session = await sessionOver();
    await fillDemoSamples(session);
    items = await itemsOf(session);
    vi.useRealTimers();
  }, 120_000);
  const ask = (question: string) =>
    answerQuestion(question, items, { now, timeZone, owner: "Alice Wilder" });

  it.each([
    ["What medication do I take?", "Health has four current medications: "],
    ["What conditions do I have?", "Health has two conditions: Low iron"],
    ["What is my latest weight?", "kg today, Wednesday 23 December"],
    ["How did I sleep last night?", "You slept "],
    ["What was my last run?", "Your last run was “"],
    ["When was my last tetanus jab?", "Tetanus booster"],
    ["What's my blood pressure?", " mmHg on "],
  ])("answers %s", (question, part) => {
    const answer = ask(question);
    expect(answer.text).toContain(part);
    expect(answer.unchecked).toBeUndefined();
  });
  it("quotes the previous day's step total and makes no judgement about a reading", () => {
    const lastNight = ask("How many steps did I take last night?");
    expect(lastNight.text).toContain("Tuesday 22 December");
    expect(lastNight.text).toContain("only by the day");
    expect(lastNight.sources[0]?.title).toBe("Steps");
    const judgement = ask("Is my blood pressure ok?");
    expect(judgement.unchecked).toEqual(["ok"]);
    expect(judgement.text).not.toMatch(/^(?:Yes|No)\b/u);
  });
  it("gives each thing its own page in Health, and each thing measured one item", () => {
    for (const { href } of items) expect(href).toMatch(/^\/health\//);
    expect(items.filter(({ readings }) => readings).map(({ title }) => title)).toEqual([
      "Steps",
      "Heart rate",
      "Sleep",
      "Weight",
      "Blood pressure",
    ]);
    const pressure = items.find(({ title }) => title === "Blood pressure")?.readings;
    expect(pressure?.values.at(-1)?.second).toBeGreaterThan(40);
    // One total for a day, however many times it was counted.
    const steps = items.find(({ title }) => title === "Steps")?.readings?.values ?? [];
    expect(new Set(steps.map(({ at }) => at)).size).toBe(steps.length);
    expect(items.find(({ title }) => title === "Iron")?.doses?.length).toBeGreaterThan(5);
  });
});

describe("filling the demo's part of Health", () => {
  it("leaves a real pod alone", async () => {
    const session = await sessionOver("extension");
    await fillDemoSamples(session);
    expect(session.fetch).not.toHaveBeenCalled();
  });
  it("lets everything else be answered when Health can't be filled", async () => {
    const session = await sessionOver();
    vi.mocked(session.fetch).mockRejectedValue(new Error("offline"));
    await expect(fillDemoSamples(session)).resolves.toBeUndefined();
  });
});

describe("records that the demo has none of", () => {
  const draft: RecordDraft = {
    name: "Tablet",
    note: "",
    dose: "",
    date: "2026-12-01",
    endDate: "",
    frequency: "daily",
    times: ["08:00"],
    timeZone,
  };
  const saved = async (kind: ClinicalKind, change: Partial<RecordDraft>) => {
    const session = await sessionOver();
    const store = createHealthDataStore(session.fetch, session.storageUrl, session.webId);
    await store.initialize();
    await saveRecord(
      store,
      DEMO_WEBID,
      kind,
      "one",
      { ...draft, ...change },
      { create: true },
      now,
    );
    const items = await itemsOf(session);
    expect(items).toHaveLength(1);
    return items[0] as PodItem;
  };
  it("says when a medicine is taken, on the clock it was written for", async () => {
    const twice = await saved("medications", { times: ["20:00", "08:00"] });
    // Nobody has marked a dose, so nothing is said about the days before today.
    expect(twice.schedule?.slice(0, 3)).toEqual([
      { at: "2026-12-23T08:00:00.000Z", state: "due" },
      { at: "2026-12-23T20:00:00.000Z", state: "later" },
      { at: "2026-12-24T08:00:00.000Z", state: "later" },
    ]);
    expect(facts(twice)).toMatchObject({
      type: "medication",
      repeats: "every day",
      times: "08:00, 20:00",
      started: "2026-12-01",
    });
    const abroad = facts(await saved("medications", { timeZone: "Asia/Tokyo" }));
    expect(abroad).toMatchObject({ repeats: "every day at 08:00 (Asia/Tokyo time)" });
    expect(abroad).not.toHaveProperty("times");
  });
  it("uses exact dates for medicine calendars", async () => {
    const item = await saved("medications", { frequency: "weekdays", weekdays: [1, 5] });
    expect(facts(item).repeats).toBe("Mon and Fri");
    expect(item.schedule?.[0]?.at).toBe("2026-12-25T08:00:00.000Z");
    const sparse = await saved("medications", { frequency: "weeks", interval: 6 });
    expect(sparse.schedule?.[0]?.at).toBe("2027-01-12T08:00:00.000Z");
    const ended = await saved("medications", {
      frequency: "weeks",
      interval: 6,
      endDate: "2027-01-01",
    });
    expect(ended.schedule ?? []).toEqual([]);
  });
  it("chooses the first real dose including a prescription starting tomorrow in Auckland", async () => {
    const session = await sessionOver();
    const store = createHealthDataStore(session.fetch, session.storageUrl, session.webId);
    const ahead = {
      ...draft,
      name: "Zinc",
      frequency: "days" as const,
      interval: 2,
      date: "2026-12-24",
      times: ["07:00"],
      timeZone: "Pacific/Auckland",
    };
    const local = { ...draft, name: "Iron", date: "2026-12-27", frequency: "monthly" as const };
    await saveRecord(store, DEMO_WEBID, "medications", "zinc", ahead, { create: true }, now);
    await saveRecord(store, DEMO_WEBID, "medications", "iron", local, { create: true }, now);
    const items = await itemsOf(session);
    const ask = (q: string) => answerQuestion(q, items, { now, timeZone, owner: "Alice" }).text;
    expect.soft(ask("What's my next dose?")).toMatch(/^Your next dose is Zinc, today, .* at 18:00/);
    expect.soft(ask("What tablets are due today?")).toContain("Zinc at 18:00");
    expect(ask("When is my next Zinc dose?")).toContain("18:00");
  });
  it("does not suggest a sparse future dose already taken before the short forecast ends", async () => {
    const session = await sessionOver();
    const store = createHealthDataStore(session.fetch, session.storageUrl, session.webId);
    const planned = { ...draft, name: "Zinc", frequency: "weeks" as const, interval: 6 };
    const statement = await saveRecord(
      store,
      DEMO_WEBID,
      "medications",
      "zinc",
      planned,
      { create: true },
      now,
    );
    await logDoses(store, DEMO_WEBID, [
      {
        id: "marked",
        statement,
        scheduledAt: new Date("2027-01-12T08:00Z"),
        at: now,
        outcome: "taken",
      },
    ]);
    const [item] = await itemsOf(session);
    expect(item?.schedule?.find((slot) => slot.state === "later")?.at).toBe(
      "2027-02-23T08:00:00.000Z",
    );
  });
  it("names the day of a weekly medicine, and says as needed", async () => {
    // 1 December 2026 is a Tuesday.
    expect(facts(await saved("medications", { frequency: "weekly" }))).toMatchObject({
      repeats: "every Tuesday",
    });
    const needed = facts(await saved("medications", { frequency: "none" }));
    expect(needed).toMatchObject({ repeats: "as needed" });
  });
  it("has nothing due of a medicine that has ended", async () => {
    const over = await saved("medications", { endDate: "2026-12-10" });
    expect(facts(over)).toMatchObject({ ends: "2026-12-10" });
    expect(over.schedule ?? []).toEqual([]);
  });
  it("counts doses from the first that was marked, and one taken early for its own time", async () => {
    const session = await sessionOver();
    const store = createHealthDataStore(session.fetch, session.storageUrl, session.webId);
    await store.initialize();
    const change = { ...draft, times: ["08:00", "20:00"] };
    await saveRecord(store, DEMO_WEBID, "medications", "one", change, { create: true }, now);
    const [record] = await loadRecords(store, "medications");
    if (!record) throw new Error("The record was not saved");
    await logDoses(store, DEMO_WEBID, [
      {
        id: "a",
        statement: record.iri,
        outcome: "taken",
        scheduledAt: new Date("2026-12-22T08:00:00Z"),
        at: new Date("2026-12-22T08:05:00Z"),
      },
      {
        id: "b",
        statement: record.iri,
        outcome: "taken",
        scheduledAt: new Date("2026-12-23T20:00:00Z"),
        at: new Date("2026-12-23T11:00:00Z"),
      },
    ]);
    const [item] = await itemsOf(session);
    expect(item?.schedule?.slice(0, 5).map(({ state }) => state)).toEqual([
      "taken",
      "missed",
      "due",
      "taken",
      "later",
    ]);
    expect(item?.doses?.[1]).toEqual({
      at: "2026-12-23T11:00:00.000Z",
      taken: true,
      due: "2026-12-23T20:00:00.000Z",
    });
  });
  it("says nothing about the days before a schedule was changed", async () => {
    const session = await sessionOver();
    const store = createHealthDataStore(session.fetch, session.storageUrl, session.webId);
    await store.initialize();
    await saveRecord(store, DEMO_WEBID, "medications", "one", draft, { create: true }, now);
    const [record] = await loadRecords(store, "medications");
    if (!record) throw new Error("The record was not saved");
    const [scheduledAt, at] = [
      new Date("2026-12-10T08:00:00Z"),
      new Date("2026-12-10T08:05:00Z"),
    ] as const;
    await logDoses(store, DEMO_WEBID, [
      { id: "a", statement: record.iri, outcome: "taken", scheduledAt, at },
    ]);
    const changed = new Date("2026-12-22T07:00:00Z");
    const twice = { ...draft, times: ["08:00", "20:00"] };
    const etag = { etag: record.etag as string };
    await saveRecord(store, DEMO_WEBID, "medications", "one", twice, etag, changed);
    const [item] = await itemsOf(session);
    expect(item?.schedule?.[0]).toEqual({ at: "2026-12-22T08:00:00.000Z", state: "missed" });
  });
  it("dates a condition by when it began", async () => {
    const item = await saved("conditions", { name: "Hay fever", note: "In May." });
    expect(item).toMatchObject({ title: "Hay fever", date: "2026-12-01", text: "In May." });
    expect(facts(item)).toEqual({ type: "condition" });
  });
});

describe("what other apps wrote", () => {
  const read = (turtle: string) => {
    const url = `${DEMO_ROOT}health/other.ttl`;
    return podItems(
      [{ url, dataset: new Store(new Parser({ baseIRI: url }).parse(turtle)) }],
      { storageUrl: DEMO_ROOT, webId: DEMO_WEBID, name: "Alice Wilder" },
      { now, timeZone },
    );
  };
  const prefixes = `@prefix schema: <${NS.SCHEMA}>. @prefix health: <${NS.HEALTH}>. @prefix xsd: <${NS.XSD}>.`;
  it("reads a workout that says nothing but that it took place", async () => {
    const [item, ...rest] = await read(`${prefixes} <#it> a schema:ExerciseAction.`);
    expect(rest).toEqual([]);
    expect(item).toMatchObject({ kind: "health", title: "Workout", effort: {} });
  });
  it("reads a repeat that Health can't follow, and a weekly one with no date", async () => {
    const [odd] = await read(
      `${prefixes} <#it> a health:MedicationStatement; schema:name "Cream"; schema:repeatFrequency "P2D".`,
    );
    expect(facts(odd)).toMatchObject({ repeats: "on a schedule of its own" });
    const [weekly] = await read(
      `${prefixes} <#it> a health:MedicationStatement; schema:name "Cream"; schema:repeatFrequency "P1W"; schema:scheduleTimezone "Europe/London".`,
    );
    expect(facts(weekly)).toMatchObject({ repeats: "every week" });
  });
  it("answers from the other files when Health can't read one at all", async () => {
    const files = ["one", "two"].map((name) => {
      const url = `${DEMO_ROOT}health/${name}.ttl`;
      const document = emptyHealthDocument();
      addMeasurement(document, {
        iri: `${url}#it`,
        kind: "weight",
        value: 70,
        at: now,
        source: "Scales",
      });
      return { url, dataset: new Store([...document]) };
    });
    const [broken] = files;
    // An address where there should be a number.
    for (const quad of broken?.dataset.getQuads(null, null, null, null) ?? [])
      if (quad.object.value === "70") {
        broken?.dataset.removeQuad(quad);
        broken?.dataset.addQuad(quad.subject, quad.predicate, DataFactory.namedNode("urn:x"));
      }
    const items = await podItems(
      files,
      { storageUrl: DEMO_ROOT, webId: DEMO_WEBID, name: "Alice Wilder" },
      { now, timeZone },
    );
    expect(items[0]?.readings?.values).toHaveLength(1);
  });
  it("leaves out only what it can't read", async () => {
    const url = `${DEMO_ROOT}health/other.ttl`;
    const document = emptyHealthDocument();
    for (const kind of ["weight", "heartRate"] as const)
      addMeasurement(document, {
        iri: `${url}#${kind}`,
        kind,
        value: 70,
        at: now,
        source: "Scales",
      });
    // One weight in another unit hides only itself.
    addMeasurement(document, {
      iri: `${url}#other-weight`,
      kind: "weight",
      value: 71,
      at: now,
      source: "Scales",
    });
    // Two at one moment keep one order.
    for (const name of ["b", "a"])
      addMeasurement(document, {
        iri: `${url}#${name}`,
        kind: "heartRate",
        value: name === "a" ? 60 : 80,
        at: new Date(+now + 1000),
        source: "Watch",
      });
    const dataset = new Store([...document]);
    // Health shows no weight that has no unit, and neither does Ask.
    for (const quad of dataset.getQuads(`${url}#weight`, null, null, null))
      if (quad.object.value.startsWith(NS.UNIT)) dataset.removeQuad(quad);
    const items = await podItems(
      [{ url, dataset }],
      { storageUrl: DEMO_ROOT, webId: DEMO_WEBID, name: "Alice Wilder" },
      { now, timeZone },
    );
    expect(items.map(({ title }) => title)).toEqual(["Heart rate", "Weight"]);
    expect(items[1]?.readings?.values.map(({ value }) => value)).toEqual([71]);
    expect(items[0]?.readings?.values.map(({ value }) => value)).toEqual([70, 60, 80]);
  });
});

describe("what a phone and a watch both recorded", () => {
  const url = `${DEMO_ROOT}health/two.ttl`;
  const owner = { storageUrl: DEMO_ROOT, webId: DEMO_WEBID, name: "Alice Wilder" };
  it("counts the steps and the sleep of a day from one of them, as Health does", async () => {
    // Both were added up, so 8,000 steps read as 15,500.
    const document = emptyHealthDocument();
    const add = (kind: MetricKind, source: string, value: number, at: string) =>
      addMeasurement(document, {
        iri: `${url}#${kind}-${source}-${at.slice(11, 13)}`,
        kind,
        value,
        at: new Date(at),
        source,
      });
    add("steps", "Watch", 5000, "2026-12-22T09:00:00Z");
    add("steps", "Watch", 3000, "2026-12-22T17:00:00Z");
    add("steps", "Phone", 7500, "2026-12-22T12:00:00Z");
    add("sleep", "Watch", 7 * 3600, "2026-12-21T23:00:00Z");
    add("sleep", "Phone", 8 * 3600, "2026-12-21T22:30:00Z");
    const items = await podItems([{ url, dataset: new Store([...document]) }], owner, {
      now,
      timeZone,
    });
    const said = (question: string) => answerQuestion(question, items, { now, timeZone }).text;
    expect(said("How many steps did I take yesterday?")).toContain("8,000 steps");
    expect(said("How long did I sleep on Tuesday?")).toContain("8 hours");
  });
  it("counts a run once", async () => {
    const run = (name: string, start: string, metres: number) =>
      `<#${name}> a schema:ExerciseAction; schema:exerciseType "Running"; schema:startTime "${start}"^^xsd:dateTime; schema:endTime "2026-12-22T08:30:00Z"^^xsd:dateTime; schema:distance [ schema:value ${metres}; schema:unitCode "MTR" ].`;
    const turtle = `@prefix schema: <${NS.SCHEMA}>. @prefix xsd: <${NS.XSD}>. ${run("watch", "2026-12-22T08:00:00Z", 5000)} ${run("phone", "2026-12-22T08:01:00Z", 5100)}`;
    const dataset = new Store(new Parser({ baseIRI: url }).parse(turtle));
    const items = await podItems([{ url, dataset }], owner, { now, timeZone });
    expect(items).toHaveLength(1);
  });
});

describe("the units chosen in Health", () => {
  it("are the ones that Ask answers in", async () => {
    const session = await sessionOver();
    const store = createHealthDataStore(session.fetch, session.storageUrl, session.webId);
    await store.initialize();
    const file = `${DEMO_ROOT}health/kept.ttl`;
    const document = emptyHealthDocument();
    const kept = { weight: 70, temperature: 37.5, glucose: 5, height: 172.72 } as const;
    for (const [kind, value] of Object.entries(kept))
      addMeasurement(document, {
        iri: `${file}#${kind}`,
        kind: kind as MetricKind,
        value,
        at: now,
        source: "Own",
      });
    const body = new Writer().quadsToString([...document]);
    const headers = { "content-type": "text/turtle" };
    expect((await session.fetch(file, { method: "PUT", headers, body })).ok).toBe(true);
    const said = async (question: string) =>
      answerQuestion(question, await itemsOf(session), { now, timeZone }).text;
    expect(await said("How much do I weigh?")).toContain("70 kg");
    expect(await said("What is my temperature?")).toContain("37.5 °C");
    await saveUnits(store, { weight: "st", temperature: "[degF]", glucose: "mg/dL" });
    expect(await said("How much do I weigh?")).toContain("11 st 0.3 lb");
    expect(await said("What is my temperature?")).toContain("99.5 °F");
    expect(await said("What is my blood sugar?")).toContain("90 mg/dL");
    expect(await said("How tall am I?")).toContain("5 ft 8 in");
  });
});

it("reads the person's own allergy records and dated statements", async () => {
  const { saveAllergy, blankAllergy } = await import("../../src/apps/health/lib/data/allergies");
  const session = await sessionOver();
  const store = createHealthDataStore(session.fetch, session.storageUrl, session.webId);
  await saveAllergy(store, "one", { ...blankAllergy, name: "Milk", reaction: "Itching" });
  await saveAllergy(store, "two", { ...blankAllergy, kind: "none", date: "2024-02-29" });
  const list = await itemsOf(session);
  expect(list.map((item) => item.title).sort()).toEqual(["Milk", "No known allergies"]);
  expect(list.find((item) => item.title === "Milk")?.text).toContain("Itching");
});

it("marks superseded statements as history and keeps private allergy notes in Health", async () => {
  const { saveAllergy, blankAllergy } = await import("../../src/apps/health/lib/data/allergies");
  const session = await sessionOver();
  const store = createHealthDataStore(session.fetch, session.storageUrl, session.webId);
  await saveAllergy(store, "two", { ...blankAllergy, kind: "none", date: "2024-02-29" });
  expect(facts((await itemsOf(session))[0]).status).toBe("stated");
  await saveAllergy(store, "one", {
    ...blankAllergy,
    name: "Milk",
    reaction: "Itching",
    note: "Only for me",
  });
  const list = await itemsOf(session);
  expect(facts(list.find((item) => item.title === "No known allergies")).status).toBe("historical");
  expect(list.find((item) => item.title === "Milk")?.text).toContain("unconfirmed");
  expect(JSON.stringify(list)).not.toContain("Only for me");
});

it("answers an allergy question with the recorded reaction even alongside a condition and old statement", async () => {
  const { saveAllergy, blankAllergy } = await import("../../src/apps/health/lib/data/allergies");
  const session = await sessionOver();
  const store = createHealthDataStore(session.fetch, session.storageUrl, session.webId);
  await saveAllergy(store, "none", { ...blankAllergy, kind: "none", date: "2024-02-29" });
  await saveAllergy(store, "pen", {
    ...blankAllergy,
    name: "Penicillin",
    kind: "allergy",
    reaction: "Hives",
    note: "Private notes",
  });
  await saveRecord(
    store,
    session.webId,
    "conditions",
    "condition",
    {
      name: "My condition",
      dose: "",
      note: "",
      date: "2025-01-02",
      frequency: "none",
      times: ["08:00"],
      timeZone,
    },
    { create: true },
    now,
  );
  const answer = answerQuestion("What are my allergies?", await itemsOf(session), {
    now,
    timeZone,
    owner: "Alice Wilder",
  });
  expect(answer.text).toContain("Penicillin");
  expect(answer.text).toContain("Hives");
  expect(answer.text).not.toMatch(/Private notes|No known allergies|no list of allergies/i);
});

it("never sends allergy notes through the generic named-resource reader, including refutations", async () => {
  const { saveAllergy, blankAllergy } = await import("../../src/apps/health/lib/data/allergies");
  const { HealthAllergy } = await import("@jeswr/solid-health");
  const session = await sessionOver();
  const store = createHealthDataStore(session.fetch, session.storageUrl, session.webId);
  await saveAllergy(store, "active", {
    ...blankAllergy,
    name: "Milk",
    note: "Private active note",
  });
  await saveAllergy(store, "withdrawn", {
    ...blankAllergy,
    name: "Pollen",
    note: "Private withdrawn note",
  });
  const path = "records/allergy-withdrawn.ttl";
  const { document, etag, url } = await store.read(path);
  new HealthAllergy.Wrapper(`${url}#it`, document, DataFactory).verificationStatus = "refuted";
  await store.write(path, document, { etag: etag as string });
  const { items } = await readPodItems(session, {
    signal: new AbortController().signal,
    now,
    timeZone,
  });
  expect(JSON.stringify(items)).not.toMatch(/Private (active|withdrawn) note|Pollen/);
  expect(items.filter((item) => item.title === "Milk")).toHaveLength(1);
});
