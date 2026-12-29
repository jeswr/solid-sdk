// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { createSolidDriveClient } from "@/apps/drive/lib/client/client";
import {
  asDocument,
  documentApp,
  documentHref,
  listDocuments,
  readDocumentText,
} from "@/apps/drive/lib/documents/documents";
import { keeperOf, mayChange } from "@/apps/drive/lib/documents/rules";
import { hrefFor } from "@/apps/drive/lib/files/urls";
import { surveyTree } from "@/apps/drive/lib/operations/operations";
import { thumbnailLimit } from "@/apps/drive/lib/preview/thumbnail";
import { loadTitles, withTitles } from "@/apps/drive/state/documents";
import { createDemoPod } from "@/lib/demo-pod/pod";
import { DEMO_ROOT, DEMO_WEBID } from "@/lib/demo-pod/seed";
import { buildDemoStory } from "@/lib/demo-pod/story";

const at = (path: string) => `${DEMO_ROOT}${path}`;
const file = (path: string) => ({ url: at(path), kind: "file" as const });

async function story() {
  const pod = createDemoPod({ root: DEMO_ROOT, snapshot: await buildDemoStory(Date.now()) });
  const calls: string[] = [];
  const client = createSolidDriveClient({
    storageUrl: DEMO_ROOT,
    webId: DEMO_WEBID,
    fetch: (input, init) => {
      calls.push(`${init?.method ?? "GET"} ${input instanceof Request ? input.url : input}`);
      return pod.fetch(input, init);
    },
  });
  return { client, calls };
}

describe("documents from the other apps", () => {
  it("belong to the app whose folder holds them, and open there", () => {
    expect(documentApp(file("docs/launch.ttl"), DEMO_ROOT)).toBe("docs");
    expect(documentApp(file("notes/list.ttl"), DEMO_ROOT)).toBe("notes");
    // Parts of a document, archived notes and data elsewhere are not documents.
    expect(documentApp(file("docs/launch/updates/1.ttl"), DEMO_ROOT)).toBeUndefined();
    expect(documentApp(file("drive/data.ttl"), DEMO_ROOT)).toBeUndefined();
    expect(
      documentApp({ url: "https://other.example/docs/a.ttl", kind: "file" }, DEMO_ROOT),
    ).toBeUndefined();
    // A presentation of somebody else's is one by its address; Drive's page checks it.
    expect(
      documentApp({ url: "https://other.example/slides/a.ttl", kind: "file" }, DEMO_ROOT),
    ).toBe("slides");
    const deck = { ...file("slides/a.ttl"), app: "slides" as const };
    expect(hrefFor(deck)).toBe(documentHref("slides", deck.url));
    expect(hrefFor(deck)).toMatch(/^\/slides\?/);
  });

  it("have a readable name until their title is read", () => {
    const named = (path: string) => asDocument({ ...file(path), name: "x" }, DEMO_ROOT).name;
    expect(named("docs/harbour-map-brief.ttl")).toBe("Harbour map brief");
    expect(named("notes/0f8fad5b-d9cb-469f-a165-70867728950e.ttl")).toBe("Note");
  });

  it("are listed with real titles for one request a folder and one a document", async () => {
    const { client, calls } = await story();
    const { items, failed } = await listDocuments(client);
    expect(failed).toEqual([]);
    expect(calls.filter((call) => /\/(?:docs|slides|notes)\/$/.test(call))).toHaveLength(3);
    calls.length = 0;
    await loadTitles(client, items);
    const names = withTitles(client, items).map((item) => item.name);
    for (const title of ["Harbour Map brief", "Harbour Map budget", "Packing for Lisbon"])
      expect(names).toContain(title);
    expect(calls.length).toBeLessThanOrEqual(items.length);
    calls.length = 0;
    await loadTitles(client, items);
    expect(calls).toEqual([]);
  });

  it("read their first words, and never a very large document", async () => {
    const { client, calls } = await story();
    const item = await client.stat(at("docs/harbour-map-brief.ttl"));
    const text = await readDocumentText(client, item);
    expect(text.title).toBe("Harbour Map brief");
    expect(text.excerpt).toMatch(/^Harbour Map\nA website that shows/);
    expect(text.excerpt).not.toContain("<");
    calls.length = 0;
    expect(await readDocumentText(client, { ...item, size: 5_000_000 })).toEqual({});
    expect(calls).toEqual([]);
  });
});

describe("what Drive may change", () => {
  const drive = { storageUrl: DEMO_ROOT, driveRoot: at("drive/") };
  it("is Drive and the person's own folders, not another app's or another person's", () => {
    expect(mayChange(at("drive/Work/"), drive)).toBe(true);
    // A folder inside Drive may share an app's name.
    expect(mayChange(at("drive/photos/"), drive)).toBe(true);
    expect(mayChange(at("holiday/"), drive)).toBe(true);
    for (const path of ["", "docs/", "sheets/a/", "private/", "settings/x.ttl", "contacts-pm/"])
      expect(mayChange(at(path), drive), path).toBe(false);
    expect(mayChange("https://other.example/drive/a.txt", drive)).toBe(false);
  });
  it("holds when Drive is the whole pod", () => {
    const whole = { storageUrl: DEMO_ROOT, driveRoot: DEMO_ROOT };
    expect(mayChange(at("report.txt"), whole)).toBe(true);
    expect(mayChange(at("docs/"), whole)).toBe(false);
  });
  it("names the app to go to", () => {
    expect(keeperOf(at("photos/2026/"), DEMO_ROOT)).toBe("photos");
    expect(keeperOf(at("private/"), DEMO_ROOT)).toBe("suite");
    expect(keeperOf(at("holiday/"), DEMO_ROOT)).toBeUndefined();
  });
});

it("one walk gives the space used and the latest files, trash counted but not shown", async () => {
  const pod = createDemoPod({
    root: DEMO_ROOT,
    seed: [
      { path: "drive/a.txt", contentType: "text/plain", body: "1234", modified: 1000 },
      { path: "drive/in/b.txt", contentType: "text/plain", body: "12", modified: 3000 },
      { path: "drive/.trash/c.txt", contentType: "text/plain", body: "1", modified: 9000 },
    ],
  });
  const client = createSolidDriveClient({ storageUrl: DEMO_ROOT, fetch: pod.fetch });
  const { bytes, recent } = await surveyTree(client, at("drive/"));
  expect(bytes).toBe(7);
  expect(recent.map(({ name, folder }) => [name, folder])).toEqual([
    ["b.txt", at("drive/in/")],
    ["a.txt", at("drive/")],
  ]);
});

it("reads a file for its picture only when its size is known and small enough for the place", () => {
  const photo = { name: "a.jpg", contentType: "image/jpeg", kind: "file" as const };
  expect(thumbnailLimit(photo, "card")).toBeUndefined();
  expect(thumbnailLimit({ ...photo, size: 5e6 }, "card")).toBeGreaterThan(5e6);
  expect(thumbnailLimit({ ...photo, size: 5e6 }, "row")).toBeUndefined();
  expect(thumbnailLimit({ ...photo, size: 5e7 }, "card")).toBeUndefined();
  const clip = { name: "a.mp4", contentType: "video/mp4", kind: "file" as const, size: 1000 };
  expect(thumbnailLimit(clip, "card")).toBeDefined();
  expect(thumbnailLimit(clip, "row")).toBeUndefined();
  expect(thumbnailLimit({ ...clip, app: "docs" }, "card")).toBeUndefined();
});
