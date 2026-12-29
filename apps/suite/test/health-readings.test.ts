// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { NS } from "@jeswr/suite-vocab";
import { DataFactory, Parser, Writer } from "n3";
import { describe, expect, it } from "vitest";
import { LogConflict, writeManual } from "../src/apps/health/lib/browser/pending";
import { toFhirRecords } from "../src/apps/health/lib/data/export";
import { saveImported, writeSamples } from "../src/apps/health/lib/data/import";
import { isImported, loadMetric } from "../src/apps/health/lib/data/metrics";
import {
  canChange,
  changesTo,
  deleteReadings,
  editReadings,
  ReadingChangedError,
  type ReadingCopies,
  restoreReadings,
} from "../src/apps/health/lib/data/readings";
import { createHealthDataStore } from "../src/apps/health/lib/data/store";
import {
  addMeasurement,
  editReading,
  emptyHealthDocument,
  type Measurement,
  type MetricKind,
} from "../src/apps/health/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const ROOT = "https://readings.test/";
const OWNER = `${ROOT}profile#me`;
const BASE = `${ROOT}health/observations/`;
const NOVEMBER = `${BASE}2026-11.ttl`;
const OCTOBER = `${BASE}2026-10.ttl`;
const YEAR = { start: new Date("2026-01-01Z"), end: new Date("2027-01-01Z") };
type Fetch = typeof globalThis.fetch;
function setup(
  transform: (
    url: string,
    init: RequestInit | undefined,
    next: () => Promise<Response>,
  ) => Promise<Response> = (_url, _init, next) => next(),
) {
  const pod = createDemoPod({ root: ROOT });
  const fetch: Fetch = (input, init) =>
    transform(String(input), init, () => pod.fetch(input, init));
  const store = createHealthDataStore(fetch, ROOT, OWNER);
  const all = async (kind: MetricKind = "weight") => (await loadMetric(store, kind, YEAR)).entries;
  const body = async (url: string) => (await pod.fetch(url)).text();
  const put = async (url: string, text: string) => {
    const done = await pod.fetch(url, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: text,
    });
    expect(done.ok).toBe(true);
  };
  return { pod, store, all, body, put };
}
const reading = (partial: Partial<Measurement> = {}): Measurement => ({
  iri: `${NOVEMBER}#one-weight`,
  kind: "weight",
  at: new Date("2026-11-03T08:00:00Z"),
  value: 73.2,
  source: "Manual entry",
  note: "Before breakfast",
  ...partial,
});
/** The statements of a document, whatever order or labels it was written with. */
const statements = (text: string, base: string) =>
  new Parser({ baseIRI: base })
    .parse(text)
    .map(({ subject, predicate, object }) =>
      [subject, predicate, object]
        .map((term) => (term.termType === "BlankNode" ? "_:" : term.value))
        .join(" "),
    )
    .sort();
const changeTo = (
  store: Parameters<typeof changesTo>[0],
  from: Measurement,
  next: Parameters<typeof changesTo>[1][number][1],
) => changesTo(store, [[from, next]])[0] as ReturnType<typeof changesTo>[number];
const one = async (all: () => Promise<Measurement[]>) => {
  const entries = await all();
  expect(entries).toHaveLength(1);
  return entries[0] as Measurement;
};
const next = { value: 72.9, at: new Date("2026-11-03T09:30:00Z"), note: "" };
const moved = { value: 72.9, at: new Date("2026-10-30T09:30:00Z"), note: "Late" };
const isPut = (url: string, init: RequestInit | undefined, path: string) =>
  init?.method === "PUT" && url === path;

describe("retrying a manual entry", () => {
  it("confirms a lost reply only while the saved file is still private", async () => {
    let puts = 0;
    let refuse = false;
    const { store, all } = setup(async (url, init, go) => {
      if (isPut(url, init, NOVEMBER)) puts++;
      if (refuse && url === NOVEMBER && init?.method === "HEAD")
        return new Response(null, { status: 403 });
      return go();
    });
    await writeManual(store, OWNER, [reading()]);
    const only = await one(all);
    refuse = true;
    await expect(writeManual(store, OWNER, [only])).rejects.toThrow("private");
    refuse = false;
    await writeManual(store, OWNER, [only]);
    expect(puts).toBe(1);
    expect(await one(all)).toEqual(only);
  });
  it("won't recreate a removed half of a blood pressure pair on retry", async () => {
    const { store, all } = setup();
    const first = reading({ iri: `${NOVEMBER}#one-systolic`, kind: "systolic", value: 120 });
    const second = reading({ iri: `${NOVEMBER}#one-diastolic`, kind: "diastolic", value: 80 });
    await writeManual(store, OWNER, [first, second]);
    await deleteReadings(store, [second]);
    await expect(writeManual(store, OWNER, [first, second])).rejects.toThrow(LogConflict);
    expect(await all("systolic")).toEqual([first]);
    expect(await all("diastolic")).toEqual([]);
  });
});

describe("changing a saved reading", () => {
  it("keeps an imported blood pressure pair together when one half is corrected", async () => {
    const { store, all } = setup();
    const half = (kind: "systolic" | "diastolic", value: number) =>
      reading({ iri: `${NOVEMBER}#apple-${kind}`, kind, value, source: "Omron" });
    await writeSamples(store, [half("systolic", 128), half("diastolic", 82)], OWNER, () => {});
    const both = async () => [await one(() => all("systolic")), await one(() => all("diastolic"))];
    const [high, low] = (await both()) as [Measurement, Measurement];
    const keep = { value: low.value, at: low.at, note: "" };
    await editReadings(
      store,
      changesTo(store, [
        [high, { ...keep, value: 123 }],
        [low, keep],
      ]),
    );
    // Only the corrected half used to say it was edited, and the export then left both out.
    const { records, skipped } = toFhirRecords(await both(), [], []);
    expect(skipped.unpairedBloodPressure).toBe(0);
    expect(records.observations).toMatchObject([
      { value: { systolic: 123, diastolic: 82 }, source: "Omron (edited in Health)" },
    ]);
  });
  it("saves it at the same address and keeps what another app said about it", async () => {
    const { store, all, body, put } = setup();
    await writeSamples(store, [reading()], OWNER, () => {});
    await put(
      NOVEMBER,
      `${await body(NOVEMBER)}\n<#one-weight> <${NS.SCHEMA}keywords> "holiday" .`,
    );
    const from = await one(all);
    await editReadings(store, [changeTo(store, from, next)]);
    const to = await one(all);
    expect(to).toEqual({
      iri: from.iri,
      kind: "weight",
      at: next.at,
      value: 72.9,
      source: "Manual entry",
    });
    expect(await body(NOVEMBER)).toContain("holiday");
    // Only the note differs: the source stays the device's own.
    const again = changeTo(store, { ...to, source: "Watch" }, { ...next, note: "Tired" });
    expect(again.to).toMatchObject({ note: "Tired", source: "Watch" });
  });
  it("says an imported reading was edited, once, and importing again keeps the correction", async () => {
    const { store, all } = setup();
    const imported = reading({ iri: `${NOVEMBER}#apple-1`, source: "Watch" });
    await writeSamples(store, [imported], OWNER, () => {});
    const from = await one(all);
    expect(isImported(from)).toBe(true);
    await editReadings(store, [changeTo(store, from, next)]);
    const edited = await one(all);
    expect(edited).toMatchObject({ value: 72.9, source: "Watch (edited in Health)" });
    await editReadings(store, [changeTo(store, edited, { ...next, value: 72 })]);
    expect(await one(all)).toMatchObject({ value: 72, source: "Watch (edited in Health)" });
    await saveImported(store, [imported], OWNER, () => {});
    expect(await one(all)).toMatchObject({ value: 72, source: "Watch (edited in Health)" });
  });
  it("refuses when the reading changed or went, and keeps a neighbour saved meanwhile", async () => {
    let race: (() => Promise<void>) | undefined;
    const { store, all } = setup(async (url, init, go) => {
      if (isPut(url, init, NOVEMBER) && race) {
        const run = race;
        race = undefined;
        await run();
      }
      return go();
    });
    await writeSamples(store, [reading()], OWNER, () => {});
    const from = await one(all);
    race = () =>
      writeSamples(store, [reading({ iri: `${NOVEMBER}#two-weight`, value: 80 })], OWNER, () => {});
    await editReadings(store, [changeTo(store, from, next)]);
    expect((await all()).map(({ value }) => value).sort()).toEqual([72.9, 80]);
    // `from` is out of date now.
    const stale = changeTo(store, from, { ...next, value: 60 });
    await expect(editReadings(store, [stale])).rejects.toThrow(ReadingChangedError);
    await expect(editReadings(store, [changeTo(store, from, moved)])).rejects.toMatchObject({
      status: 412,
    });
    await expect(deleteReadings(store, [from])).rejects.toThrow(ReadingChangedError);
    const gone = reading({ iri: `${NOVEMBER}#gone-weight` });
    await expect(editReadings(store, [changeTo(store, gone, next)])).rejects.toThrow();
    await expect(editReadings(store, [changeTo(store, gone, moved)])).rejects.toThrow();
    const nowhere = reading({ iri: `${BASE}2026-02.ttl#x`, at: new Date("2026-02-03Z") });
    await expect(editReadings(store, [changeTo(store, nowhere, moved)])).rejects.toThrow();
    expect(await all()).toHaveLength(2);
  });
  it("counts a retry after a lost answer as done", async () => {
    let lose = false;
    const { store, all } = setup(async (url, init, go) => {
      const response = await go();
      if (lose && isPut(url, init, NOVEMBER)) {
        lose = false;
        throw new TypeError("Connection lost");
      }
      return response;
    });
    await writeSamples(store, [reading()], OWNER, () => {});
    const change = changeTo(store, await one(all), next);
    lose = true;
    await expect(editReadings(store, [change])).rejects.toThrow("Connection lost");
    await editReadings(store, [change]);
    expect(await one(all)).toMatchObject({ value: 72.9 });
  });
  it("leaves another reading that shares its stored moment where it was", () => {
    const document = emptyHealthDocument();
    const first = reading({ iri: `${NOVEMBER}#a` });
    const second = reading({ iri: `${NOVEMBER}#b` });
    addMeasurement(document, first);
    addMeasurement(document, second);
    document.observation(second.iri).effectiveTime = `${first.iri}-time`;
    editReading(document, { ...first, at: next.at });
    const at = (iri: string) =>
      document.instant(document.observation(iri).effectiveTime as never).dateTime;
    expect(at(first.iri)).toEqual(next.at);
    expect(at(second.iri)).toEqual(second.at);
  });
  it("only offers what is in one of Health's own months", () => {
    const store = { base: `${ROOT}health/` };
    expect(canChange(store, reading())).toBe(true);
    expect(canChange(store, reading({ iri: `${BASE}apple.ttl#x` }))).toBe(false);
    expect(canChange(store, reading({ iri: "https://elsewhere.test/2026-11.ttl#x" }))).toBe(false);
  });
});

describe("moving a reading to another month", () => {
  const pair = [
    reading({ iri: `${NOVEMBER}#bp-systolic`, kind: "systolic", value: 120 }),
    reading({ iri: `${NOVEMBER}#bp-diastolic`, kind: "diastolic", value: 80 }),
  ];
  it("moves both halves of a pair with everything stored about them", async () => {
    const writes: string[] = [];
    const { store, all, body, put } = setup((url, init, go) => {
      if (init?.method === "PUT" && url.endsWith(".ttl")) writes.push(url);
      return go();
    });
    await writeSamples(store, [...pair, reading()], OWNER, () => {});
    await put(
      NOVEMBER,
      `${await body(NOVEMBER)}
<#bp-systolic> <${NS.SCHEMA}keywords> "clinic" ; <${NS.SCHEMA}location> [ <${NS.SCHEMA}name> "Ward" ; <${NS.SCHEMA}address> [ <${NS.SCHEMA}name> "Bath" ] ] .
<#other> <${NS.SCHEMA}isRelatedTo> <#bp-diastolic-code> .`,
    );
    writes.length = 0;
    const opened = [...(await all("systolic")), ...(await all("diastolic"))];
    const at = moved.at;
    await editReadings(
      store,
      opened.map((from, index) => changeTo(store, from, { value: index ? 85 : 130, at, note: "" })),
    );
    // Saved in the new month before it is removed from the old one.
    expect(writes).toEqual([OCTOBER, NOVEMBER]);
    expect(await all("systolic")).toMatchObject([
      { iri: `${OCTOBER}#bp-systolic`, value: 130, at },
    ]);
    expect(await all("diastolic")).toMatchObject([
      { iri: `${OCTOBER}#bp-diastolic`, value: 85, at },
    ]);
    const october = await body(OCTOBER);
    for (const text of ["clinic", "Ward", "Bath"]) expect(october).toContain(text);
    expect(october).not.toContain("2026-11.ttl");
    const november = statements(await body(NOVEMBER), NOVEMBER).join("\n");
    expect(november).not.toContain("bp-systolic");
    expect(november).not.toContain("Bath");
    // Something else points at this code, so it stays.
    expect(november).toContain(`${NOVEMBER}#bp-diastolic-code ${NS.RDF}type`);
    expect(await all()).toHaveLength(1);
  });
  it("moves a reading another app wrote its own way", async () => {
    const { store, all, body, put } = setup();
    await store.initialize();
    await put(
      NOVEMBER,
      `@prefix health: <${NS.HEALTH}> . @prefix time: <http://www.w3.org/2006/time#> .
<#theirs> a health:Observation ; health:hasCode <http://loinc.org/rdf/29463-7> ;
  health:value 70.5 ; health:hasUnit <${NS.UNIT}KiloGM> ; health:unitCode "kg" ;
  health:effectiveTime _:when ; <${NS.SCHEMA}observationDate> _:when .
_:when a time:Instant ; time:inXSDDateTimeStamp "2026-11-03T08:00:00Z"^^<${NS.XSD}dateTimeStamp> .`,
    );
    const from = await one(all);
    expect(from.source).toBe("Unknown");
    await editReadings(store, [changeTo(store, from, moved)]);
    expect(await one(all)).toEqual({
      ...from,
      iri: `${OCTOBER}#theirs`,
      value: 72.9,
      at: moved.at,
      note: "Late",
    });
    expect(await body(OCTOBER)).toContain("http://loinc.org/rdf/29463-7");
    expect(statements(await body(NOVEMBER), NOVEMBER)).toEqual([]);
  });
  it("finishes on a retry, even one that says something else by then", async () => {
    let fail = true;
    const { store, all } = setup((url, init, go) =>
      fail && isPut(url, init, NOVEMBER) ? Promise.reject(new TypeError("Offline")) : go(),
    );
    fail = false;
    await writeSamples(store, [reading()], OWNER, () => {});
    fail = true;
    const from = await one(all);
    const copies: ReadingCopies = new Map();
    const attempt = (to: typeof next) => editReadings(store, [changeTo(store, from, to)], copies);
    await expect(attempt(moved)).rejects.toThrow("Offline");
    // Never lost: both are there until it is finished.
    expect(await all()).toHaveLength(2);
    await expect(attempt({ ...moved, value: 70 })).rejects.toThrow("Offline");
    await expect(attempt({ ...moved, at: new Date("2026-09-01T08:00:00Z") })).rejects.toThrow(
      "Offline",
    );
    expect(copies.size).toBe(2);
    fail = false;
    // Back in its own month after all.
    await attempt(next);
    expect(await one(all)).toMatchObject({ iri: from.iri, value: 72.9 });
    expect(copies.size).toBe(0);
    await attempt(moved).catch((error) => expect(error).toBeInstanceOf(ReadingChangedError));
    expect(await one(all)).toMatchObject({ iri: from.iri, value: 72.9 });
  });
  it("counts a move whose last answer was lost as done", async () => {
    let lose = false;
    const { store, all } = setup(async (url, init, go) => {
      const response = await go();
      if (lose && isPut(url, init, NOVEMBER)) {
        lose = false;
        throw new TypeError("Connection lost");
      }
      return response;
    });
    await writeSamples(store, [reading()], OWNER, () => {});
    const change = changeTo(store, await one(all), moved);
    lose = true;
    await expect(editReadings(store, [change])).rejects.toThrow("Connection lost");
    await editReadings(store, [change]);
    expect(await one(all)).toMatchObject({ iri: `${OCTOBER}#one-weight`, value: 72.9 });
  });
  it("withdraws its copy when the original changes on the way, or before a retry", async () => {
    let race: (() => Promise<unknown>) | undefined;
    let fail = false;
    const { store, all } = setup(async (url, init, go) => {
      if (isPut(url, init, NOVEMBER)) {
        if (fail) throw new TypeError("Offline");
        const run = race;
        race = undefined;
        await run?.();
      }
      return go();
    });
    await writeSamples(store, [reading()], OWNER, () => {});
    const elsewhere = async (value: number) =>
      writeSamples(store, [reading({ value })], OWNER, () => {});
    const from = await one(all);
    race = () => elsewhere(61);
    await expect(editReadings(store, [changeTo(store, from, moved)])).rejects.toThrow(
      ReadingChangedError,
    );
    expect(await one(all)).toMatchObject({ iri: from.iri, value: 61 });

    const second = await one(all);
    const copies: ReadingCopies = new Map();
    fail = true;
    await expect(editReadings(store, [changeTo(store, second, moved)], copies)).rejects.toThrow(
      "Offline",
    );
    fail = false;
    await elsewhere(62);
    await expect(editReadings(store, [changeTo(store, second, moved)], copies)).rejects.toThrow(
      ReadingChangedError,
    );
    expect(await one(all)).toMatchObject({ iri: from.iri, value: 62 });
  });
  it("never writes over a different reading that has its address there", async () => {
    const { store, all } = setup();
    const there = reading({ iri: `${OCTOBER}#one-weight`, value: 50, at: moved.at });
    await writeSamples(store, [reading(), there], OWNER, () => {});
    const from = (await all()).find(({ value }) => value === 73.2) as Measurement;
    await expect(editReadings(store, [changeTo(store, from, moved)])).rejects.toThrow(
      ReadingChangedError,
    );
    expect((await all()).map(({ value }) => value).sort()).toEqual([50, 73.2]);
  });
  it("does not claim another device's reading after losing a conditional create", async () => {
    let race: (() => Promise<unknown>) | undefined;
    const { store, all } = setup(async (url, init, go) => {
      if (isPut(url, init, OCTOBER)) {
        const run = race;
        race = undefined;
        await run?.();
      }
      return go();
    });
    await writeSamples(store, [reading()], OWNER, () => {});
    const change = changeTo(store, await one(all), moved);
    race = () => writeSamples(store, [{ ...change.to, value: 68 }], OWNER, () => {});
    await expect(editReadings(store, [change])).rejects.toThrow(ReadingChangedError);
    expect((await all()).map(({ value }) => value).sort()).toEqual([68, 73.2]);
  });
  it.each([
    "same",
    "own month",
    "source changed",
  ])("leaves another device's correction of a partial copy alone when retrying (%s)", async (retry) => {
    let fail = false;
    const { store, all } = setup((url, init, go) =>
      fail && isPut(url, init, NOVEMBER) ? Promise.reject(new TypeError("Offline")) : go(),
    );
    await writeSamples(store, [reading()], OWNER, () => {});
    const from = await one(all);
    const change = changeTo(store, from, moved);
    const copies: ReadingCopies = new Map();
    fail = true;
    await expect(editReadings(store, [change], copies)).rejects.toThrow("Offline");
    fail = false;
    await writeSamples(store, [{ ...change.to, value: 68 }], OWNER, () => {});
    const changed = retry === "source changed";
    if (changed) await writeSamples(store, [{ ...from, value: 65 }], OWNER, () => {});
    const attempt = retry === "own month" ? changeTo(store, from, next) : change;
    await expect(editReadings(store, [attempt], copies)).rejects.toThrow(ReadingChangedError);
    expect((await all()).map(({ value }) => value).sort()).toEqual(changed ? [65, 68] : [68, 73.2]);
  });
  it.each([
    "changed",
    "gone",
    "offline",
  ])("checks the new month before taking out the original when the copy is %s", async (why) => {
    let offline = false;
    const { store, all } = setup(async (url, _init, go) => {
      if (offline && url === OCTOBER) throw new TypeError("Offline");
      return go();
    });
    await writeSamples(store, [reading()], OWNER, () => {});
    const from = await one(all);
    const change = changeTo(store, from, moved);
    const moving = {
      ...store,
      async write(...args: Parameters<typeof store.write>) {
        const answer = await store.write(...args);
        if (args[0] === OCTOBER) {
          if (why === "changed")
            await writeSamples(store, [{ ...change.to, value: 68 }], OWNER, () => {});
          if (why === "gone") await deleteReadings(store, [change.to]);
          if (why === "offline") offline = true;
        }
        return answer;
      },
    };
    await expect(editReadings(moving, [change])).rejects.toThrow(
      why === "offline" ? "Offline" : ReadingChangedError,
    );
    offline = false;
    expect(await all()).toContainEqual(from);
    if (why === "changed") expect(await all()).toContainEqual({ ...change.to, value: 68 });
  });
  it.each([
    "lost reply",
    "failed write",
    "failed update",
    "lost update reply",
  ])("keeps track of a possible partial copy when changing the month after a %s", async (failure) => {
    let stopCopy = false;
    let stopSource = false;
    const { store, all } = setup(async (url, init, go) => {
      if (stopCopy && isPut(url, init, OCTOBER)) {
        if (failure.startsWith("lost")) await go();
        throw new TypeError("Copy failed");
      }
      if (stopSource && isPut(url, init, NOVEMBER)) throw new TypeError("Source failed");
      return go();
    });
    await writeSamples(store, [reading()], OWNER, () => {});
    const from = await one(all);
    const copies: ReadingCopies = new Map();
    const attempt = (to: typeof next) => editReadings(store, [changeTo(store, from, to)], copies);
    if (failure.includes("update")) {
      stopSource = true;
      await expect(attempt(moved)).rejects.toThrow("Source failed");
      stopSource = false;
    }
    stopCopy = true;
    await expect(attempt({ ...moved, value: 60 })).rejects.toThrow("Copy failed");
    stopCopy = false;
    await attempt(next);
    expect(await one(all)).toMatchObject({ iri: from.iri, value: next.value, at: next.at });
    expect(copies.size).toBe(0);
  });
  it("does not withdraw a partial copy after a correction races its cleanup", async () => {
    let race: (() => Promise<unknown>) | undefined;
    let fail = false;
    const { store, all } = setup(async (url, init, go) => {
      if (fail && isPut(url, init, NOVEMBER)) throw new TypeError("Offline");
      if (isPut(url, init, OCTOBER)) {
        const run = race;
        race = undefined;
        await run?.();
      }
      return go();
    });
    await writeSamples(store, [reading()], OWNER, () => {});
    const from = await one(all);
    const copies: ReadingCopies = new Map();
    const change = changeTo(store, from, moved);
    fail = true;
    await expect(editReadings(store, [change], copies)).rejects.toThrow("Offline");
    fail = false;
    race = () => writeSamples(store, [{ ...change.to, note: "Other device" }], OWNER, () => {});
    await expect(editReadings(store, [changeTo(store, from, next)], copies)).rejects.toThrow(
      ReadingChangedError,
    );
    expect(await all()).toContainEqual({ ...change.to, note: "Other device" });
  });
  it("finishes after another device has already removed a partial imported copy", async () => {
    let fail = false;
    const { store, all } = setup((url, init, go) =>
      fail && isPut(url, init, NOVEMBER) ? Promise.reject(new TypeError("Offline")) : go(),
    );
    await writeSamples(store, [reading({ iri: `${NOVEMBER}#csv-test-weight` })], OWNER, () => {});
    const from = await one(all);
    const copies: ReadingCopies = new Map();
    const change = changeTo(store, from, moved);
    fail = true;
    await expect(editReadings(store, [change], copies)).rejects.toThrow("Offline");
    fail = false;
    await deleteReadings(store, [change.to]);
    await editReadings(store, [changeTo(store, from, next)], copies);
    expect(copies.size).toBe(0);
    expect(await one(all)).toMatchObject({ iri: from.iri, value: next.value });
  });
});

describe("deleting a saved reading", () => {
  it("removes it whole and puts back exactly what was stored", async () => {
    const { store, all, body, put } = setup();
    const other = reading({ iri: `${NOVEMBER}#two-weight`, value: 80 });
    await writeSamples(store, [reading(), other], OWNER, () => {});
    await put(
      NOVEMBER,
      `${await body(NOVEMBER)}\n<#one-weight> <${NS.SCHEMA}location> [ <${NS.SCHEMA}name> "Bath" ] .`,
    );
    const before = statements(await body(NOVEMBER), NOVEMBER);
    const target = (await all()).find(({ value }) => value === 73.2) as Measurement;
    const deleted = await deleteReadings(store, [target]);
    expect(statements(await body(NOVEMBER), NOVEMBER).join()).not.toContain("one-weight");
    expect(await body(NOVEMBER)).not.toContain("Bath");
    expect(await one(all)).toMatchObject({ value: 80 });
    // Already gone: nothing to do, and nothing to bring back.
    expect(await deleteReadings(store, [target])).toEqual([]);
    await restoreReadings(store, deleted);
    expect(statements(await body(NOVEMBER), NOVEMBER)).toEqual(before);
    await restoreReadings(store, deleted);
    expect(statements(await body(NOVEMBER), NOVEMBER)).toEqual(before);
  });
  it("still returns what it removed when the answer was lost", async () => {
    const { store, all } = setup(async (url, init, go) => {
      const answer = await go();
      // The write landed, and the connection's own resend is refused.
      return isPut(url, init, NOVEMBER) && new Headers(init?.headers).has("if-match")
        ? go()
        : answer;
    });
    await writeSamples(store, [reading()], OWNER, () => {});
    const deleted = await deleteReadings(store, [await one(all)]);
    expect(await all()).toEqual([]);
    expect(deleted.flatMap(({ readings }) => readings)).toHaveLength(1);
  });
  it("comes back at its own time when a moment it shared has changed since", async () => {
    const { store, all, body, put } = setup();
    await writeSamples(
      store,
      [reading(), reading({ iri: `${NOVEMBER}#two-weight`, value: 80 })],
      OWNER,
      () => {},
    );
    // Another app pointed both at one stored moment.
    const [first] = await all();
    const time = (await body(NOVEMBER)).match(/#(one-weight[\w-]*time)/)?.[1];
    expect(time).toBeDefined();
    const shared = new Writer({ format: "N-Triples" }).quadsToString(
      new Parser({ baseIRI: NOVEMBER })
        .parse(await body(NOVEMBER))
        .map((quad) =>
          quad.object.value.includes("two-weight") && quad.object.value.endsWith("time")
            ? DataFactory.quad(
                quad.subject,
                quad.predicate,
                DataFactory.namedNode(`${NOVEMBER}#${time}`),
              )
            : quad,
        ),
    );
    await put(NOVEMBER, shared);
    const kept = (await all()).find(({ value }) => value === 73.2) as Measurement;
    expect(first?.at).toEqual(kept.at);
    const deleted = await deleteReadings(store, [kept]);
    const later = new Date("2026-11-20T08:00:00Z");
    await editReadings(store, [
      changeTo(store, await one(all), { value: 80, at: later, note: "Before breakfast" }),
    ]);
    await restoreReadings(store, deleted);
    expect((await all()).map(({ value, at }) => [value, at])).toEqual([
      [80, later],
      [73.2, kept.at],
    ]);
  });
  it("doesn't restore over something saved in its place", async () => {
    const { store, all } = setup();
    await writeSamples(store, [reading()], OWNER, () => {});
    const deleted = await deleteReadings(store, [await one(all)]);
    await writeSamples(store, [reading({ value: 60 })], OWNER, () => {});
    await expect(restoreReadings(store, deleted)).rejects.toThrow(ReadingChangedError);
    expect(await one(all)).toMatchObject({ value: 60 });
  });
  it("treats a reading that can no longer be read as changed", async () => {
    const { store, all, body, put } = setup();
    await writeSamples(store, [reading()], OWNER, () => {});
    const from = await one(all);
    const text = await body(NOVEMBER);
    await put(NOVEMBER, text.replaceAll("29463-7", "0000-0"));
    await expect(deleteReadings(store, [from])).rejects.toThrow(ReadingChangedError);
  });
});
