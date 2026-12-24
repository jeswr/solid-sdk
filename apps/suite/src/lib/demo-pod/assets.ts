// AUTHORED-BY Claude Opus 5.6
/**
 * Demo files whose bytes stay outside the pod. The demo pod is saved in the browser as a whole,
 * so photos and songs would make every visit slower. A demo file can instead hold a short
 * marker that names an asset shipped with the app; the pod reports the asset's own size and
 * streams its bytes when something reads the file.
 *
 * A demo song is not shipped at all: its marker is a recipe from which the browser composes the
 * audio when the file is read (apps/music/demo/songs). Its size follows from its length.
 */
import { type DemoSong, songBytes, songOf } from "../../apps/music/demo/songs/spec";

export interface DemoAsset {
  /** A file under `/samples/` on the app's own origin. */
  readonly path: string;
  /** Its size in bytes, which listings and HEAD report without loading it. */
  readonly size: number;
}
/** A song, which has no file: only the size that the finished one will have. */
export interface DemoSongAsset {
  readonly song: DemoSong;
  readonly size: number;
  readonly path: "";
}

const PREFIX = "solid-suite-demo-asset:";
const MAX_MARKER = 512;
/** Only the app's own samples: a marker can never make the demo fetch another address. */
const SAMPLE = /^\/samples\/(?:[a-z0-9][a-z0-9-]*\/)*[a-z0-9][a-z0-9-]*\.[a-z0-9]+$/;

function valid(value: unknown): value is DemoAsset {
  const asset = value as Partial<DemoAsset> | null;
  return (
    typeof asset?.path === "string" &&
    SAMPLE.test(asset.path) &&
    Number.isSafeInteger(asset.size) &&
    (asset.size as number) > 0
  );
}

/** The body to store in the demo pod for an asset. */
export function assetMarker(asset: DemoAsset): Uint8Array<ArrayBuffer> {
  if (!valid(asset)) throw new TypeError("Demo assets are sample files with a known size");
  return new TextEncoder().encode(
    PREFIX + JSON.stringify({ path: asset.path, size: asset.size }),
  ) as Uint8Array<ArrayBuffer>;
}

/** What a stored body stands for, or undefined for an ordinary file. */
export function assetOf(body: Uint8Array): DemoAsset | DemoSongAsset | undefined {
  const song = songOf(body);
  return song ? { song, size: songBytes(song), path: "" } : sampleOf(body);
}
function sampleOf(body: Uint8Array): DemoAsset | undefined {
  if (body.byteLength > MAX_MARKER || body[0] !== PREFIX.charCodeAt(0)) return undefined;
  const text = new TextDecoder().decode(body);
  if (!text.startsWith(PREFIX)) return undefined;
  try {
    const value: unknown = JSON.parse(text.slice(PREFIX.length));
    return valid(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

type Stored = readonly (readonly [url: string, resource: { readonly body: Uint8Array }])[];
/** The demo's own sample photos, songs and files. A file the person has replaced isn't one. */
export function sampleUrls(resources: Stored): Set<string> {
  return new Set(resources.filter(([, { body }]) => assetOf(body)).map(([url]) => url));
}

/** The size that a stored body reports. */
export function storedSize(body: Uint8Array): number {
  return assetOf(body)?.size ?? body.byteLength;
}

/**
 * Streams an asset, so a slow one never holds up the demo pod's other requests. A failed load
 * breaks the body off, as a dropped connection would. The song composer is downloaded only when
 * a song is read, and stops when nobody is reading it any more.
 */
export function assetStream(
  asset: DemoAsset | DemoSongAsset,
  fetch: typeof globalThis.fetch = globalThis.fetch,
): ReadableStream<Uint8Array> {
  const reading = new AbortController();
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        const bytes =
          "song" in asset
            ? await (await import("../../apps/music/demo/songs/load")).loadSong(
                asset.song,
                reading.signal,
              )
            : await sampleBytes(asset, fetch);
        controller.enqueue(bytes);
        controller.close();
      } catch (error) {
        if (!reading.signal.aborted) controller.error(error);
      }
    },
    cancel(reason) {
      reading.abort(reason);
    },
  });
}
async function sampleBytes(asset: DemoAsset, fetch: typeof globalThis.fetch) {
  const response = await fetch(asset.path);
  if (!response.ok) throw new Error("The demo file is unavailable");
  return new Uint8Array(await response.arrayBuffer());
}
