// AUTHORED-BY Claude Opus 5.6
import { NS } from "@jeswr/suite-vocab";
import { DataFactory, Writer } from "n3";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { runSearch, type SearchOutcome } from "../src/shell/lib/search-run";
import {
  createPodSearchSource,
  type PodSearchSource,
  SEARCH_MAX_AGE_MS,
} from "../src/shell/search/pod-source";

const root = "https://pod.example/";
const webId = `${root}profile/card#me`;
let pod: ReturnType<typeof createDemoPod>;
let source: PodSearchSource;
const request = vi.fn<typeof fetch>();
const signal = () => new AbortController().signal;

async function put(path: string, title: string, text?: string) {
  const url = root + path;
  const body = await new Promise<string>((resolve, reject) => {
    const writer = new Writer();
    writer.addQuad(
      DataFactory.namedNode(`${url}#it`),
      DataFactory.namedNode(`${NS.DCT}title`),
      DataFactory.literal(title),
    );
    if (text)
      writer.addQuad(
        DataFactory.namedNode(`${url}#it`),
        DataFactory.namedNode(`${NS.POD_DOCS}body`),
        DataFactory.literal(text),
      );
    writer.end((error, result) => (error ? reject(error) : resolve(result)));
  });
  const response = await pod.fetch(url, {
    method: "PUT",
    headers: { "Content-Type": "text/turtle" },
    body,
  });
  expect(response.ok).toBe(true);
}
/** The final answer, once the index is ready. */
async function search(query: string) {
  const outcomes: SearchOutcome[] = [];
  await runSearch(source, query, { signal: signal() }, (outcome) => outcomes.push(outcome));
  const last = outcomes.at(-1);
  if (last?.kind !== "results") throw new Error("Search failed");
  return { ...last, titles: last.results.map((row) => row.title) };
}
const read = () => request.mock.calls.map(([input]) => String(input));

beforeEach(() => {
  pod = createDemoPod({ root });
  request.mockReset().mockImplementation((input, init) => pod.fetch(input, init));
  source = createPodSearchSource(root, request, webId);
});
afterEach(() => {
  source.dispose();
  vi.restoreAllMocks();
});

it("asks for nothing before the first search, and reuses the index after it", async () => {
  await put("notes/a.ttl", "Tulips");
  await Promise.resolve();
  expect(request).not.toHaveBeenCalled();
  expect((await search("tulips")).titles).toEqual(["Tulips"]);
  request.mockClear();
  expect((await search("tulip")).titles).toEqual(["Tulips"]);
  expect((await search("missing")).titles).toEqual([]);
  expect(request).not.toHaveBeenCalled();
});

it("looks again only at what the suite changed", async () => {
  await put("notes/a.ttl", "Tulips");
  await put("notes/b.ttl", "Roses");
  source.changed(`${root}notes/a.ttl`);
  await search("tulips");
  request.mockClear();
  await put("notes/a.ttl", "Daffodils");
  await put("notes/c.ttl", "Lilies");
  source.changed(`${root}notes/a.ttl#it`);
  source.changed(`${root}notes/c.ttl`);
  source.changed(`${root}settings/prefs.ttl`);
  source.changed("https://other.example/a.ttl");
  expect((await search("daffodils")).titles).toEqual(["Daffodils"]);
  expect((await search("tulips")).titles).toEqual([]);
  expect((await search("lilies")).titles).toEqual(["Lilies"]);
  expect(new Set(read())).toEqual(new Set([`${root}notes/a.ttl`, `${root}notes/c.ttl`]));
  await pod.fetch(`${root}notes/c.ttl`, { method: "DELETE" });
  source.changed(`${root}notes/c.ttl`);
  expect((await search("lilies")).titles).toEqual([]);
});

it("keeps an item whose change could not be read, and names a changed file", async () => {
  await put("notes/a.ttl", "Tulips");
  await search("tulips");
  request.mockResolvedValueOnce(new Response(null, { status: 500 }));
  source.changed(`${root}notes/a.ttl`);
  expect((await search("tulips")).titles).toEqual(["Tulips"]);
  await pod.fetch(`${root}drive/plan.csv`, {
    method: "PUT",
    headers: { "Content-Type": "text/csv" },
    body: "a,b",
  });
  source.changed(`${root}drive/plan.csv`);
  expect((await search("plan")).titles).toEqual(["plan.csv"]);
});

it("checks the storage again after a while, reading only documents that changed", async () => {
  await put("notes/a.ttl", "Tulips");
  await put("notes/b.ttl", "Roses");
  await search("tulips");
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now + SEARCH_MAX_AGE_MS + 5000);
  // Changed elsewhere, so nothing in this session reported it.
  await put("notes/a.ttl", "Daffodils");
  await pod.fetch(`${root}notes/b.ttl`, { method: "DELETE" });
  await put("notes/c.ttl", "Lilies");
  request.mockClear();
  expect((await search("daffodils")).titles).toEqual(["Daffodils"]);
  expect((await search("roses")).titles).toEqual([]);
  clock.mockReturnValue(now + 2 * SEARCH_MAX_AGE_MS + 20_000);
  request.mockClear();
  expect((await search("lilies")).titles).toEqual(["Lilies"]);
  expect(read().filter((url) => url.endsWith(".ttl"))).toEqual([]);
  request.mockClear();
  source.expire();
  await search("lilies");
  expect(request).toHaveBeenCalled();
});

it("checks the whole storage once when very much has changed", async () => {
  await put("notes/a.ttl", "Tulips");
  await search("tulips");
  request.mockClear();
  for (let i = 0; i < 60; i++) source.changed(`${root}notes/gone-${i}.ttl`);
  await search("tulips");
  expect(read().some((url) => url.includes("gone"))).toBe(false);
});

it("says so when the storage holds more than it may read, and reaches every app", async () => {
  await Promise.all(Array.from({ length: 700 }, (_, i) => put(`drive/data/${i}.ttl`, `Row ${i}`)));
  await put("notes/a.ttl", "Tulips");
  const found = await search("tulips");
  expect(found.titles).toEqual(["Tulips"]);
  expect(found.partial).toBe(true);
  expect(request.mock.calls.length).toBeLessThanOrEqual(620);
  // What was not read is still found by its file name.
  expect((await search("699.ttl")).titles.length).toBeGreaterThan(0);
}, 60_000);

/** Moves the clock past the time after which a search checks the storage again. */
function later() {
  const now = Date.now();
  vi.spyOn(Date, "now").mockReturnValue(now + SEARCH_MAX_AGE_MS + 5000);
}

it("works through a large storage over several checks, saying so until it is done", async () => {
  await Promise.all(Array.from({ length: 700 }, (_, i) => put(`notes/${i}.ttl`, `Row ${i}`)));
  const first = await search("row");
  expect(first.partial).toBe(true);
  expect(first.titles.length).toBeLessThan(700);
  later();
  request.mockClear();
  const second = await search("row");
  expect(second.partial).toBeUndefined();
  expect(second.titles).toHaveLength(700);
  // Only what was left out before.
  expect(request.mock.calls.length).toBeLessThan(150);
}, 60_000);

it("tries a document again after a failure, and says the answer is partial until then", async () => {
  await put("notes/a.ttl", "Tulips");
  await put("notes/b.ttl", "Tulip bulbs");
  const refuse = (path: string) =>
    request.mockImplementation(async (input, init) =>
      String(input).endsWith(path) ? new Response(null, { status: 503 }) : pod.fetch(input, init),
    );
  refuse("a.ttl");
  expect(await search("tulip")).toMatchObject({ titles: ["Tulip bulbs"], partial: true });
  request.mockImplementation((input, init) => pod.fetch(input, init));
  later();
  const found = await search("tulip");
  expect(found.titles.sort()).toEqual(["Tulip bulbs", "Tulips"]);
  expect(found.partial).toBeUndefined();
  // A later failure keeps what was known.
  await put("notes/b.ttl", "Tulip and crocus bulbs");
  refuse("b.ttl");
  later();
  const kept = await search("tulip");
  expect(kept.titles.sort()).toEqual(["Tulip bulbs", "Tulips"]);
  expect(kept.partial).toBe(true);
});

it("looks again at a change that could not be read, without waiting for the next check", async () => {
  await search("tulips");
  await put("notes/a.ttl", "Tulips");
  request.mockResolvedValueOnce(new Response(null, { status: 503 }));
  source.changed(`${root}notes/a.ttl`);
  expect(await search("tulips")).toMatchObject({ titles: [], partial: true });
  const found = await search("tulips");
  expect(found.titles).toEqual(["Tulips"]);
  expect(found.partial).toBeUndefined();
});

it("does not ask for ever while a change that can't be read is slow to fail", async () => {
  await put("notes/a.ttl", "Tulips");
  await search("tulips");
  const changed = `${root}notes/a.ttl`;
  request.mockImplementation(async (input, init) => {
    if (String(input) !== changed) return pod.fetch(input, init);
    await new Promise((resolve) => setTimeout(resolve, 600));
    return new Response(null, { status: 503 });
  });
  source.changed(changed);
  request.mockClear();
  const found = await search("tulips");
  expect(found).toMatchObject({ titles: ["Tulips"], partial: true });
  expect(found.indexing).toBeUndefined();
  // Once for the change, and at most once more on the way to an answer.
  expect(read().filter((url) => url === changed).length).toBeLessThanOrEqual(2);
  // A new change to it counts as one to wait for again.
  request.mockImplementation((input, init) => pod.fetch(input, init));
  await put("notes/a.ttl", "Daffodils");
  source.changed(changed);
  await vi.waitFor(async () => expect((await search("daffodils")).titles).toEqual(["Daffodils"]));
});

it("says a document too large to read was not searched", async () => {
  await put("notes/a.ttl", "Tulips");
  await search("tulips");
  await put("notes/a.ttl", `Tulips ${"x".repeat(9_000_000)}`);
  source.changed(`${root}notes/a.ttl`);
  expect(await search("tulips")).toMatchObject({ titles: ["Tulips"], partial: true });
  later();
  expect(await search("tulips")).toMatchObject({ titles: ["Tulips"], partial: true });
});

// Documents over 256 KB, which a report and its earlier versions soon are, were not read at all.
it("reads long documents, and the ones that did not fit at the next look", async () => {
  const text = `${"filler words ".repeat(560_000)} the end`;
  for (let index = 0; index < 8; index++) await put(`notes/${index}.ttl`, `Report ${index}`, text);
  const first = await search("filler");
  expect(first).toMatchObject({ partial: true });
  expect(first.titles).toHaveLength(6);
  later();
  expect((await search("filler")).titles).toHaveLength(8);
}, 30_000);

it("answers at once with what it has while the storage is slow", async () => {
  await put("notes/a.ttl", "Tulips");
  await put("tasks/b.ttl", "Tulip bulbs");
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  request.mockImplementation(async (input, init) => {
    if (String(input).endsWith("b.ttl")) await held;
    return pod.fetch(input, init);
  });
  expect(await source.search("tulip", { signal: signal() })).toMatchObject({ indexing: true });
  release();
  expect((await search("tulip")).titles.sort()).toEqual(["Tulip bulbs", "Tulips"]);
});

it("reports a storage that cannot be read as partial, once, and tries again next time", async () => {
  await put("notes/a.ttl", "Tulips");
  request.mockImplementation(async (input, init) => {
    if ((init?.method ?? "GET") !== "GET") return pod.fetch(input, init);
    await new Promise((resolve) => setTimeout(resolve, 450));
    return new Response(null, { status: 503 });
  });
  const failed = await search("tulips");
  expect(failed).toMatchObject({ titles: [], partial: true });
  expect(failed.indexing).toBeUndefined();
  request.mockImplementation((input, init) => pod.fetch(input, init));
  expect(await search("tulips")).toMatchObject({ titles: ["Tulips"] });
}, 20_000);

/** A spreadsheet as Sheets keeps it: its name in one document and its cells in another. */
async function putWorkbook(folder: string, title: string, body: string) {
  await put(`${folder}/index.ttl`, title);
  await pod.fetch(`${root}${folder}/workbook.json`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body,
  });
}
const cells = (...values: unknown[]) =>
  JSON.stringify({ sheets: { a: { name: "Costs", cellData: { 0: values.map((v) => ({ v })) } } } });

// Search knew only the names of spreadsheets, so nothing written in one could be found.
it("finds a spreadsheet by the words in its cells, and again after they change", async () => {
  await putWorkbook("sheets/lisbon", "Lisbon costs", cells("Flights", 408));
  const [found] = (await search("flights")).results;
  expect(found).toMatchObject({ title: "Lisbon costs", app: "sheets" });
  expect(found?.detail).toBe("Costs · Flights · 408");
  await putWorkbook("sheets/lisbon", "Lisbon costs", cells("Airport train"));
  source.changed(`${root}sheets/lisbon/workbook.json`);
  expect((await search("train")).titles).toEqual(["Lisbon costs"]);
  expect((await search("flights")).titles).toEqual([]);
});

it("still finds a spreadsheet by name when its cells can't be read, and says so", async () => {
  await putWorkbook("sheets/lisbon", "Lisbon costs", "not json");
  expect(await search("lisbon")).toMatchObject({ titles: ["Lisbon costs"], partial: true });
  await pod.fetch(`${root}sheets/lisbon/workbook.json`, { method: "DELETE" });
  source.changed(`${root}sheets/lisbon/workbook.json`);
  expect(await search("lisbon")).toMatchObject({ titles: ["Lisbon costs"], partial: true });
});

// Later searches skipped the document as already read, and then said that nothing matches.
it("keeps saying that a very long document was searched in part", async () => {
  await put("notes/long.ttl", "Log", `${"tide ".repeat(210_000)}zebra`);
  expect(await search("zebra")).toMatchObject({ titles: [], partial: true });
  later();
  expect(await search("zebra")).toMatchObject({ titles: [], partial: true });
  await put("notes/long.ttl", "Log zebra");
  source.changed(`${root}notes/long.ttl`);
  const found = await search("zebra");
  expect(found.titles).toEqual(["Log zebra"]);
  expect(found.partial).toBeUndefined();
});
