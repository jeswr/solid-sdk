// AUTHORED-BY Claude Fable 5.2
import { parseSceneStream, type Scene, sceneToSvg } from "@jeswr/excalidraw-scene";
import { isWithinPodScope } from "@jeswr/guarded-fetch";
import { parseSceneTtl } from "@jeswr/solid-drawing";

/** A drawing's description is a few triples; anything larger is not one. */
const DESCRIPTOR_LIMIT = 256 * 1024;
type DrawingSession = { fetch: typeof fetch; storageUrl: string };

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
    throw new Error("Drawing unavailable");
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
): Promise<Blob> {
  const first = await get(session, url, "text/turtle, application/json;q=0.9", signal);
  const type = first.headers.get("content-type");
  let scene: Scene;
  if (type?.toLowerCase().includes("json")) scene = await parseSceneStream(first.body);
  else {
    const description = await parseSceneTtl(url, await descriptorText(first), type);
    if (!description) throw new TypeError("Not a drawing");
    const canvas = await get(session, description.sceneDocument, "application/json", signal);
    scene = await parseSceneStream(canvas.body);
  }
  return new Blob([sceneToSvg(scene)], { type: "image/svg+xml" });
}
