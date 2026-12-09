// AUTHORED-BY Claude Opus 5.5
// sst-qaog (Diary F5): undoing a delete keeps the fields the diary form does not show, and an
// edit keeps statements the diary model does not know.
import { buildMeal, buildSymptom } from "@jeswr/solid-health-diary";
import type { Term } from "@rdfjs/types";
import { SetFrom, TermAs, TermFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import { describe, expect, it } from "vitest";
import {
  createDiaryStore,
  type DiaryEntry,
  keepUnmodelled,
} from "../src/apps/health/lib/data/diary";
import { createHealthDataStore } from "../src/apps/health/lib/data/store";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const ROOT = "https://diary-unmodelled.test/";
const OWNER = `${ROOT}profile#me`;
const FICTIONAL = "https://example.org/fictional#";
const SCHEMA = "https://schema.org/";
const { namedNode, literal, blankNode } = DataFactory;
const at = new Date("2026-11-01T12:00:00Z");
const created = new Date("2026-11-01T12:05:00Z");

function add(store: Store, subject: Term, predicate: string, object: Term) {
  SetFrom.subjectPredicate(
    new TermWrapper(subject, store, DataFactory),
    predicate,
    TermAs.term,
    TermFrom.itself,
  ).add(object);
}
function values(store: Store, subject: string, predicate: string) {
  return [...store.match(namedNode(subject), namedNode(predicate))].map((q) => q.object.value);
}
async function setup() {
  const pod = createDemoPod({ root: ROOT });
  const diary = createDiaryStore(pod.fetch, ROOT, OWNER);
  const health = createHealthDataStore(pod.fetch, ROOT, OWNER);
  return { pod, diary, health };
}
/** Another app's richer meal: context, venue, location, portion, creation time and extras. */
async function richMeal(setupResult: Awaited<ReturnType<typeof setup>>, id = "rich") {
  const { diary, health } = setupResult;
  const first = await diary.save(
    { kind: "meal", at, foods: ["Oats"], ingredients: "", tags: ["breakfast"], note: "" },
    id,
  );
  const url = first.url;
  const document = buildMeal(url, {
    startTime: at,
    context: "restaurant",
    venue: "Fictional Cafe",
    location: "https://example.org/fictional/place",
    portion: "large",
    note: "With friends",
    patient: OWNER,
    created,
    items: [{ name: "Oats", portion: "small" } as never],
  });
  add(document, namedNode(`${url}#it`), `${SCHEMA}keywords`, literal("breakfast"));
  add(document, namedNode(`${url}#it`), `${FICTIONAL}mood`, literal("calm"));
  const weather = blankNode("weather");
  add(document, namedNode(`${url}#it`), `${FICTIONAL}weather`, weather);
  add(document, weather, `${FICTIONAL}temperature`, literal("12"));
  add(document, namedNode(`${url}#source`), `${FICTIONAL}device`, literal("kitchen scale"));
  add(document, namedNode(`${url}#source`), `${FICTIONAL}about`, namedNode(`${url}#it`));
  add(document, namedNode(`${url}#it`), `${FICTIONAL}measuredBy`, namedNode(`${url}#source`));
  await health.write(url, document, { etag: first.etag as string });
  return diary.read(url);
}
async function stored(pod: ReturnType<typeof createDemoPod>, url: string) {
  const health = createHealthDataStore(pod.fetch, ROOT, OWNER);
  return new Store([...(await health.read(url)).document]);
}

describe("undo of a delete", () => {
  it("puts back context, venue, location, portion, creation time and unknown statements", async () => {
    const s = await setup();
    const entry = await richMeal(s);
    const before = await stored(s.pod, entry.url);
    await s.diary.remove(entry);
    expect(s.pod.has(entry.url)).toBe(false);
    const restored = await s.diary.restore(entry);
    expect(restored.url).toBe(entry.url);
    const after = await stored(s.pod, entry.url);
    const it = `${entry.url}#it`;
    for (const predicate of [
      `${SCHEMA}location`,
      "http://purl.org/dc/terms/created",
      `${FICTIONAL}mood`,
      `${SCHEMA}keywords`,
    ])
      expect(values(after, it, predicate), predicate).toEqual(values(before, it, predicate));
    expect(values(after, it, "http://purl.org/dc/terms/created")).toHaveLength(1);
    expect(after.size).toBe(before.size);
    for (const quad of before)
      if (quad.object.termType !== "BlankNode" && quad.subject.termType !== "BlankNode")
        expect(after.has(quad), `${quad.subject.value} ${quad.predicate.value}`).toBe(true);
    expect(values(after, `${entry.url}#source`, `${FICTIONAL}device`)).toEqual(["kitchen scale"]);
  });
  it("without the document as read, restores the entry from its fields alone", async () => {
    const s = await setup();
    const entry = await richMeal(s, "copied");
    await s.diary.remove(entry);
    const copy: DiaryEntry = { ...entry };
    const restored = await s.diary.restore(copy);
    expect(restored).toMatchObject({ kind: "meal", foods: ["Oats"], tags: ["breakfast"] });
    expect(values(await stored(s.pod, entry.url), `${entry.url}#it`, `${FICTIONAL}mood`)).toEqual(
      [],
    );
  });
});

describe("an edit", () => {
  it("keeps unknown statements, also across a move to another month", async () => {
    const s = await setup();
    const entry = await richMeal(s);
    const edited = await s.diary.save(
      { ...entry, note: "Changed", foods: ["Rice"], tags: [] } as DiaryEntry,
      "rich",
      entry,
    );
    expect(edited).toMatchObject({ note: "Changed", foods: ["Rice"], tags: [] });
    let doc = await stored(s.pod, edited.url);
    let it = `${edited.url}#it`;
    expect(values(doc, it, `${FICTIONAL}mood`)).toEqual(["calm"]);
    expect(values(doc, it, `${SCHEMA}keywords`)).toEqual([]);
    expect(values(doc, it, `${SCHEMA}location`)).toEqual(["https://example.org/fictional/place"]);
    const weather = [...doc.match(namedNode(it), namedNode(`${FICTIONAL}weather`))];
    expect(weather).toHaveLength(1);
    expect(
      [...doc.match(weather[0]?.object as never, namedNode(`${FICTIONAL}temperature`))].map(
        (q) => q.object.value,
      ),
    ).toEqual(["12"]);
    const moved = await s.diary.save(
      { ...edited, at: new Date("2026-12-02T12:00:00Z") } as DiaryEntry,
      "rich",
      edited,
    );
    expect(moved.url).toBe(`${s.diary.base}2026-12/rich.ttl`);
    expect(s.pod.has(edited.url)).toBe(false);
    doc = await stored(s.pod, moved.url);
    it = `${moved.url}#it`;
    expect(values(doc, it, `${FICTIONAL}mood`)).toEqual(["calm"]);
    expect(values(doc, it, "http://purl.org/dc/terms/created")).toHaveLength(1);
    // Every node of the old document moves with the entry, as do links between them.
    expect(values(doc, `${moved.url}#source`, `${FICTIONAL}about`)).toEqual([it]);
    expect(values(doc, it, `${FICTIONAL}measuredBy`)).toEqual([`${moved.url}#source`]);
    expect(
      [...doc].filter(
        (q) => q.subject.value.startsWith(edited.url) || q.object.value.startsWith(edited.url),
      ),
    ).toEqual([]);
    expect((await s.diary.read(moved.url)).note).toBe("Changed");
  });
  it("still clears a symptom's severity and duration", async () => {
    const s = await setup();
    const first = await s.diary.save(
      {
        kind: "symptom",
        at,
        symptomType: "bloating",
        severity: 4,
        durationMinutes: 30,
        note: "",
      },
      "symptom",
    );
    const cleared = await s.diary.save(
      { ...first, severity: null, durationMinutes: null } as DiaryEntry,
      "symptom",
      first,
    );
    expect(cleared).toMatchObject({ severity: null, durationMinutes: null });
  });
});

describe("keepUnmodelled", () => {
  it("keeps every statement of a document the diary model cannot read", () => {
    const url = `${ROOT}health/diary/2026-11/other.ttl`;
    const previous = new Store();
    add(previous, namedNode(`${url}#it`), `${FICTIONAL}mood`, literal("calm"));
    add(previous, namedNode(`${url}#x`), `${FICTIONAL}about`, blankNode("b"));
    const next = new Store();
    keepUnmodelled(previous, url, url, next);
    expect(next.size).toBe(2);
  });
  it("drops the old symptom's modelled statements and keeps its unknown ones", () => {
    const url = `${ROOT}health/diary/2026-11/symptom.ttl`;
    const previous = buildSymptom(url, {
      symptomType: "bloating",
      onset: at,
      severity: 3,
      created,
    });
    add(previous, namedNode(`${url}#it`), `${FICTIONAL}mood`, literal("tired"));
    const next = buildSymptom(url, { symptomType: "bloating", onset: at, created });
    const size = next.size;
    keepUnmodelled(previous, url, url, next);
    expect(next.size).toBe(size + 1);
    expect(values(next, `${url}#it`, `${FICTIONAL}mood`)).toEqual(["tired"]);
  });
});
