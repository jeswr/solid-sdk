// AUTHORED-BY Claude Fable 5.2
import { addElement, emptyScene, rectangle, serializeScene, text } from "@jeswr/excalidraw-scene";
import { serializeScene as describeScene } from "@jeswr/solid-drawing";
import { expect, it, vi } from "vitest";
import { readSlideDrawing } from "../../src/apps/slides/lib/data/drawing";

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
  const picture = await readSlideDrawing(session, board, signal);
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
  expect((await (await readSlideDrawing(session, canvas)).text()).startsWith("<svg ")).toBe(true);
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
