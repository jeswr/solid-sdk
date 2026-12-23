// AUTHORED-BY Claude Opus 5.6
import { DEMO_CONNECTOR } from "@jeswr/suite-vocab";
import { DataFactory, Store } from "n3";
import { describe, expect, it, vi } from "vitest";
import { githubAdapter } from "../github/adapter.js";
import { ADAPTERS } from "../registry.js";
import { Provenance } from "./provenance.js";
import { removeSampleData } from "./sample-data.js";
import { createMemoryPod, demoImport, TEST_POD_ROOT, testPodWriter } from "./testing.js";
import type { PodWriter } from "./types.js";
import { PodThing } from "./vocab.js";

const ROOT = `${TEST_POD_ROOT}integrations/github/`;
const FILE = `${ROOT}work/items.ttl`;
const ITEM = `${FILE}#one`;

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
    const { pod, report } = await demoImport(adapter);
    const urls = report.written.map(({ url }) => url);
    const others = pod.urls().filter((url) => !urls.includes(url));
    const result = await removeSampleData(testPodWriter(pod, id), urls);
    expect(result).toEqual({ removed: urls, kept: [] });
    expect(pod.urls()).toEqual(others);
  });

  it("treats a document that is already gone as removed", async () => {
    const writer = testPodWriter(createMemoryPod(), "github");
    expect(await removeSampleData(writer, [FILE, FILE])).toEqual({ removed: [FILE], kept: [] });
  });

  it("deletes only the version it checked", async () => {
    const writer = stored((dataset) => attribute(dataset, ITEM, DEMO_CONNECTOR.iri));
    expect(await removeSampleData(writer, [FILE])).toEqual({ removed: [FILE], kept: [] });
    expect(writer.remove).toHaveBeenCalledExactlyOnceWith("work/items.ttl", { ifMatch: '"v1"' });
  });

  it("keeps a document that changed between the check and the delete", async () => {
    const writer = stored((dataset) => attribute(dataset, ITEM, DEMO_CONNECTOR.iri));
    writer.remove.mockRejectedValue(Object.assign(new Error("changed"), { status: 412 }));
    expect(await removeSampleData(writer, [FILE])).toEqual({ removed: [], kept: [FILE] });
  });

  it.each([
    ["a server refusal", Object.assign(new Error("no"), { status: 403 })],
    ["an unknown failure", undefined],
  ])("reports %s instead of hiding it", async (_name, failure) => {
    const writer = stored((dataset) => attribute(dataset, ITEM, DEMO_CONNECTOR.iri));
    writer.remove.mockRejectedValue(failure);
    await expect(removeSampleData(writer, [FILE])).rejects.toBe(failure);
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
  ])("keeps a document holding %s", async (_name, add) => {
    const writer = stored((dataset) => {
      attribute(dataset, ITEM, DEMO_CONNECTOR.iri);
      add(dataset);
    });
    expect(await removeSampleData(writer, [FILE])).toEqual({ removed: [], kept: [FILE] });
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
    expect(await removeSampleData(writer, [FILE])).toEqual({ removed: [FILE], kept: [] });
  });

  it.each([null, 'W/"v1"'])("never deletes without a strong version (%s)", async (etag) => {
    const writer = stored((dataset) => attribute(dataset, ITEM, DEMO_CONNECTOR.iri), { etag });
    expect(await removeSampleData(writer, [FILE])).toEqual({ removed: [], kept: [FILE] });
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
    expect(await removeSampleData(writer, [url])).toEqual({ removed: [], kept: [url] });
    expect(writer.read).not.toHaveBeenCalled();
    expect(writer.remove).not.toHaveBeenCalled();
  });

  it("keeps everything when the writer cannot delete", async () => {
    const { read, resolve } = stored(() => {});
    expect(await removeSampleData({ read, resolve }, [FILE])).toEqual({
      removed: [],
      kept: [FILE],
    });
  });

  it("stops when cancelled, before deleting", async () => {
    const abort = new AbortController();
    const writer = stored((dataset) => attribute(dataset, ITEM, DEMO_CONNECTOR.iri));
    writer.read.mockImplementationOnce(async () => {
      abort.abort(new Error("stop"));
      return { dataset: new Store(), etag: '"v1"' };
    });
    await expect(removeSampleData(writer, [FILE], abort.signal)).rejects.toThrow("stop");
    expect(writer.remove).not.toHaveBeenCalled();
  });

  it("keeps a real import that followed the sample", async () => {
    const { pod, report } = await demoImport(githubAdapter);
    const writer = testPodWriter(pod, "github");
    const { url } = report.written[0] as { url: string };
    const slug = url.slice(ROOT.length);
    const before = await writer.read(slug);
    const dataset = new Store([...(before?.dataset ?? [])]);
    attribute(dataset, `${url}#mine`);
    await writer.write({
      slug,
      dataset,
      category: "work-education",
      forClass: "https://schema.org/SoftwareSourceCode",
    });
    expect((await removeSampleData(writer, [url])).kept).toEqual([url]);
    expect(pod.get(url)).toBeDefined();
  });
});
