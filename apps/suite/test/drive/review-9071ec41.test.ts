// AUTHORED-BY Claude Opus 5.5
/**
 * Review of 9071ec41 (Drive roadmap: ZIP download, Shared column, custom range, clipboard):
 * the library and state fixes. The listing behaviour is in review-9071ec41-ui.test.ts.
 */

import { strFromU8, unzipSync } from "fflate";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  saveBlob: vi.fn(async (_blob: Blob, _name: string, _type?: string) => true),
}));
vi.mock("@/lib/native/save-file", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  saveBlob: mocks.saveBlob,
}));

import {
  createSolidDriveClient,
  type DriveClient,
  type DriveItem,
  ReadLimitError,
} from "../../src/apps/drive/lib/client/client";
import { buildZip, planZip, ZipLimitError } from "../../src/apps/drive/lib/download/zip";
import { gridRowStep } from "../../src/apps/drive/lib/view/grid-nav";
import {
  createCachedLoader,
  SHARED_VARIES,
  sharedSnapshotLabel,
} from "../../src/apps/drive/lib/view/sharing-summary";
import { inModifiedRange, orderedRange } from "../../src/apps/drive/lib/view/view";
import {
  clearCopiedDriveItems,
  copiedDriveItems,
  copiedText,
  copyDriveItems,
  pastableDriveItems,
} from "../../src/apps/drive/state/clipboard";
import { claimNativeSave, releaseNativeSave } from "../../src/apps/drive/state/native-save";
import { clearZipDownloads, startZipDownload } from "../../src/apps/drive/state/zip-downloads";
import { NATIVE_SAVE_LIMIT } from "../../src/lib/native/save-file";

const STORAGE = "https://pod.example/";
const ROOT = `${STORAGE}drive/`;
const FILE = `${ROOT}report.pdf`;
const file = (path: string, size?: number, extra: Partial<DriveItem> = {}): DriveItem => ({
  url: `${ROOT}${path}`,
  name: path.split("/").at(-1) as string,
  kind: "file",
  ...(size === undefined ? {} : { size }),
  ...extra,
});
const folder = (path: string, extra: Partial<DriveItem> = {}): DriveItem => ({
  url: `${ROOT}${path}/`,
  name: path.split("/").at(-1) as string,
  kind: "folder",
  ...extra,
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  mocks.saveBlob.mockReset();
  mocks.saveBlob.mockResolvedValue(true);
  releaseNativeSave();
});

describe("DriveClient bounded reads (M1, L2, L3)", () => {
  function pod(respond: (url: string, init?: RequestInit) => Response) {
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (method !== "GET") return new Response(null, { status: 404 });
      return respond(String(input), init);
    });
    return { fetch, client: createSolidDriveClient({ storageUrl: STORAGE, fetch }) };
  }

  it("a limited read returns a body within the limit and refuses one over it", async () => {
    const { client, fetch } = pod(
      () => new Response("hello", { headers: { "content-type": "text/plain" } }),
    );
    expect(await (await client.read(FILE, { limit: 5 })).text()).toBe("hello");
    await expect(client.read(FILE, { limit: 4 })).rejects.toBeInstanceOf(ReadLimitError);
    // No limit and no signal: the plain read, as before.
    expect(await (await client.read(FILE)).text()).toBe("hello");
    expect(fetch.mock.calls.at(-1)).toEqual([FILE, { cache: "no-store" }]);
  });

  it("a limited read of another storage is allowed on the web path", async () => {
    const { client } = pod(() => new Response("theirs"));
    const foreign = "https://other.example/theirs.txt";
    expect(await (await client.read(foreign, { limit: 10 })).text()).toBe("theirs");
  });

  it("an own-storage read refuses other storages, redirects and oversized bodies", async () => {
    const { client, fetch } = pod((url) =>
      url.endsWith("big.bin") ? new Response("0123456789") : new Response("ok"),
    );
    await expect(
      client.read("https://other.example/theirs.txt", { ownStorage: true }),
    ).rejects.toMatchObject({ kind: "forbidden" });
    expect(await (await client.read(FILE, { ownStorage: true })).text()).toBe("ok");
    expect(fetch.mock.calls.at(-1)?.[1]).toEqual({ redirect: "error", cache: "no-store" });
    await expect(
      client.read(`${ROOT}big.bin`, { ownStorage: true, limit: 4 }),
    ).rejects.toBeInstanceOf(ReadLimitError);
  });

  it("passes the abort signal to every kind of read", async () => {
    const { client, fetch } = pod(() => new Response("ok"));
    const { signal } = new AbortController();
    await client.read(FILE, { signal });
    expect(fetch.mock.calls.at(-1)?.[1]).toEqual({ signal, cache: "no-store" });
    await client.read(FILE, { signal, limit: 10 });
    expect(fetch.mock.calls.at(-1)?.[1]).toEqual({ signal, cache: "no-store" });
    await client.read(FILE, { signal, ownStorage: true });
    expect(fetch.mock.calls.at(-1)?.[1]).toEqual({ redirect: "error", signal, cache: "no-store" });
    await client.readVersion(FILE, { signal });
    expect(fetch.mock.calls.at(-1)?.[1]).toEqual({ signal, cache: "no-store" });
    await client.readLimited(FILE, 10, { signal });
    expect(fetch.mock.calls.at(-1)?.[1]).toEqual({ redirect: "error", signal, cache: "no-store" });
  });
});

describe("ZIP building (M1, L2, L3, L4)", () => {
  const zipPod = (bodies: Record<string, string>, tree: Record<string, DriveItem[]> = {}) => ({
    list: vi.fn(async (url: string) => tree[url] ?? []),
    read: vi.fn(async (url: string, options?: { limit?: number }) => {
      const body = bodies[url];
      if (body === undefined) throw new Error("unreadable");
      if (options?.limit !== undefined && body.length > options.limit)
        throw new ReadLimitError(url);
      return new Blob([body]);
    }),
  });

  it("bounds each read by the bytes still allowed, so an unlisted size never fills memory", async () => {
    const client = zipPod({ [`${ROOT}a.txt`]: "aaaa", [`${ROOT}b.txt`]: "bbbbbbbb" });
    const { signal } = new AbortController();
    const built = buildZip(
      client,
      [
        { url: `${ROOT}a.txt`, path: "a.txt" },
        { url: `${ROOT}b.txt`, path: "b.txt" },
      ],
      { maxBytes: 10, signal, bytesLabel: "10 bytes" },
    );
    const error = await built.catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(ZipLimitError);
    expect((error as Error).message).toBe(
      "A download can hold up to 10 bytes. Choose fewer items.",
    );
    expect(client.read.mock.calls).toEqual([
      [`${ROOT}a.txt`, { limit: 10, signal }],
      [`${ROOT}b.txt`, { limit: 6, signal }],
    ]);
  });

  it("reads inside the signed-in storage only when asked to", async () => {
    const client = zipPod({ [`${ROOT}a.txt`]: "a" });
    await buildZip(client, [{ url: `${ROOT}a.txt`, path: "a.txt" }], { ownStorage: true });
    expect(client.read).toHaveBeenCalledWith(`${ROOT}a.txt`, {
      limit: 500 * 1024 * 1024,
      ownStorage: true,
    });
  });

  it("a cancel aborts the read in progress", async () => {
    const controller = new AbortController();
    const client = zipPod({});
    client.read.mockImplementation(
      (_url, options) =>
        new Promise<Blob>((_resolve, reject) => {
          (options as { signal: AbortSignal }).signal.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError")),
          );
        }),
    );
    const built = buildZip(client, [{ url: `${ROOT}a.txt`, path: "a.txt" }], {
      signal: controller.signal,
    });
    await vi.waitFor(() => expect(client.read).toHaveBeenCalled());
    controller.abort();
    await expect(built).rejects.toThrow();
  });

  it("leaves Sheets workbooks out of a walked folder and of the chosen items", async () => {
    const client = zipPod(
      {},
      {
        [`${ROOT}Trip/`]: [
          file("Trip/plan.md", 1),
          folder("Trip/Budget", { workbook: true }),
          folder("Trip/Maybe", { workbookUnknown: true }),
        ],
      },
    );
    const entries = await planZip(client, [folder("Trip"), folder("Sheet", { workbook: true })]);
    expect(entries.map((entry) => entry.path)).toEqual(["Trip/plan.md"]);
    expect(client.list).toHaveBeenCalledTimes(1);
  });

  it("names a custom byte cap when planning goes over it", async () => {
    const error = await planZip(zipPod({}), [file("a", 8)], {
      maxBytes: 4,
      bytesLabel: "100 MB",
    }).catch((cause: unknown) => cause);
    expect((error as Error).message).toBe("A download can hold up to 100 MB. Choose fewer items.");
  });
});

describe("ZIP download jobs (M1, L9, L10)", () => {
  const items = [file("a.txt", 1), file("b.txt", 1)];
  function jobClient(extra: Partial<DriveClient> = {}) {
    return {
      storageUrl: STORAGE,
      list: vi.fn(async (url: string) =>
        url === `${ROOT}Trip/` ? [file("Trip/x.txt", 1)] : ([] as DriveItem[]),
      ),
      read: vi.fn(async (_url: string, _options?: unknown) => new Blob(["x"])),
      ...extra,
    } as unknown as DriveClient & {
      read: ReturnType<typeof vi.fn>;
      list: ReturnType<typeof vi.fn>;
    };
  }
  async function unzip(blob: Blob) {
    return Object.keys(unzipSync(new Uint8Array(await blob.arrayBuffer()))).map((path) =>
      strFromU8(new TextEncoder().encode(path)),
    );
  }

  it("native: reads inside the storage, under the staging cap, and names that cap", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUITE_TARGET", "native");
    const client = jobClient();
    const job = await startZipDownload(client, items);
    expect(job.status).toBe("done");
    expect(client.read).toHaveBeenCalledWith(`${ROOT}a.txt`, {
      limit: NATIVE_SAVE_LIMIT,
      ownStorage: true,
      signal: expect.any(AbortSignal),
    });
    expect(await unzip(mocks.saveBlob.mock.calls[0]?.[0] as Blob)).toEqual(["a.txt", "b.txt"]);
    const big = await startZipDownload(client, [file("huge.bin", NATIVE_SAVE_LIMIT + 1)]);
    expect(big).toMatchObject({
      status: "failed",
      error: "A download can hold up to 100 MB. Choose fewer items.",
    });
    clearZipDownloads(client);
  });

  it("native: refuses items, or walked files, outside the signed-in storage", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUITE_TARGET", "native");
    const client = jobClient();
    const foreign: DriveItem = { ...file("x"), url: "https://other.example/x" };
    expect(await startZipDownload(client, [foreign])).toMatchObject({
      status: "failed",
      error: "Only items in your own storage can be saved from the app.",
    });
    // A listing that names a member elsewhere never reaches a read.
    client.list.mockResolvedValue([{ ...file("y"), url: "https://other.example/y" }]);
    expect(await startZipDownload(client, [folder("Trip")])).toMatchObject({
      status: "failed",
      error: "Only items in your own storage can be saved from the app.",
    });
    expect(client.read).not.toHaveBeenCalled();
    // The guard is released after a refusal.
    expect(claimNativeSave()).toBe(true);
    releaseNativeSave();
    clearZipDownloads(client);
  });

  it("native: one save at a time, shared with single-file saves", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUITE_TARGET", "native");
    const client = jobClient();
    expect(claimNativeSave()).toBe(true);
    expect(claimNativeSave()).toBe(false);
    expect(await startZipDownload(client, items)).toMatchObject({
      status: "failed",
      error: "Another download is being saved. Try again when it finishes.",
    });
    releaseNativeSave();
    let finish!: (saved: boolean) => void;
    mocks.saveBlob.mockReturnValueOnce(
      new Promise<boolean>((resolve) => {
        finish = resolve;
      }),
    );
    const first = startZipDownload(client, items);
    await vi.waitFor(() => expect(mocks.saveBlob).toHaveBeenCalledOnce());
    expect(claimNativeSave()).toBe(false);
    finish(true);
    await first;
    expect(claimNativeSave()).toBe(true);
    clearZipDownloads(client);
  });

  it("a dismissed share sheet is reported as cancelled, not downloaded", async () => {
    mocks.saveBlob.mockResolvedValueOnce(false);
    const client = jobClient();
    expect((await startZipDownload(client, items)).status).toBe("cancelled");
    clearZipDownloads(client);
  });
});

describe("Shared column summary (M2, L8)", () => {
  const Me = "https://pod.example/profile#me";
  const state = {
    link: "none" as const,
    groups: [],
    people: [{ webId: Me, role: "owner" as const, inherited: false, explicit: true, sources: [] }],
  };

  it("a folder whose contents have other access is never shown as private", () => {
    expect(sharedSnapshotLabel({ state, contentsDiffer: true }, Me)).toBe(SHARED_VARIES);
    expect(sharedSnapshotLabel({ state, contentsDiffer: false }, Me)).toBe("—");
  });

  it("caches some answers for less time, so a failure is asked again soon", async () => {
    let now = 0;
    const read = vi.fn(async (key: string) => (key === "bad" ? "Unknown" : "Link"));
    const loader = createCachedLoader(read, {
      ttl: 60_000,
      ttlFor: (value) => (value === "Unknown" ? 5_000 : 60_000),
      now: () => now,
    });
    await loader.load("bad");
    await loader.load("good");
    now = 4_999;
    expect(loader.peek("bad")).toEqual({ value: "Unknown" });
    now = 5_000;
    expect(loader.peek("bad")).toBeUndefined();
    expect(loader.peek("good")).toEqual({ value: "Link" });
    await loader.load("bad");
    expect(read).toHaveBeenCalledTimes(3);
  });
});

describe("Custom range (L11)", () => {
  it("reads a reversed range earlier day first, and drops unreadable bounds", () => {
    expect(orderedRange({ from: "2026-11-10", to: "2026-11-01" })).toEqual({
      from: "2026-11-01",
      to: "2026-11-10",
    });
    expect(orderedRange({ from: "2026-11-01", to: "soon" })).toEqual({ from: "2026-11-01" });
    expect(orderedRange({ to: "2026-11-01" })).toEqual({ to: "2026-11-01" });
    expect(orderedRange({})).toEqual({});
  });

  it("a reversed range still matches the days between its bounds", () => {
    const now = new Date(2026, 11, 2);
    const range = { from: "2026-11-10", to: "2026-11-01" };
    expect(inModifiedRange(new Date(2026, 10, 5), "custom", now, range)).toBe(true);
    expect(inModifiedRange(new Date(2026, 10, 11), "custom", now, range)).toBe(false);
  });
});

describe("Grouped grid rows (L7)", () => {
  // Four columns: Today has 2 cards, Yesterday 4, then an empty section and 5 earlier cards.
  const sections = [
    { size: 2, columns: 4 },
    { size: 4, columns: 4 },
    { size: 0, columns: 4 },
    { size: 5, columns: 4 },
  ];

  it("moves down into the next section in the same column", () => {
    expect(gridRowStep(sections, 0, 1)).toBe(2);
    expect(gridRowStep(sections, 1, 1)).toBe(3);
    // Past the empty section, into Earlier's first row.
    expect(gridRowStep(sections, 5, 1)).toBe(9);
    // Within a section: the next row, or its last card when that row is shorter.
    expect(gridRowStep(sections, 6, 1)).toBe(10);
    expect(gridRowStep(sections, 9, 1)).toBe(10);
    // Nowhere further down.
    expect(gridRowStep(sections, 10, 1)).toBe(10);
  });

  it("moves up into the previous section's last row in the same column", () => {
    expect(gridRowStep(sections, 2, -1)).toBe(0);
    expect(gridRowStep(sections, 5, -1)).toBe(1);
    expect(gridRowStep(sections, 10, -1)).toBe(6);
    expect(gridRowStep(sections, 6, -1)).toBe(2);
    expect(gridRowStep(sections, 0, -1)).toBe(0);
    expect(gridRowStep(sections, 99, -1)).toBe(99);
  });

  it("uses each section's own column count, and treats a zero count as one", () => {
    const mixed = [
      { size: 3, columns: 3 },
      { size: 3, columns: 0 },
    ];
    expect(gridRowStep(mixed, 2, 1)).toBe(3);
    expect(gridRowStep(mixed, 3, -1)).toBe(0);
    expect(gridRowStep(mixed, 3, 1)).toBe(4);
  });
});

describe("Drive clipboard (L5)", () => {
  const client = {} as DriveClient;
  const copied = [file("a.txt", 1)];

  it("writes the copied links to the system clipboard", () => {
    const writeText = vi.fn(async (_text: string) => undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    copyDriveItems(client, copied);
    expect(writeText).toHaveBeenCalledWith(copiedText(copied));
    expect(copiedDriveItems(client)).toEqual(copied);
    clearCopiedDriveItems(client);
  });

  it("survives a refused or missing clipboard", async () => {
    vi.stubGlobal("navigator", {
      clipboard: { writeText: vi.fn(async () => Promise.reject(new Error("no"))) },
    });
    copyDriveItems(client, copied);
    vi.stubGlobal("navigator", {
      get clipboard(): never {
        throw new Error("blocked");
      },
    });
    copyDriveItems(client, copied);
    vi.stubGlobal("navigator", {});
    copyDriveItems(client, copied);
    expect(copiedDriveItems(client)).toEqual(copied);
    clearCopiedDriveItems(client);
  });

  it("pastes only while the clipboard still holds this copy", () => {
    vi.stubGlobal("navigator", {});
    expect(pastableDriveItems(client, undefined)).toEqual([]);
    copyDriveItems(client, copied);
    const data = (types: string[], text = "") => ({ types, getData: () => text });
    expect(pastableDriveItems(client, null)).toEqual(copied);
    expect(pastableDriveItems(client, data(["Files"]))).toEqual(copied);
    expect(pastableDriveItems(client, data(["text/plain"], copiedText(copied)))).toEqual(copied);
    // Something else copied since: the stale Drive copy is forgotten.
    expect(pastableDriveItems(client, data(["text/html"]))).toEqual([]);
    expect(copiedDriveItems(client)).toEqual([]);
    copyDriveItems(client, copied);
    expect(pastableDriveItems(client, data(["text/plain"], "https://elsewhere.example/"))).toEqual(
      [],
    );
    expect(pastableDriveItems(client, data([]))).toEqual([]);
  });
});
