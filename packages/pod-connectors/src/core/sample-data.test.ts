// AUTHORED-BY Claude Opus 5.6
import { DEMO_CONNECTOR } from "@jeswr/suite-vocab";
import { DataFactory, Store } from "n3";
import { describe, expect, it, vi } from "vitest";
import { githubAdapter } from "../github/adapter.js";
import { ADAPTERS } from "../registry.js";
import { SampleRefusedError } from "./errors.js";
import { runImport } from "./import-runner.js";
import { Provenance } from "./provenance.js";
import { holdsSampleData, removeSampleData, type SampleDocument } from "./sample-data.js";
import { splitSample } from "./stored-records.js";
import {
  createMemoryPod,
  createStorageMemoryPod,
  demoImport,
  type MemoryPod,
  sparseImport,
  TEST_POD_ROOT,
  testPodWriter,
} from "./testing.js";
import type { ImportContext, IntegrationAdapter, PodWriter } from "./types.js";
import { PodThing, SCHEMA } from "./vocab.js";

const ROOT = `${TEST_POD_ROOT}integrations/github/`;
const FILE = `${ROOT}work/items.ttl`;
const ITEM = `${FILE}#one`;
const SOFTWARE = `${SCHEMA}SoftwareSourceCode`;

const v1 = (url: string) => ({ url, etag: '"v1"' });

/** A demo run as Connect starts one, with the version of each document it wrote. */
async function sample(adapter: IntegrationAdapter, pod: MemoryPod) {
  const documents: SampleDocument[] = [];
  const writer: PodWriter = {
    ...testPodWriter(pod, adapter.metadata.id),
    onWriteAccepted: (url, _doc, etag) => documents.push({ url, etag: etag ?? undefined }),
  };
  await runImport({ adapter, podWriter: writer, mode: "demo", refuseRealData: true });
  return documents;
}
const snapshot = (pod: MemoryPod) =>
  Object.fromEntries(pod.urls().map((url) => [url, pod.get(url)]));

/** A writer over one stored document, with every delete recorded. */
function stored(build: (dataset: Store) => void, options: { etag?: string | null } = {}) {
  const dataset = new Store();
  build(dataset);
  const remove = vi.fn(async (_slug: string, _conditions?: { readonly ifMatch?: string }) => {});
  const read = vi.fn(async () => ({
    dataset,
    etag: options.etag === undefined ? '"v1"' : options.etag,
  }));
  const resolve = (slug: string) => new URL(slug, ROOT).href;
  return { read, remove, resolve } satisfies Pick<PodWriter, "read" | "remove" | "resolve">;
}
const attribute = (dataset: Store, subject: string, ...agents: string[]) => {
  const item = new Provenance(subject, dataset, DataFactory);
  item.name = "Item";
  for (const agent of agents) item.attributedTo.add(agent);
};

describe("removing sample data", () => {
  it.each(
    ADAPTERS.map((adapter) => [adapter.metadata.id, adapter] as const),
  )("removes everything a %s demo run wrote, and nothing else", async (id, adapter) => {
    const pod = await createStorageMemoryPod();
    const documents = await sample(adapter, pod);
    const urls = documents.map(({ url }) => url);
    const others = pod.urls().filter((url) => !urls.includes(url));
    const result = await removeSampleData(testPodWriter(pod, id), documents);
    expect(result).toEqual({ removed: urls, kept: [], changed: [] });
    expect(pod.urls()).toEqual(others);
  });

  it.each(
    ADAPTERS.map((adapter) => [adapter.metadata.id, adapter] as const),
  )("never touches a real %s import: not when adding a sample, nor when removing one", async (id, adapter) => {
    const { pod, report } = await sparseImport(adapter, adapter.fixtures());
    expect(report.written.length).toBeGreaterThan(0);
    const before = snapshot(pod);
    await expect(sample(adapter, pod)).rejects.toBeInstanceOf(SampleRefusedError);
    expect(snapshot(pod)).toEqual(before);
    const claimed = await Promise.all(
      report.written.map(async ({ url }) => ({
        url,
        etag: (await pod.storage?.head(url))?.etag ?? undefined,
      })),
    );
    expect((await removeSampleData(testPodWriter(pod, id), claimed)).removed).toEqual([]);
    expect(snapshot(pod)).toEqual(before);
  });

  it("refuses before its first write when only its last document holds real data", async () => {
    const pod = await createStorageMemoryPod();
    const order = (await sample(githubAdapter, pod)).map(({ url }) => url);
    const last = order.at(-1) as string;
    const writer = testPodWriter(pod, "github");
    const slug = last.slice(ROOT.length);
    const stored = await writer.read(slug);
    const dataset = new Store([...(stored?.dataset ?? [])]);
    attribute(dataset, `${last}#mine`);
    await writer.write({ slug, dataset, category: "work", forClass: SOFTWARE });
    const before = snapshot(pod);
    await expect(sample(githubAdapter, pod)).rejects.toThrow("your own data");
    expect(snapshot(pod)).toEqual(before);
  });

  it("can be added again over itself", async () => {
    const pod = await createStorageMemoryPod();
    const first = await sample(githubAdapter, pod);
    expect((await sample(githubAdapter, pod)).map(({ url }) => url)).toEqual(
      first.map(({ url }) => url),
    );
  });

  it("refuses to delete real data in a demo run, and stops when cancelled", async () => {
    const pod = await createStorageMemoryPod();
    const writer = testPodWriter(pod, "github");
    const dataset = new Store();
    attribute(dataset, ITEM);
    await writer.write({ slug: "work/items.ttl", dataset, category: "work", forClass: SOFTWARE });
    const adapter = {
      ...githubAdapter,
      import: async (ctx: ImportContext) => {
        await ctx.remove("work/items.ttl");
        return {};
      },
    };
    const run = (signal?: AbortSignal) =>
      runImport({ adapter, podWriter: writer, mode: "demo", refuseRealData: true, signal });
    await expect(run()).rejects.toBeInstanceOf(SampleRefusedError);
    expect(pod.get(FILE)).toBeDefined();
    const abort = new AbortController();
    const stopping = {
      ...writer,
      read: async () => {
        abort.abort(new Error("stop"));
        return undefined;
      },
    };
    await expect(
      runImport({
        ...{ adapter, podWriter: stopping, mode: "demo", refuseRealData: true },
        signal: abort.signal,
      }),
    ).rejects.toThrow("stop");
  });

  it("checks again while writing, for data that arrives after the first check", async () => {
    const pod = await createStorageMemoryPod();
    const writer = testPodWriter(pod, "github");
    let rehearsed = false;
    const adapter = {
      ...githubAdapter,
      import: async (ctx: ImportContext) => {
        if (rehearsed) {
          const mine = new Store();
          attribute(mine, ITEM);
          await writer.write({
            slug: "work/items.ttl",
            dataset: mine,
            category: "work",
            forClass: SOFTWARE,
          });
        }
        rehearsed = true;
        await ctx.remove("work/gone.ttl");
        await ctx.writeBinary({
          slug: "work/file.bin",
          contentType: "application/octet-stream",
          body: new Uint8Array(1),
        });
        const dataset = new Store();
        attribute(dataset, ITEM);
        await ctx.write({ slug: "work/items.ttl", dataset, category: "work", forClass: SOFTWARE });
        await ctx.write({ slug: "work/items.ttl", dataset, category: "work", forClass: SOFTWARE });
        expect(await ctx.read("work/items.ttl")).toBeDefined();
        return {};
      },
    };
    await expect(
      runImport({ adapter, podWriter: writer, mode: "demo", refuseRealData: true }),
    ).rejects.toBeInstanceOf(SampleRefusedError);
    expect(new Provenance(ITEM, pod.dataset(FILE), DataFactory).attributedTo.size).toBe(0);
  });

  it.each([
    undefined,
    '"older"',
  ])("asks before removing a version it did not write (%s)", async (etag) => {
    const writer = stored((dataset) => attribute(dataset, ITEM, DEMO_CONNECTOR.iri));
    const first = await removeSampleData(writer, [{ url: FILE, etag }]);
    expect(first).toEqual({ removed: [], kept: [], changed: [{ url: FILE, etag: '"v1"' }] });
    expect(writer.remove).not.toHaveBeenCalled();
    // The person said yes to that exact version.
    expect((await removeSampleData(writer, first.changed)).removed).toEqual([FILE]);
  });

  it("treats a document that is already gone as removed", async () => {
    const writer = testPodWriter(createMemoryPod(), "github");
    expect(await removeSampleData(writer, [v1(FILE)])).toEqual({
      removed: [FILE],
      kept: [],
      changed: [],
    });
  });

  it("deletes only the version it checked", async () => {
    const writer = stored((dataset) => attribute(dataset, ITEM, DEMO_CONNECTOR.iri));
    expect(await removeSampleData(writer, [v1(FILE)])).toEqual({
      removed: [FILE],
      kept: [],
      changed: [],
    });
    expect(writer.remove).toHaveBeenCalledExactlyOnceWith("work/items.ttl", { ifMatch: '"v1"' });
  });

  it("keeps a document that changed between the check and the delete", async () => {
    const writer = stored((dataset) => attribute(dataset, ITEM, DEMO_CONNECTOR.iri));
    writer.remove.mockRejectedValue(Object.assign(new Error("changed"), { status: 412 }));
    expect(await removeSampleData(writer, [v1(FILE)])).toEqual({
      removed: [],
      kept: [FILE],
      changed: [],
    });
  });

  it.each([
    ["a server refusal", Object.assign(new Error("no"), { status: 403 })],
    ["an unknown failure", undefined],
  ])("reports %s instead of hiding it", async (_name, failure) => {
    const writer = stored((dataset) => attribute(dataset, ITEM, DEMO_CONNECTOR.iri));
    writer.remove.mockRejectedValue(failure);
    await expect(removeSampleData(writer, [v1(FILE)])).rejects.toBe(failure);
  });

  it.each<[string, (dataset: Store) => void]>([
    ["an item with no attribution", (d) => attribute(d, `${FILE}#two`)],
    ["an item made by someone else", (d) => attribute(d, `${FILE}#two`, "https://a.example/me")],
    [
      "an item someone else also worked on",
      (d) => attribute(d, `${FILE}#two`, DEMO_CONNECTOR.iri, "https://a.example/me"),
    ],
    [
      "a note about something the sample never mentions",
      (d) => {
        new PodThing("https://a.example/note", d, DataFactory).name = "Mine";
      },
    ],
  ])("keeps a document holding %s, for a writer that cannot write the rest back", async (_name, add) => {
    const writer = stored((dataset) => {
      attribute(dataset, ITEM, DEMO_CONNECTOR.iri);
      add(dataset);
    });
    expect(await removeSampleData(writer, [v1(FILE)])).toEqual({
      removed: [],
      kept: [FILE],
      changed: [],
    });
    expect(writer.remove).not.toHaveBeenCalled();
  });

  it("removes descriptions of things the sample links to along with it", async () => {
    const writer = stored((dataset) => {
      attribute(dataset, ITEM, DEMO_CONNECTOR.iri);
      new Provenance(ITEM, dataset, DataFactory).derivedFrom.add("https://a.example/linked");
      new PodThing("https://a.example/linked", dataset, DataFactory).name = "Linked";
      new Provenance(DEMO_CONNECTOR.iri, dataset, DataFactory).name = DEMO_CONNECTOR.label;
      new Provenance(FILE, dataset, DataFactory).name = "The document itself";
      dataset.addQuad(
        DataFactory.blankNode(),
        DataFactory.namedNode("http://www.w3.org/2000/01/rdf-schema#label"),
        DataFactory.literal("detail"),
      );
    });
    expect(await removeSampleData(writer, [v1(FILE)])).toEqual({
      removed: [FILE],
      kept: [],
      changed: [],
    });
  });

  it.each([null, 'W/"v1"'])("never deletes without a strong version (%s)", async (etag) => {
    const writer = stored((dataset) => attribute(dataset, ITEM, DEMO_CONNECTOR.iri), { etag });
    expect(await removeSampleData(writer, [v1(FILE)])).toEqual({
      removed: [],
      kept: [FILE],
      changed: [],
    });
    expect(writer.remove).not.toHaveBeenCalled();
  });

  it.each([
    "https://elsewhere.example/integrations/github/work/items.ttl",
    `${TEST_POD_ROOT}notes/mine.ttl`,
    `${TEST_POD_ROOT}integrations/github-else/items.ttl`,
    `${ROOT}../../notes/mine.ttl`,
    `${ROOT}%2e%2e/%2e%2e/notes/mine.ttl`,
    `${ROOT}work/items.ttl#one`,
    `${ROOT}work/items.ttl?version=1`,
    `${ROOT}_provenance.ttl`,
    ROOT,
  ])("neither reads nor deletes %s", async (url) => {
    const writer = stored((dataset) => attribute(dataset, ITEM, DEMO_CONNECTOR.iri));
    expect(await removeSampleData(writer, [v1(url)])).toEqual({
      removed: [],
      kept: [url],
      changed: [],
    });
    expect(writer.read).not.toHaveBeenCalled();
    expect(writer.remove).not.toHaveBeenCalled();
  });

  it("keeps everything when the writer cannot delete", async () => {
    const { read, resolve } = stored(() => {});
    expect(await removeSampleData({ read, resolve }, [v1(FILE)])).toEqual({
      removed: [],
      kept: [FILE],
      changed: [],
    });
  });

  it("stops when cancelled, before deleting", async () => {
    const abort = new AbortController();
    const writer = stored((dataset) => attribute(dataset, ITEM, DEMO_CONNECTOR.iri));
    writer.read.mockImplementationOnce(async () => {
      abort.abort(new Error("stop"));
      return { dataset: new Store(), etag: '"v1"' };
    });
    await expect(removeSampleData(writer, [v1(FILE)], abort.signal)).rejects.toThrow("stop");
    expect(writer.remove).not.toHaveBeenCalled();
  });

  it("takes only the sample items out of a document that holds real ones too", async () => {
    // Such a document used to be kept whole, so its invented items could never be removed.
    const { pod, report } = await demoImport(githubAdapter);
    const writer = testPodWriter(pod, "github");
    const { url } = report.written[0] as { url: string };
    const slug = url.slice(ROOT.length);
    const before = await writer.read(slug);
    const dataset = new Store([...(before?.dataset ?? [])]);
    const [invented] = [...splitSample(url, ROOT, dataset).items];
    attribute(dataset, `${url}#mine`);
    attribute(dataset, `${url}#both`, DEMO_CONNECTOR.iri, "https://a.example/me");
    new Provenance(`${url}#mine`, dataset, DataFactory).derivedFrom.add("https://a.example/linked");
    new PodThing("https://a.example/linked", dataset, DataFactory).name = "Mine";
    await writer.write({ slug, dataset, category: "work-education", forClass: SOFTWARE });
    expect(holdsSampleData(writer, url, pod.dataset(url))).toBe(true);
    // Somebody may have edited the examples, so the first answer is a question.
    const first = await removeSampleData(writer, [v1(url)]);
    expect(first).toMatchObject({ removed: [], kept: [], changed: [{ url, mixed: true }] });
    expect(pod.dataset(url).size).toBe(dataset.size);
    expect((await removeSampleData(writer, first.changed)).removed).toEqual([url]);
    const after = pod.dataset(url);
    expect(after.match(DataFactory.namedNode(invented as string)).size).toBe(0);
    expect(new Provenance(`${url}#mine`, after, DataFactory).name).toBe("Item");
    expect(new Provenance(`${url}#both`, after, DataFactory).attributedTo.size).toBe(2);
    expect(new PodThing("https://a.example/linked", after, DataFactory).name).toBe("Mine");
    // Still attributed to in part, so its name is still needed.
    expect(new Provenance(DEMO_CONNECTOR.iri, after, DataFactory).name).toBe(DEMO_CONNECTOR.label);
    expect(new Provenance(url, after, DataFactory).generatedBy.size).toBeGreaterThan(0);
    expect(holdsSampleData(writer, url, after)).toBe(false);
    // Nothing invented is left, so there is nothing to change.
    expect(await removeSampleData(writer, [v1(url)])).toMatchObject({ removed: [], kept: [url] });
  });
});

it("takes a document apart by who made each item, and what only sample items mention", () => {
  const dataset = new Store();
  const [mine, detail] = [DataFactory.blankNode("mine"), DataFactory.blankNode("detail")];
  const link = (subject: string, object: Parameters<Store["addQuad"]>[2]) =>
    dataset.addQuad(
      DataFactory.namedNode(subject),
      DataFactory.namedNode(`${SCHEMA}about`),
      object,
    );
  attribute(dataset, ITEM, DEMO_CONNECTOR.iri);
  attribute(dataset, `${FILE}#two`);
  link(ITEM, detail);
  link(ITEM, DataFactory.namedNode("https://a.example/shared"));
  link(ITEM, DataFactory.namedNode(`${FILE}#two`));
  link(`${FILE}#two`, DataFactory.namedNode("https://a.example/shared"));
  link(`${FILE}#two`, mine);
  for (const [node, text] of [
    [detail, "Invented detail"],
    [mine, "My detail"],
    [DataFactory.namedNode("https://a.example/shared"), "Shared"],
  ] as const)
    dataset.addQuad(node, DataFactory.namedNode(`${SCHEMA}name`), DataFactory.literal(text));
  // Neither the document itself nor a thing of another site is one of the items.
  for (const one of [FILE, "https://a.example/shared"])
    new Provenance(one, dataset, DataFactory).attributedTo.add(DEMO_CONNECTOR.iri);
  const { items, sample, rest } = splitSample(FILE, ROOT, dataset);
  expect([...items]).toEqual([ITEM]);
  const words = (store: Store) =>
    store
      .getObjects(null, DataFactory.namedNode(`${SCHEMA}name`), null)
      .map(({ value }) => value)
      .sort();
  expect(words(sample)).toEqual(["Invented detail", "Item"]);
  expect(words(rest)).toEqual(["Item", "My detail", "Shared"]);
  expect(sample.size + rest.size).toBe(dataset.size);
});
