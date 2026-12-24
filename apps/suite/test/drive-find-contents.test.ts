// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { strToU8, zipSync } from "fflate";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DriveClient, DriveItem } from "../src/apps/drive/lib/client/client";
import {
  MAX_READ_BYTES,
  MAX_READS,
  readableLimit,
  searchInside,
  TEXT_KEPT,
} from "../src/apps/drive/lib/find/contents";
import { listFolders, MAX_FOLDERS, matchFolders } from "../src/apps/drive/lib/find/folders";

const ROOT = "https://pod.example/drive/";
const MB = 1024 * 1024;
const TYPES: Record<string, string> = {
  txt: "text/plain",
  md: "text/markdown",
  csv: "text/csv",
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  png: "image/png",
};
let day = 0;
const file = (name: string, change: Partial<DriveItem> = {}): DriveItem => {
  day += 1;
  return {
    url: `${ROOT}${name}`,
    name,
    kind: "file",
    contentType: TYPES[name.split(".").pop() as string] ?? "text/plain",
    size: 10,
    etag: `"${name}"`,
    // Each file is older than the one before.
    modified: new Date(Date.UTC(2026, 0, 100 - (day % 90))),
    ...change,
  };
};
const undated = (name: string): DriveItem => {
  const { modified: _, ...item } = file(name);
  return item;
};
const live = () => new AbortController().signal;

/** A client that reads from `bodies`, by name; anything else can't be read. */
function reader(bodies: Record<string, BlobPart>) {
  const readLimited = vi.fn<DriveClient["readLimited"]>(async (url) => {
    const body = bodies[url.slice(ROOT.length)];
    if (body === undefined) throw new Error("unreadable");
    return new Blob([body]);
  });
  return { client: { readLimited } as unknown as DriveClient, readLimited };
}

afterEach(() => vi.restoreAllMocks());

const types = strToU8(
  '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
);

describe("which files are looked in", () => {
  it("takes text, PDFs and Office files, up to a size, and nothing else", () => {
    expect(readableLimit(file("a.txt"))).toBe(MB);
    expect(readableLimit(file("a.csv"))).toBe(MB);
    expect(readableLimit(file("a.docx"))).toBe(8 * MB);
    expect(readableLimit(file("a.pdf"))).toBe(10 * MB);
    expect(readableLimit(file("a.png"))).toBeUndefined();
    expect(readableLimit(file("a.txt", { kind: "folder" }))).toBeUndefined();
  });
});

const drawing = "BT /F1 10 Tf (lantern in a PDF) Tj ET";
const pdf = `1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
  2 0 obj << /Kids [3 0 R] >> endobj
  3 0 obj << /Type /Page /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj
  4 0 obj << /Length ${drawing.length} >> stream\n${drawing}\nendstream endobj
  5 0 obj << /Type /Font /Subtype /Type1 >> endobj`;

describe("searching inside files", () => {
  it("finds every word in any order, and shows the line", async () => {
    const { client, readLimited } = reader({
      "one.txt": "The budget\nfor the   harbour",
      "two.md": "# Harbour\nNothing about money",
      "photo.png": "budget harbour",
    });
    const files = [file("one.txt"), file("two.md"), file("photo.png")];
    const found = await searchInside(client, files, ["harbour", "budget"], { signal: live() });
    expect(found.unsearched).toBe(0);
    expect(found.hits.map(({ item, excerpt }) => [item.name, excerpt.text])).toEqual([
      ["one.txt", "The budget for the harbour"],
    ]);
    expect(readLimited).toHaveBeenCalledTimes(2);
    expect(readLimited).toHaveBeenCalledWith(files[0]?.url, MB, { signal: expect.anything() });
  });

  it("reads Word, PowerPoint and PDF files", async () => {
    const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
    const word = zipSync({
      "[Content_Types].xml": types,
      "word/document.xml": strToU8(
        `<w:document xmlns:w="${W}"><w:body><w:p><w:r><w:t>lantern in Word</w:t></w:r></w:p></w:body></w:document>`,
      ),
    });
    const P = "http://schemas.openxmlformats.org/presentationml/2006/main";
    const D = "http://schemas.openxmlformats.org/drawingml/2006/main";
    const slide = (text: string) =>
      strToU8(
        `<p:sld xmlns:p="${P}" xmlns:a="${D}"><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:sld>`,
      );
    // The word is on a slide that a preview would no longer show.
    const slides = Object.fromEntries(
      Array.from({ length: 40 }, (_, n) => [
        `ppt/slides/slide${n + 1}.xml`,
        slide(n === 39 ? "lantern on slide 40" : "other"),
      ]),
    );
    const { client } = reader({
      "a.docx": word as BlobPart,
      "b.pptx": zipSync({ "[Content_Types].xml": types, ...slides }) as BlobPart,
      "c.pdf": pdf,
      "broken.docx": "not a document",
    });
    const files = [file("a.docx"), file("b.pptx"), file("c.pdf"), file("broken.docx")];
    const { hits, unsearched } = await searchInside(client, files, ["lantern"], { signal: live() });
    expect(hits.map(({ item }) => item.name)).toEqual(["a.docx", "b.pptx", "c.pdf"]);
    expect(unsearched).toBe(1);
  });

  it("reports hits as they come, newest file first whichever was read first", async () => {
    let release!: () => void;
    const slow = new Promise<void>((resolve) => {
      release = resolve;
    });
    const readLimited = vi.fn(async (url: string) => {
      if (url.endsWith("new.txt")) await slow;
      return new Blob(["lantern"]);
    });
    const client = { readLimited } as unknown as DriveClient;
    const files = [
      undated("undated.txt"),
      undated("undated too.txt"),
      file("old.txt", { modified: new Date(1000) }),
      file("new.txt", { modified: new Date(2000) }),
    ];
    const seen: string[][] = [];
    const search = searchInside(client, files, ["lantern"], {
      signal: live(),
      onHits: (hits) => {
        seen.push(hits.map(({ item }) => item.name));
        if (hits.length === 3) release();
      },
    });
    expect((await search).hits.map(({ item }) => item.name)).toEqual([
      "new.txt",
      "old.txt",
      "undated.txt",
      "undated too.txt",
    ]);
    expect(seen[0]).toHaveLength(1);
    expect(seen.at(-1)).toHaveLength(4);
  });

  it("reads a file again only when it has changed, and never for another account", async () => {
    const bodies: Record<string, string> = { "a.txt": "lantern" };
    const first = reader(bodies);
    const item = file("a.txt");
    const search = (client: DriveClient, one: DriveItem, word: string) =>
      searchInside(client, [one], [word], { signal: live() }).then(({ hits }) => hits.length);
    expect(await search(first.client, item, "lantern")).toBe(1);
    expect(await search(first.client, item, "wall")).toBe(0);
    expect(first.readLimited).toHaveBeenCalledTimes(1);
    bodies["a.txt"] = "wall";
    expect(await search(first.client, { ...item, etag: '"2"' }, "wall")).toBe(1);
    expect(first.readLimited).toHaveBeenCalledTimes(2);
    // Without a version of its own, the date and size tell.
    const { etag: _, ...plain } = item;
    await search(first.client, plain, "wall");
    await search(first.client, { ...plain, size: 11 }, "wall");
    expect(first.readLimited).toHaveBeenCalledTimes(4);
    const second = reader(bodies);
    expect(await search(second.client, item, "wall")).toBe(1);
    expect(second.readLimited).toHaveBeenCalledTimes(1);
  });

  it("counts what is too large or can't be read, and searches the rest", async () => {
    const readLimited = vi.fn(async (url: string) => {
      if (url.endsWith("gone.txt")) throw new Error("gone");
      if (url.endsWith("grew.txt")) return undefined;
      return new Blob(["lantern"]);
    });
    const client = { readLimited } as unknown as DriveClient;
    const files = [
      file("huge.txt", { size: 2 * MB }),
      file("gone.txt"),
      file("grew.txt"),
      { url: `${ROOT}fine.txt`, name: "fine.txt", kind: "file" as const },
    ];
    const { hits, unsearched } = await searchInside(client, files, ["lantern"], { signal: live() });
    expect(hits.map(({ item }) => item.name)).toEqual(["fine.txt"]);
    expect(unsearched).toBe(3);
    expect(readLimited).toHaveBeenCalledTimes(3);
  });

  it("stops at a number of files, and at an amount, in one search", async () => {
    const readLimited = vi.fn(async () => new Blob(["lantern"]));
    const client = { readLimited } as unknown as DriveClient;
    const many = Array.from({ length: MAX_READS + 5 }, (_, n) => file(`${n}.txt`));
    expect((await searchInside(client, many, ["lantern"], { signal: live() })).unsearched).toBe(5);
    expect(readLimited).toHaveBeenCalledTimes(MAX_READS);
    // The next search goes on where this one stopped.
    expect((await searchInside(client, many, ["lantern"], { signal: live() })).unsearched).toBe(0);
    readLimited.mockClear();
    const large = Array.from({ length: 8 }, (_, n) => file(`${n}.pdf`, { size: 9 * MB }));
    readLimited.mockImplementation(async () => new Blob([pdf]));
    const { unsearched } = await searchInside(client, large, ["x"], { signal: live() });
    expect(readLimited).toHaveBeenCalledTimes(Math.floor(MAX_READ_BYTES / (9 * MB)));
    expect(unsearched).toBe(2);
  });

  // It said "No results" for a word in a scanned contract, as if the file didn't have it.
  it("counts a file whose words it could not see, unless they were found", async () => {
    const scan =
      "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj 2 0 obj << /Type /Page >> endobj";
    const { client } = reader({
      "scan.pdf": scan,
      "long.txt": `start ${"x ".repeat(TEXT_KEPT / 2)}lantern`,
      "short.txt": "start",
    });
    const files = [file("scan.pdf"), file("long.txt"), file("short.txt")];
    const count = async (word: string) =>
      (await searchInside(client, files, [word], { signal: live() })).unsearched;
    expect(await count("lantern")).toBe(2);
    expect(await count("start")).toBe(1);
  });

  it("tries a file again when its reader couldn't be loaded", async () => {
    vi.doMock("../src/apps/drive/lib/find/pdf-reader", () => ({
      readPdf: async () => ({ text: "", complete: false, retry: true }),
    }));
    try {
      const { client, readLimited } = reader({ "a.pdf": pdf });
      const search = () => searchInside(client, [file("a.pdf")], ["lantern"], { signal: live() });
      expect((await search()).unsearched).toBe(1);
      vi.doUnmock("../src/apps/drive/lib/find/pdf-reader");
      vi.resetModules();
      expect((await search()).hits).toHaveLength(1);
      expect(readLimited).toHaveBeenCalledTimes(2);
    } finally {
      vi.doUnmock("../src/apps/drive/lib/find/pdf-reader");
    }
  });

  it("counts files of unknown size as large until they are read", async () => {
    const body = "x".repeat(9 * MB);
    const readLimited = vi.fn(async () => new Blob([body]));
    const client = { readLimited } as unknown as DriveClient;
    const files = Array.from({ length: 20 }, (_, n) => {
      const { size, ...item } = file(`${n}.pdf`);
      return item;
    });
    await searchInside(client, files, ["x"], { signal: live() });
    expect(readLimited.mock.calls.length * 9 * MB).toBeLessThanOrEqual(MAX_READ_BYTES);
  });

  it("reads UTF-16 text by its mark, and a file without a version every time", async () => {
    const utf16 = (little: boolean) => {
      const view = new DataView(new ArrayBuffer(16));
      for (const [n, letter] of [..."\ufefflantern"].entries())
        view.setUint16(2 * n, letter.charCodeAt(0), little);
      return view.buffer;
    };
    const { client, readLimited } = reader({ "le.txt": utf16(true), "be.txt": utf16(false) });
    const plain = (name: string) => ({ url: `${ROOT}${name}`, name, kind: "file" as const });
    const files = [plain("le.txt"), plain("be.txt")];
    for (let n = 0; n < 2; n += 1)
      expect(
        (await searchInside(client, files, ["lantern"], { signal: live() })).hits,
      ).toHaveLength(2);
    expect(readLimited).toHaveBeenCalledTimes(4);
  });

  it("keeps the start of a long file, and forgets the oldest files", async () => {
    const long = `${"x ".repeat(TEXT_KEPT / 2)}lantern`;
    const readLimited = vi.fn(async () => new Blob([long]));
    const client = { readLimited } as unknown as DriveClient;
    const files = Array.from({ length: 102 }, (_, n) => file(`long${n}.txt`));
    const { hits } = await searchInside(client, files, ["lantern"], { signal: live() });
    expect(hits).toEqual([]);
    await searchInside(client, files.slice(-1), ["x"], { signal: live() });
    expect(readLimited).toHaveBeenCalledTimes(102);
    await searchInside(client, files, ["x"], { signal: live() });
    expect(readLimited.mock.calls.length).toBeGreaterThan(102);
  });

  it("stops when the search is given up", async () => {
    const controller = new AbortController();
    const readLimited = vi.fn(async () => {
      controller.abort();
      return new Blob(["lantern"]);
    });
    const client = { readLimited } as unknown as DriveClient;
    const files = Array.from({ length: 9 }, (_, n) => file(`s${n}.txt`));
    const onHits = vi.fn();
    await expect(
      searchInside(client, files, ["lantern"], { signal: controller.signal, onHits }),
    ).rejects.toThrow();
    expect(onHits).not.toHaveBeenCalled();
    expect(readLimited.mock.calls.length).toBeLessThanOrEqual(4);
  });
});

describe("finding a folder", () => {
  const folder = (url: string): DriveItem => ({
    url,
    name: decodeURIComponent(url.split("/").at(-2) as string),
    kind: "folder",
  });
  const lister = (tree: Record<string, DriveItem[]>) => {
    const list = vi.fn(async (url: string) => {
      const children = tree[url];
      if (!children) throw new Error("unreadable");
      return children;
    });
    return { client: { list } as unknown as DriveClient, list };
  };

  it("walks every folder with its path, without files, workbooks or hidden folders", async () => {
    const work = folder(`${ROOT}Work/`);
    const { client, list } = lister({
      [ROOT]: [
        work,
        file("a.txt"),
        folder(`${ROOT}.trash/`),
        { ...folder(`${ROOT}Sheet/`), workbook: true } as DriveItem,
      ],
      [work.url]: [folder(`${ROOT}Work/Plans/`)],
      [`${ROOT}Work/Plans/`]: [],
    });
    const onFound = vi.fn();
    expect(await listFolders(client, ROOT, { signal: live(), onFound })).toEqual({
      folders: [
        { url: work.url, name: "Work", path: ["My Drive"] },
        { url: `${ROOT}Work/Plans/`, name: "Plans", path: ["My Drive", "Work"] },
      ],
      partial: false,
    });
    expect(onFound).toHaveBeenCalledTimes(3);
    expect(list).toHaveBeenCalledTimes(3);
  });

  it("goes on past a folder that can't be read, and says so", async () => {
    const { client } = lister({ [ROOT]: [folder(`${ROOT}Locked/`)] });
    const { folders, partial } = await listFolders(client, ROOT, { signal: live() });
    expect(folders.map(({ name }) => name)).toEqual(["Locked"]);
    expect(partial).toBe(true);
  });

  it("stops at its limit, and when it is given up", async () => {
    const many = Array.from({ length: MAX_FOLDERS + 1 }, (_, n) => folder(`${ROOT}f${n}/`));
    const { client, list } = lister({ [ROOT]: many });
    const { folders, partial } = await listFolders(client, ROOT, { signal: live() });
    expect([folders.length, partial, list.mock.calls.length]).toEqual([MAX_FOLDERS, true, 1]);
    await expect(listFolders(client, ROOT, { signal: AbortSignal.abort() })).rejects.toThrow();
  });

  it("puts names that start with what was typed first, then the nearest", () => {
    const place = (name: string, ...path: string[]) => ({ url: name, name, path });
    const folders = [
      place("Old plans", "My Drive"),
      place("Plans B", "My Drive", "Work"),
      place("Plans C", "My Drive"),
      place("Plans A", "My Drive"),
      place("Photos", "My Drive"),
    ];
    expect(matchFolders(folders, "plans").map(({ name }) => name)).toEqual([
      "Plans A",
      "Plans C",
      "Plans B",
      "Old plans",
    ]);
    expect(matchFolders(folders, "b PLANS").map(({ name }) => name)).toEqual(["Plans B"]);
    expect(matchFolders(folders, "  ")).toEqual([]);
  });
});
