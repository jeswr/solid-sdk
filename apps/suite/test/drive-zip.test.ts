// AUTHORED-BY Claude Fable 5.2
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it, vi } from "vitest";
import type { DriveItem } from "../src/apps/drive/lib/client/client";
import {
  buildZip,
  planZip,
  uniqueZipName,
  ZipLimitError,
  zipFileName,
} from "../src/apps/drive/lib/download/zip";

const ROOT = "https://pod.example/drive/";
const file = (path: string, size = 1, extra: Partial<DriveItem> = {}): DriveItem => ({
  url: `${ROOT}${path}`,
  name: decodeURIComponent(path.split("/").at(-1) as string),
  kind: "file",
  size,
  ...extra,
});
const folder = (path: string): DriveItem => ({
  url: `${ROOT}${path}/`,
  name: path.split("/").at(-1) as string,
  kind: "folder",
});
function pod(tree: Record<string, DriveItem[]>, bodies: Record<string, string> = {}) {
  return {
    list: vi.fn(async (url: string) => tree[url] ?? []),
    read: vi.fn(async (url: string) => {
      if (!(url in bodies)) throw new Error("unreadable");
      return new Blob([bodies[url] as string]);
    }),
  };
}
async function unzip(blob: Blob) {
  const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
  return Object.fromEntries(Object.entries(files).map(([path, data]) => [path, strFromU8(data)]));
}

describe("ZIP names", () => {
  it("de-duplicates names, ignoring case, before the extension chain", () => {
    const taken = new Set<string>();
    expect(uniqueZipName("Report.tar.gz", "file", taken)).toBe("Report.tar.gz");
    expect(uniqueZipName("report.tar.gz", "file", taken)).toBe("report (1).tar.gz");
    expect(uniqueZipName("Report.tar.gz", "file", taken)).toBe("Report (2).tar.gz");
    expect(uniqueZipName("Photos", "folder", taken)).toBe("Photos");
    expect(uniqueZipName("photos", "folder", taken)).toBe("photos (1)");
  });

  it("never lets a name climb out of, or nest inside, the archive", () => {
    const taken = new Set<string>();
    expect(uniqueZipName("../../etc/passwd", "file", taken)).toBe("..-..-etc-passwd");
    expect(uniqueZipName("a\\b:c", "file", taken)).toBe("a-b-c");
    expect(uniqueZipName("..", "folder", taken)).toBe("folder");
    expect(uniqueZipName("", "file", taken)).toBe("file");
    expect(uniqueZipName(" ", "file", taken)).toBe("file (1)");
  });

  it("names the archive after a single folder", () => {
    expect(zipFileName([folder("Holiday")])).toBe("Holiday.zip");
    expect(zipFileName([file("a.txt")])).toBe("Drive files.zip");
    expect(zipFileName([folder("A"), folder("B")])).toBe("Drive files.zip");
    expect(zipFileName([])).toBe("Drive files.zip");
  });
});

describe("planZip", () => {
  it("walks folders recursively, keeps empty folders and skips hidden names", async () => {
    const client = pod({
      [`${ROOT}Trip/`]: [
        file("Trip/plan.md", 4),
        file("Trip/.acl"),
        file("Trip/notes.acl"),
        folder("Trip/Photos"),
        folder("Trip/Empty"),
        folder("Trip/.trash"),
      ],
      [`${ROOT}Trip/Photos/`]: [file("Trip/Photos/a.jpg", 9)],
    });
    const entries = await planZip(client, [folder("Trip"), file("top.txt", 2)]);
    expect(entries.map(({ path, url }) => [path, url])).toEqual([
      ["Trip/plan.md", `${ROOT}Trip/plan.md`],
      ["Trip/Photos/a.jpg", `${ROOT}Trip/Photos/a.jpg`],
      ["Trip/Empty/", undefined],
      ["top.txt", `${ROOT}top.txt`],
    ]);
    expect(client.list).not.toHaveBeenCalledWith(`${ROOT}Trip/.trash/`, undefined);
  });

  it("de-duplicates same-named items chosen from different folders", async () => {
    const entries = await planZip(pod({}), [file("a/notes.txt"), file("b/notes.txt")]);
    expect(entries.map(({ path }) => path)).toEqual(["notes.txt", "notes (1).txt"]);
  });

  it.each([
    ["files", { maxFiles: 2 }],
    ["bytes", { maxBytes: 10 }],
    ["depth", { maxDepth: 1 }],
  ] as const)("stops at the %s cap", async (limit, limits) => {
    const client = pod({
      [`${ROOT}A/`]: [file("A/1", 4), file("A/2", 4), folder("A/B")],
      [`${ROOT}A/B/`]: [file("A/B/3", 4)],
    });
    const error = await planZip(client, [folder("A")], limits).catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(ZipLimitError);
    expect((error as ZipLimitError).limit).toBe(limit);
    expect((error as Error).message).toMatch(/1,000 files|500 MB|nested too deeply/);
  });

  it("stops walking once cancelled and passes the signal to each listing", async () => {
    const controller = new AbortController();
    const client = pod({ [`${ROOT}A/`]: [folder("A/B")], [`${ROOT}A/B/`]: [file("A/B/1")] });
    client.list.mockImplementationOnce(async () => {
      controller.abort();
      return [folder("A/B")];
    });
    await expect(planZip(client, [folder("A")], { signal: controller.signal })).rejects.toThrow();
    expect(client.list).toHaveBeenCalledTimes(1);
    expect(client.list).toHaveBeenCalledWith(`${ROOT}A/`, { signal: controller.signal });
  });
});

describe("buildZip", () => {
  it("adds files one at a time and reports progress", async () => {
    const client = pod(
      {},
      { [`${ROOT}a.txt`]: "alpha", [`${ROOT}d/b.txt`]: "", [`${ROOT}old.txt`]: "old" },
    );
    const progress: [number, number][] = [];
    const { blob, failed } = await buildZip(
      client,
      [
        { url: `${ROOT}a.txt`, path: "a.txt", modified: new Date(2026, 10, 3) },
        { url: `${ROOT}d/b.txt`, path: "d/b.txt" },
        { url: undefined, path: "empty/" },
        { url: `${ROOT}old.txt`, path: "old.txt", modified: new Date(1975, 0, 1) },
      ],
      { onProgress: ({ done, total }) => progress.push([done, total]) },
    );
    expect(failed).toEqual([]);
    expect(blob.type).toBe("application/zip");
    expect(await unzip(blob)).toEqual({
      "a.txt": "alpha",
      "d/b.txt": "",
      "empty/": "",
      "old.txt": "old",
    });
    expect(progress).toEqual([
      [1, 3],
      [2, 3],
      [3, 3],
    ]);
  });

  it("splits a large file into slices without changing its bytes", async () => {
    const body = "x".repeat(4 * 1024 * 1024 + 10);
    const client = pod({}, { [`${ROOT}big.bin`]: body });
    const { blob } = await buildZip(client, [{ url: `${ROOT}big.bin`, path: "big.bin" }]);
    expect((await unzip(blob))["big.bin"]).toHaveLength(body.length);
  });

  it("leaves out a file that cannot be read and names it", async () => {
    const client = pod({}, { [`${ROOT}a.txt`]: "alpha" });
    const { blob, failed } = await buildZip(client, [
      { url: `${ROOT}a.txt`, path: "a.txt" },
      { url: `${ROOT}gone.txt`, path: "gone.txt" },
    ]);
    expect(failed).toEqual(["gone.txt"]);
    expect(Object.keys(await unzip(blob))).toEqual(["a.txt"]);
  });

  it("fails when nothing could be read, and when the bytes exceed the cap", async () => {
    await expect(buildZip(pod({}), [{ url: `${ROOT}gone.txt`, path: "gone.txt" }])).rejects.toThrow(
      "None of the files could be read",
    );
    const client = pod({}, { [`${ROOT}a.txt`]: "alpha" });
    await expect(
      buildZip(client, [{ url: `${ROOT}a.txt`, path: "a.txt" }], { maxBytes: 4 }),
    ).rejects.toBeInstanceOf(ZipLimitError);
    expect((await buildZip(pod({}), [])).failed).toEqual([]);
  });

  it("stops between files when cancelled", async () => {
    const controller = new AbortController();
    const client = pod({}, { [`${ROOT}a.txt`]: "alpha", [`${ROOT}b.txt`]: "beta" });
    const built = buildZip(
      client,
      [
        { url: `${ROOT}a.txt`, path: "a.txt" },
        { url: `${ROOT}b.txt`, path: "b.txt" },
      ],
      { signal: controller.signal, onProgress: () => controller.abort() },
    );
    await expect(built).rejects.toThrow();
    expect(client.read).toHaveBeenCalledTimes(1);
  });

  it("stops during a read that finishes after cancelling", async () => {
    const controller = new AbortController();
    const client = pod({}, { [`${ROOT}a.txt`]: "alpha" });
    client.read.mockImplementationOnce(async () => {
      controller.abort();
      return new Blob(["alpha"]);
    });
    await expect(
      buildZip(client, [{ url: `${ROOT}a.txt`, path: "a.txt" }], { signal: controller.signal }),
    ).rejects.toThrow();
  });
});
