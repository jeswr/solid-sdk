// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import { parseSceneStream, type Scene, sceneToSvg } from "@jeswr/excalidraw-scene";
import { isWithinPodScope } from "@jeswr/guarded-fetch";
import { parseSceneTtl } from "@jeswr/solid-drawing";

/** A drawing's description is a few triples; anything larger is not one. */
const DESCRIPTOR_LIMIT = 256 * 1024;
/** Media types that mean the response is the canvas JSON itself rather than a description. */
const SCENE_TYPES = new Set(["application/json", "application/vnd.excalidraw+json"]);
type DrawingSession = { fetch: typeof fetch; storageUrl: string };
/** A slide's drawing, ready to show: the static SVG and the board's title when it has one. */
export interface SlideDrawing {
  picture: Blob;
  title?: string;
}

/** A refusal, with the exact address refused: a drawing is a description and a canvas file. */
export class DrawingError extends Error {
  constructor(
    readonly status: number,
    readonly url: string,
  ) {
    super("Drawing unavailable");
  }
}
async function get(session: DrawingSession, url: string, accept: string, signal?: AbortSignal) {
  // Drawings are read with the pod's credentials, so nothing outside the pod is ever asked.
  if (!isWithinPodScope(session.storageUrl, url)) throw new Error("Drawing outside this pod");
  const response = await session.fetch(url, {
    redirect: "error",
    headers: { accept },
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    throw new DrawingError(response.status, url);
  }
  return response;
}
async function descriptorText(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "";
  for (let size = 0; reader; ) {
    const part = await reader.read();
    if (part.done) break;
    size += part.value.byteLength;
    if (size > DESCRIPTOR_LIMIT) {
      void reader.cancel().catch(() => {});
      throw new RangeError("Drawing description is too large");
    }
    text += decoder.decode(part.value, { stream: true });
  }
  return text + decoder.decode();
}
/** Whether a content type names canvas JSON. JSON-LD and other RDF go to the description parser. */
function isSceneType(type: string | null): boolean {
  return SCENE_TYPES.has(
    (type ?? "")
      .replace(/;[\s\S]*$/, "")
      .trim()
      .toLowerCase(),
  );
}
/**
 * Reads the drawing a slide links to and returns it as a static SVG picture.
 *
 * `slides:drawing` is an opaque IRI. Whiteboard names a board by its Turtle description, which
 * points at the canvas file, so that is the usual target; a link straight to the canvas JSON is
 * accepted too. The SVG is the scene library's export: shapes and text only, with no scripts,
 * external references or embedded files.
 */
export async function readSlideDrawing(
  session: DrawingSession,
  url: string,
  signal?: AbortSignal,
): Promise<SlideDrawing> {
  const first = await get(session, url, "text/turtle, application/json;q=0.9", signal);
  const type = first.headers.get("content-type");
  let scene: Scene;
  let title: string | undefined;
  if (isSceneType(type)) scene = await parseSceneStream(first.body);
  else {
    const description = await parseSceneTtl(url, await descriptorText(first), type);
    if (!description) throw new TypeError("Not a drawing");
    title = description.title;
    const canvas = await get(session, description.sceneDocument, "application/json", signal);
    scene = await parseSceneStream(canvas.body);
  }
  const picture = new Blob([sceneToSvg(scene)], { type: "image/svg+xml" });
  return title ? { picture, title } : { picture };
}

/** Drawings remembered per session; the oldest is dropped beyond this. */
export const DRAWING_CACHE_LIMIT = 64;
/** How long a loaded drawing is reused before it is read again, so edits elsewhere show up. */
export const DRAWING_CACHE_MS = 5 * 60 * 1000;
const drawings = new WeakMap<
  DrawingSession,
  Map<string, { at: number; drawing: Promise<SlideDrawing> }>
>();
/**
 * `readSlideDrawing` through a per-session cache, so the canvas, the sorter thumbnails, the
 * print pages and the presenter share one read of each drawing instead of two requests each.
 * The cache is keyed by the session object, so signing in again or switching pods starts an
 * empty one. A failed read is forgotten, so the next picture to ask tries again. The shared
 * read takes no abort signal: one picture unmounting must not cancel it for the others.
 */
export function loadSlideDrawing(
  session: DrawingSession,
  url: string,
  now = Date.now(),
): Promise<SlideDrawing> {
  let entries = drawings.get(session);
  if (!entries) {
    entries = new Map();
    drawings.set(session, entries);
  }
  const cached = entries.get(url);
  if (cached && now - cached.at < DRAWING_CACHE_MS) return cached.drawing;
  entries.delete(url);
  const entry = { at: now, drawing: readSlideDrawing(session, url) };
  entries.set(url, entry);
  const oldest = entries.size > DRAWING_CACHE_LIMIT && entries.keys().next().value;
  if (oldest) entries.delete(oldest);
  const known = entries;
  entry.drawing.catch(() => {
    if (known.get(url) === entry) known.delete(url);
  });
  return entry.drawing;
}
