// AUTHORED-BY Claude Opus 5.6
/** Where Drive may act, and reading a pod, a ZIP or a JSON file that is not as expected. */
import { strToU8, zipSync } from "fflate";
import { describe, expect, it, vi } from "vitest";
import {
  createSolidDriveClient,
  type DriveClient,
  DriveError,
  type DriveItem,
} from "@/apps/drive/lib/client/client";
import { listDocuments } from "@/apps/drive/lib/documents/documents";
import {
  mayAddTo,
  mayChange,
  mayDelete,
  mayMove,
  mayShare,
} from "@/apps/drive/lib/documents/rules";
import {
  listTrash,
  restoreItems,
  surveyTree,
  trashItems,
} from "@/apps/drive/lib/operations/operations";
import { indentJson } from "@/apps/drive/lib/preview/json";
import { zipEntries } from "@/apps/drive/lib/preview/zip";
import { formatLocalDay, formatModified } from "@/apps/drive/lib/view/view";
import { loadTitles, withTitles } from "@/apps/drive/state/documents";
import { createDemoPod } from "@/lib/demo-pod/pod";
import { DEMO_ROOT, DEMO_WEBID } from "@/lib/demo-pod/seed";

const at = (path: string) => `${DEMO_ROOT}${path}`;
const DRIVE = at("drive/");
const place = { storageUrl: DEMO_ROOT, driveRoot: DRIVE };

describe("the rules", () => {
  it("keep Drive's own folder, and one that holds it, where they are", () => {
    // Renaming it in All files used to leave My Drive as a page that was not found.
    expect(mayChange(DRIVE, place)).toBe(false);
    expect(mayAddTo(DRIVE, place)).toBe(true);
    const nested = { storageUrl: DEMO_ROOT, driveRoot: at("mine/drive/") };
    expect(mayChange(at("mine/"), nested)).toBe(false);
    expect(mayAddTo(at("mine/"), nested)).toBe(true);
    // A file or folder whose name merely starts the same way is an ordinary one.
    expect(mayChange(at("dri"), place)).toBe(true);
    expect(mayChange(at("drive-old/"), place)).toBe(true);
    // Until Drive's folder is found it cannot be told apart from the others.
    expect(mayChange(DRIVE, { storageUrl: DEMO_ROOT })).toBe(false);
  });

  it("delete a whole document or workbook, but never move one or touch part of an app's data", () => {
    const workbook = { url: at("sheets/budget/"), workbook: true as const };
    expect(mayDelete(workbook, place)).toBe(true);
    expect(mayMove(workbook, place)).toBe(false);
    expect(mayDelete({ url: at("sheets/budget/"), workbookUnknown: true }, place)).toBe(false);
    // Its app's own way: the document's folder goes with it.
    for (const path of ["docs/a.ttl", "slides/a.ttl"]) {
      expect(mayDelete({ url: at(path) }, place), path).toBe(true);
      expect(mayMove({ url: at(path) }, place), path).toBe(false);
    }
    for (const path of [
      "notes/a.ttl",
      "docs/a/",
      "docs/a/updates/b.ttl",
      "settings/",
      "wallet/",
      "drive/",
      "",
    ])
      expect(mayDelete({ url: at(path) }, place), path).toBe(false);
    expect(mayDelete({ url: at("holiday/") }, place)).toBe(true);
  });

  it("share the person's own items, not an app's folder or the top of the pod", () => {
    for (const path of ["", "settings/", "private/x.ttl", "wallet/", "agent/", "photos/"])
      expect(mayShare({ url: at(path) }, place), path).toBe(false);
    for (const path of ["drive/a.txt", "drive/", "holiday/"])
      expect(mayShare({ url: at(path) }, place), path).toBe(true);
    expect(mayShare({ url: at("sheets/budget/"), workbook: true }, place)).toBe(true);
    // Another person's storage decides about its own items.
    expect(mayShare({ url: "https://bob.example/settings/" }, place)).toBe(true);
    expect(mayShare({ url: DEMO_ROOT }, { storageUrl: DEMO_ROOT, driveRoot: DEMO_ROOT })).toBe(
      false,
    );
  });
});

it("the person's own folder beside My Drive goes to the trash and comes back", async () => {
  const pod = createDemoPod({
    root: DEMO_ROOT,
    seed: [
      { path: "drive/a.txt", contentType: "text/plain", body: "a" },
      { path: "holiday/plan.txt", contentType: "text/plain", body: "plan" },
    ],
  });
  const client = createSolidDriveClient({
    storageUrl: DEMO_ROOT,
    webId: DEMO_WEBID,
    fetch: pod.fetch,
  });
  const trashed = await trashItems(client, DRIVE, [await client.stat(at("holiday/"))]);
  expect(trashed.failed).toEqual([]);
  expect(pod.has(at("holiday/plan.txt"))).toBe(false);
  const entries = await listTrash(client, DRIVE);
  expect(entries.map(({ original }) => original)).toEqual([at("holiday/")]);
  expect((await restoreItems(client, DRIVE, entries)).failed).toEqual([]);
  expect(await (await client.read(at("holiday/plan.txt"))).text()).toBe("plan");
});

const refuse = (url: string, status = 403) =>
  new DriveError(
    status === 403 ? "forbidden" : status === 404 ? "not-found" : "failed",
    status,
    url,
  );
const pod = (list: (url: string) => DriveItem[], extra: Partial<DriveClient> = {}) =>
  ({
    storageUrl: DEMO_ROOT,
    list: vi.fn(async (url: string) => list(url)),
    ...extra,
  }) as unknown as DriveClient;

it("a folder that may not be read is left out of the count, which then says there is more", async () => {
  const folder = (path: string): DriveItem => ({ url: at(path), name: path, kind: "folder" });
  const client = pod((url) => {
    if (url === at("drive/shut/")) throw refuse(url);
    if (url !== DRIVE) return [];
    return [folder("drive/shut/"), { url: at("drive/a"), name: "a", kind: "file", size: 4 }];
  });
  expect(await surveyTree(client, DRIVE)).toMatchObject({ bytes: 4, files: 1, partial: true });
  // Nothing can be said about a tree whose top is refused, or while the storage is failing.
  await expect(surveyTree(client, at("drive/shut/"))).rejects.toThrow();
  const failing = pod((url) => {
    if (url === DRIVE) return [folder("drive/x/")];
    throw refuse(url, 500);
  });
  await expect(surveyTree(failing, DRIVE)).rejects.toThrow();
});

it("an unused app has no documents; an unreadable one is reported", async () => {
  const client = pod((url) => {
    if (url === at("docs/")) throw refuse(url, 500);
    if (url !== at("notes/")) throw refuse(url, 404);
    return [{ url: at("notes/a.ttl"), name: "a.ttl", kind: "file" }];
  });
  const { items, failed } = await listDocuments(client);
  expect(items.map(({ url }) => url)).toEqual([at("notes/a.ttl")]);
  expect(failed.map(({ folder }) => folder)).toEqual([at("docs/")]);
});

it("reads every document's title, the newest first, and counts those it could not read", async () => {
  const items = Array.from({ length: 230 }, (_, n) => ({
    url: at(`notes/n${n}.ttl`),
    name: `N${n}`,
    kind: "file" as const,
    app: "notes" as const,
    modified: new Date(1_000 * n),
  }));
  const asked: string[] = [];
  const progress = vi.fn();
  const client = pod(() => [], {
    readRdf: vi.fn(async (url: string) => {
      asked.push(url);
      if (url === at("notes/n0.ttl")) throw refuse(url, 500);
      return undefined;
    }),
  });
  expect(await loadTitles(client, items, undefined, progress)).toBe(1);
  expect(asked).toHaveLength(230);
  expect(asked.slice(0, 200)).not.toContain(at("notes/n29.ttl"));
  expect(asked[0]).toBe(at("notes/n229.ttl"));
  expect(progress).toHaveBeenCalledTimes(2);
  // Only the one that failed is asked for again.
  asked.length = 0;
  await loadTitles(client, items);
  expect(asked).toEqual([at("notes/n0.ttl")]);
  expect(withTitles(client, items)).toHaveLength(230);
});

describe("a ZIP's index", () => {
  const zip = () => zipSync({ "a.txt": strToU8("a"), "b/c.txt": strToU8("c") });
  const End = 22;
  it("is listed", () => expect(zipEntries(zip()).total).toBe(2));
  it("is refused when it claims more entries than the file could hold", () => {
    const small = zip();
    new DataView(small.buffer).setUint16(small.length - End + 8, 65_535, true);
    expect(() => zipEntries(small)).toThrow("too many entries");
  });
  it("is refused when the claim is in the record for large files", () => {
    const base = zip();
    const large = new Uint8Array(56 + 20 + End);
    const view = new DataView(large.buffer);
    const start = base.length - End;
    view.setUint32(0, 0x6064b50, true);
    view.setUint32(32, 4_000_000_000, true);
    view.setUint32(56, 0x7064b50, true);
    view.setUint32(56 + 8, start, true);
    large.set(base.subarray(start), 76);
    const bytes = new Uint8Array(start + large.length);
    bytes.set(base.subarray(0, start));
    bytes.set(large, start);
    expect(() => zipEntries(bytes)).toThrow("too many entries");
  });
});

it("JSON is laid out without changing what it says", () => {
  const text = '{"id":12345678901234567890,"a":1.0,"a":[{},[ ],"x, {y}: \\"z\\""],"n":null}';
  expect(indentJson(text)).toBe(
    [
      "{",
      '  "id": 12345678901234567890,',
      '  "a": 1.0,',
      '  "a": [',
      "    {},",
      "    [],",
      '    "x, {y}: \\"z\\""',
      "  ],",
      '  "n": null',
      "}",
    ].join("\n"),
  );
  expect(indentJson('{"cut":')).toBe('{"cut":');
  const deep = `${"[".repeat(5_000)}${"]".repeat(5_000)}`;
  expect(indentJson(deep)).toBe(deep);
});

it("writes dates the way the reader's own locale does", () => {
  const day = new Date(2026, 9, 5, 23, 30);
  expect(formatLocalDay(day, "de-DE")).toBe(
    new Intl.DateTimeFormat("de-DE", { dateStyle: "medium" }).format(day),
  );
  expect(formatModified(day, new Date(2026, 11, 1), "en-GB")).toBe("5 Oct 2026");
});
