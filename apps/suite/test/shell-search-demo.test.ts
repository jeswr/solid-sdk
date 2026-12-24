// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import { NS } from "@jeswr/suite-vocab";
import { DataFactory, Writer } from "n3";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/constants";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoStory } from "../src/lib/demo-pod/story";
import { decodeRef } from "../src/lib/refs";
import { runSearch, type SearchOutcome } from "../src/shell/lib/search-run";
import { createPodSearchSource, type PodSearchSource } from "../src/shell/search/pod-source";

/** Search the demo pod as the shell does: through the same live index as any other storage. */
describe("demo pod search", () => {
  let pod: ReturnType<typeof createDemoPod>;
  const request = vi.fn<typeof fetch>((input, init) => pod.fetch(input, init));
  let source: PodSearchSource;
  const find = async (query: string) => {
    const seen: SearchOutcome[] = [];
    await runSearch(source, query, { signal: new AbortController().signal }, (outcome) => {
      seen.push(outcome);
    });
    const last = seen.at(-1);
    if (last?.kind !== "results") throw new Error("Search failed");
    // The demo is small enough to be read in full.
    expect(last.partial).toBeUndefined();
    return last.results;
  };
  const text = (title: string) =>
    new Promise<string>((resolve, reject) => {
      const writer = new Writer();
      writer.addQuad(
        DataFactory.namedNode(`${DEMO_ROOT}notes/zebra.ttl#it`),
        DataFactory.namedNode(`${NS.RDF}type`),
        DataFactory.namedNode(`${NS.SCHEMA}TextDigitalDocument`),
      );
      writer.addQuad(
        DataFactory.namedNode(`${DEMO_ROOT}notes/zebra.ttl#it`),
        DataFactory.namedNode(`${NS.SCHEMA}name`),
        DataFactory.literal(title),
      );
      writer.end((error, result) => (error ? reject(error) : resolve(result)));
    });
  beforeAll(async () => {
    pod = createDemoPod({ root: DEMO_ROOT, snapshot: await buildDemoStory(Date.now()) });
    source = createPodSearchSource(DEMO_ROOT, request, DEMO_WEBID);
    // Building the story and its index takes a few seconds on a busy machine.
    await find("dinner");
  }, 60_000);

  it("finds the story's items in the apps that own them, within its request budget", async () => {
    expect(request.mock.calls.length).toBeLessThanOrEqual(620);
    for (const [query, app] of [
      ["dinner", "calendar"],
      ["umbrella", "tasks"],
      ["seedlings", "journal"],
      ["packing", "notes"],
      ["maya", "contacts"],
      ["booking", "mail"],
      ["launch plan", "docs"],
      ["lisbon costs", "sheets"],
      ["lisbon weekend", "chat"],
      ["harbour map", "slides"],
      ["budget", "drive"],
    ] as const)
      expect(
        (await find(query)).map((row) => row.app),
        query,
      ).toContain(app);
  });

  it("lists no app working data, and marks everything as the account's own", async () => {
    const rows = await find("lisbon");
    expect(rows.length).toBeGreaterThan(5);
    for (const row of rows) {
      expect(row.title).not.toMatch(/\.ttl$/u);
      expect(row.id).not.toMatch(/\.acl|#rev-|\/(?:agent|settings|inbox)\//u);
      expect(row.detail ?? "").not.toContain("](");
      expect(row.owner).toBe(DEMO_WEBID);
    }
  });

  it("names a Drive file's folder and opens its preview", async () => {
    const file = (await find("budget")).find((row) => row.app === "drive");
    expect(file?.parent).toMatch(/^My Drive/u);
    expect(file?.href).toMatch(/^\/drive\/[pf]\//u);
    expect(decodeRef(file?.href.split("/").at(-1) ?? "")).toBe(file?.id);
  });

  it("opens a person", async () => {
    const [person] = await find("maya quill");
    expect(person).toMatchObject({ title: "Maya Quill", type: "person" });
    expect(person?.href).toMatch(/^\/contacts\/c\//u);
  });

  it("follows an item that is made, renamed and deleted", async () => {
    const url = `${DEMO_ROOT}notes/zebra.ttl`;
    const put = async (title: string) => {
      const response = await pod.fetch(url, {
        method: "PUT",
        headers: { "Content-Type": "text/turtle" },
        body: await text(title),
      });
      expect(response.ok).toBe(true);
      source.changed(url);
    };
    expect(await find("zebra")).toEqual([]);
    await put("Zebra crossing");
    expect(await find("zebra")).toMatchObject([{ title: "Zebra crossing", app: "notes" }]);
    await put("Pelican crossing");
    expect(await find("zebra")).toEqual([]);
    expect((await find("pelican")).map((row) => row.title)).toEqual(["Pelican crossing"]);
    await pod.fetch(url, { method: "DELETE" });
    source.changed(url);
    expect(await find("pelican")).toEqual([]);
  });
});
