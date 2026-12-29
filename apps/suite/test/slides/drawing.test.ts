// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
import { addElement, emptyScene, rectangle, serializeScene, text } from "@jeswr/excalidraw-scene";
import { serializeScene as describeScene } from "@jeswr/solid-drawing";
import { expect, it, vi } from "vitest";
import {
  DRAWING_CACHE_LIMIT,
  DRAWING_CACHE_MS,
  loadSlideDrawing,
  readSlideDrawing,
} from "../../src/apps/slides/lib/data/drawing";

const storageUrl = "https://pod.example/";
const board = `${storageUrl}whiteboard/board.ttl`;
const canvas = `${storageUrl}whiteboard/board.excalidraw`;
const json = serializeScene(
  addElement(addElement(emptyScene(), rectangle(0, 0, 40, 20)), text(5, 5, "<Plan> & more")),
);
const descriptor = (sceneDocument = canvas) =>
  describeScene(board, { sceneDocument, title: "Board", schemaVersion: "2" });
function pod(resources: Record<string, () => Response>) {
  const fetch = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
    const make = resources[String(input)];
    return make ? make() : new Response("missing", { status: 404 });
  });
  return { session: { fetch: fetch as typeof globalThis.fetch, storageUrl }, fetch };
}
const turtle = (body: string) => new Response(body, { headers: { "content-type": "text/turtle" } });
const scene = (body = json) =>
  new Response(body, { headers: { "content-type": "application/json" } });

it("follows a board's description to its canvas and returns a script-free SVG", async () => {
  const body = await descriptor();
  const { session, fetch } = pod({ [board]: () => turtle(body), [canvas]: () => scene() });
  const signal = new AbortController().signal;
  const { picture, title } = await readSlideDrawing(session, board, signal);
  expect(title).toBe("Board");
  expect(picture.type).toBe("image/svg+xml");
  const svg = await picture.text();
  expect(svg.startsWith("<svg ")).toBe(true);
  expect(svg).toContain("&lt;Plan&gt; &amp; more");
  expect(svg).not.toMatch(/<script|href=|foreignObject/);
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([board, canvas]);
  for (const [, init] of fetch.mock.calls)
    expect(init).toMatchObject({ redirect: "error", signal });
});
it("accepts a link straight to the canvas file", async () => {
  const { session, fetch } = pod({
    [canvas]: () => new Response(json, { headers: { "content-type": "Application/JSON" } }),
  });
  const direct = await readSlideDrawing(session, canvas);
  expect((await direct.picture.text()).startsWith("<svg ")).toBe(true);
  expect(direct).not.toHaveProperty("title");
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0]?.[1]).not.toHaveProperty("signal");
});
it("never asks for a drawing or canvas outside the pod", async () => {
  const outside = "https://elsewhere.example/board.excalidraw";
  const body = await descriptor(outside);
  const { session, fetch } = pod({ [board]: () => turtle(body) });
  await expect(readSlideDrawing(session, outside)).rejects.toThrow("outside this pod");
  expect(fetch).not.toHaveBeenCalled();
  await expect(readSlideDrawing(session, board)).rejects.toThrow("outside this pod");
  expect(fetch).toHaveBeenCalledTimes(1);
});
it("fails for missing, mistyped, oversized or malformed drawings", async () => {
  const body = await descriptor();
  // Abandoning a response must not surface a second error when the stream refuses to cancel.
  const cancel = vi.fn(async () => {
    throw new Error("already closed");
  });
  const stubborn = () =>
    new Response(
      new ReadableStream({
        start: (controller) => controller.enqueue(new Uint8Array(256 * 1024 + 1)),
        cancel,
      }),
    );
  const failures: Record<string, () => Response>[] = [
    {},
    { [board]: () => turtle(body) },
    { [board]: () => turtle("<#other> a <https://example.org/Thing> .") },
    { [board]: () => turtle(body), [canvas]: () => scene("{}") },
    { [board]: () => turtle(body), [canvas]: () => new Response(null) },
    { [board]: () => turtle("x".repeat(256 * 1024 + 1)) },
    { [board]: stubborn },
    { [board]: () => new Response(new Uint8Array([0xff, 0xfe]), { headers: {} }) },
    {
      [board]: () =>
        ({ ok: false, headers: new Headers(), body: { cancel } }) as unknown as Response,
    },
  ];
  for (const resources of failures)
    await expect(readSlideDrawing(pod(resources).session, board)).rejects.toThrow();
  expect(cancel).toHaveBeenCalledTimes(2);
  // A failed response without a body, and an empty description, fail the same way.
  await expect(
    readSlideDrawing(
      pod({ [board]: () => ({ ok: false, headers: new Headers(), body: null }) as Response })
        .session,
      board,
    ),
  ).rejects.toThrow("unavailable");
  await expect(
    readSlideDrawing(pod({ [board]: () => new Response(null) }).session, board),
  ).rejects.toThrow("Not a drawing");
});
it("treats only plain or Excalidraw JSON as a canvas, so JSON-LD is read as a description (review L8)", async () => {
  const excalidraw = pod({
    [canvas]: () =>
      new Response(json, { headers: { "content-type": "application/vnd.excalidraw+json" } }),
  });
  expect((await readSlideDrawing(excalidraw.session, canvas)).picture.type).toBe("image/svg+xml");
  const charset = pod({
    [canvas]: () =>
      new Response(json, { headers: { "content-type": "application/json; charset=utf-8" } }),
  });
  expect((await readSlideDrawing(charset.session, canvas)).picture.type).toBe("image/svg+xml");
  const jsonLd = {
    "@context": { dct: "http://purl.org/dc/terms/" },
    "@id": board,
    "dct:title": "Not a scene",
  };
  const { session, fetch } = pod({
    [board]: () =>
      new Response(JSON.stringify(jsonLd), { headers: { "content-type": "application/ld+json" } }),
  });
  // Before the fix this was parsed as scene JSON; now the description parser rejects it as such.
  await expect(readSlideDrawing(session, board)).rejects.toThrow("Not a drawing");
  expect(fetch).toHaveBeenCalledTimes(1);
});
it("shares one read of each drawing per session and retries after a failure (review M1)", async () => {
  const body = await descriptor();
  let canvasUp = false;
  const { session, fetch } = pod({
    [board]: () => turtle(body),
    [canvas]: () => (canvasUp ? scene() : new Response("down", { status: 503 })),
  });
  await expect(loadSlideDrawing(session, board, 0)).rejects.toThrow("unavailable");
  await Promise.resolve();
  canvasUp = true;
  const first = loadSlideDrawing(session, board, 1);
  const again = loadSlideDrawing(session, board, 2);
  expect(again).toBe(first);
  expect((await first).title).toBe("Board");
  // Two failed-read requests, then one descriptor and one canvas for both callers.
  expect(fetch).toHaveBeenCalledTimes(4);
  // A new session (signing in again, another pod) starts its own cache.
  const other = { ...session };
  await loadSlideDrawing(other, board, 3);
  expect(fetch).toHaveBeenCalledTimes(6);
  // An old entry is read again, so edits made in Whiteboard show up.
  expect(loadSlideDrawing(session, board, DRAWING_CACHE_MS + 2)).not.toBe(first);
  await loadSlideDrawing(session, board, DRAWING_CACHE_MS + 2);
  expect(fetch).toHaveBeenCalledTimes(8);
});
it("keeps a newer read when an older, replaced one fails", async () => {
  let up = false;
  const { session } = pod({
    [canvas]: () => (up ? scene() : new Response("down", { status: 503 })),
  });
  const old = loadSlideDrawing(session, canvas, 0);
  up = true;
  const fresh = loadSlideDrawing(session, canvas, DRAWING_CACHE_MS);
  await expect(old).rejects.toThrow("unavailable");
  await fresh;
  expect(loadSlideDrawing(session, canvas, DRAWING_CACHE_MS + 1)).toBe(fresh);
});
it("keeps the drawing cache small by dropping the oldest entry", async () => {
  const urls = Array.from(
    { length: DRAWING_CACHE_LIMIT + 1 },
    (_, index) => `${canvas}?v=${index}`,
  );
  const { session, fetch } = pod(Object.fromEntries(urls.map((url) => [url, () => scene()])));
  const loads = urls.map((url) => loadSlideDrawing(session, url, 0));
  await Promise.all(loads);
  expect(fetch).toHaveBeenCalledTimes(DRAWING_CACHE_LIMIT + 1);
  expect(loadSlideDrawing(session, urls.at(-1) as string, 0)).toBe(loads.at(-1));
  const reread = loadSlideDrawing(session, urls[0] as string, 0);
  expect(reread).not.toBe(loads[0]);
  await reread;
  expect(fetch).toHaveBeenCalledTimes(DRAWING_CACHE_LIMIT + 2);
});
