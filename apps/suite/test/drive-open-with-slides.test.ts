// AUTHORED-BY Claude Opus 5.6
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DriveItem } from "../src/apps/drive/lib/client/client";
import {
  openWithSlides,
  openWithSlidesState,
  probeSlidesWritable,
  SLIDES_FOREIGN_REASON,
  SLIDES_READ_ONLY_REASON,
  SLIDES_TOO_LARGE_REASON,
} from "../src/apps/drive/lib/open-with/slides";
import { ImportFileError, MAX_PPTX_BYTES, skip } from "../src/apps/slides/lib/import/files";
import type { PodSession } from "../src/lib/session/pod-session";

const importPresentation = vi.hoisted(() => vi.fn());
vi.mock("../src/apps/slides/lib/import/import-pptx", () => ({ importPresentation }));
afterEach(() => importPresentation.mockReset());

const ROOT = "https://pod.test/alice/";
const talk: DriveItem = { url: `${ROOT}drive/Talk.PPTX`, name: "Talk.PPTX", kind: "file" };
const session = (fetch: typeof globalThis.fetch) =>
  ({ mode: "solid", storageUrl: ROOT, webId: `${ROOT}me`, fetch }) as unknown as PodSession;
const answers = (body: BodyInit | null, init?: ResponseInit) =>
  vi.fn<typeof fetch>(async (_url, request) =>
    request?.method === "HEAD" ? new Response(null) : new Response(body, init),
  );

describe("Open with Slides", () => {
  it("offers PowerPoint files, and says why one can't be opened", () => {
    const state = (item: DriveItem, extra = {}) =>
      openWithSlidesState(item, { storageUrl: ROOT, ...extra });
    expect(state(talk)).toEqual({ kind: "convert" });
    expect(state({ ...talk, name: "Notes.md" })).toBeUndefined();
    expect(state({ ...talk, kind: "folder" })).toBeUndefined();
    expect(state({ ...talk, app: "docs" })).toBeUndefined();
    const refused = (disabledReason: string) => ({ kind: "convert", disabledReason });
    expect(state({ ...talk, url: "https://pod.test/bob/Talk.pptx" })).toEqual(
      refused(SLIDES_FOREIGN_REASON),
    );
    expect(state({ ...talk, size: MAX_PPTX_BYTES + 1 })).toEqual(refused(SLIDES_TOO_LARGE_REASON));
    expect(state(talk, { offlineReason: "Offline", writable: false })).toEqual(refused("Offline"));
    expect(state(talk, { writable: false })).toEqual(refused(SLIDES_READ_ONLY_REASON));
  });

  it("asks the Slides folder, or the pod before there is one, whether it may write", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async (url) =>
      String(url).endsWith("slides/")
        ? new Response(null, { status: 404 })
        : new Response(null, { headers: { "wac-allow": 'user="read write"' } }),
    );
    expect(await probeSlidesWritable(session(fetch))).toBe(true);
    for (const [status, known] of [
      [401, false],
      [403, false],
      [500, undefined],
      [200, undefined],
    ] as const)
      expect(await probeSlidesWritable(session(async () => new Response(null, { status })))).toBe(
        known,
      );
    expect(
      await probeSlidesWritable(session(() => Promise.reject(new TypeError("offline")))),
    ).toBeUndefined();
  });

  it("gives Slides the file's own bytes and name, and says what stayed behind", async () => {
    const skipped = new Map();
    skip(skipped, "table", 2);
    importPresentation.mockResolvedValueOnce({ url: `${ROOT}slides/talk.ttl`, skipped });
    const fetch = answers("bytes");
    expect(await openWithSlides(talk, session(fetch))).toEqual({
      url: `${ROOT}slides/talk.ttl`,
      warning: "1 table, on slide 2.",
    });
    const file = importPresentation.mock.lastCall?.[0] as File;
    expect([file.name, await file.text()]).toEqual(["Talk.PPTX", "bytes"]);
    expect(fetch.mock.calls.every(([, init]) => !init?.method || init.method === "HEAD")).toBe(
      true,
    );
    importPresentation.mockResolvedValueOnce({ url: "x", skipped: new Map() });
    expect(await openWithSlides(talk, session(answers(null)))).toEqual({ url: "x" });
  });

  it("creates nothing from a file it can't or mayn't read", async () => {
    const refuse = (item: DriveItem, fetch: typeof globalThis.fetch, words: string) =>
      expect(openWithSlides(item, session(fetch))).rejects.toThrow(words);
    await refuse({ ...talk, name: "Talk.key" }, answers(""), "Choose a PowerPoint file");
    await refuse({ ...talk, size: MAX_PPTX_BYTES + 1 }, answers(""), SLIDES_TOO_LARGE_REASON);
    await refuse(talk, async () => new Response(null, { status: 403 }), SLIDES_READ_ONLY_REASON);
    await refuse(talk, answers("", { status: 404 }), "We couldn't open this file");
    // A size the listing left out is still held to the limit while downloading.
    const chunk = new Uint8Array(MAX_PPTX_BYTES / 4 + 1);
    const endless = new ReadableStream({
      pull: (controller) => controller.enqueue(chunk),
      // Stopping the download can fail as well, and that changes nothing.
      cancel: () => Promise.reject(new TypeError("network")),
    });
    await refuse(talk, answers(endless), SLIDES_TOO_LARGE_REASON);
    expect(importPresentation).not.toHaveBeenCalled();
  });

  it("passes on the importer's own words as they are", async () => {
    importPresentation.mockRejectedValueOnce(new ImportFileError("This file is damaged."));
    const shown = await openWithSlides(talk, session(answers(""))).catch((error) => error);
    // The menu shows the words of a plain Error only.
    expect([shown.constructor, shown.message]).toEqual([Error, "This file is damaged."]);
    const lost = new TypeError("Failed to fetch");
    importPresentation.mockRejectedValueOnce(lost);
    await expect(openWithSlides(talk, session(answers("")))).rejects.toBe(lost);
  });
});
