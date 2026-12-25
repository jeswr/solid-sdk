// AUTHORED-BY Claude Opus 5.6
/** Loading the pictures and drawings a slide shows, wherever they are stored. */
import { isWithinPodScope } from "@jeswr/guarded-fetch";
import { readSlideImage } from "@jeswr/solid-slides";
import { sharedTransport } from "@/lib/other-pods/transport";
import { type ConcurrentMapper, createConcurrentMapper } from "@/lib/parallel";
import type { PodSession } from "@/lib/session/pod-session";
import { loadSlideDrawing, type SlideDrawing } from "./drawing";
import { slideImageFetch } from "./image-transport";

export type PictureKind = "image" | "drawing";
/**
 * Where a picture is stored, seen from the presentation that shows it.
 * - `own`: in the reader's pod.
 * - `beside`: with a presentation from another person's pod: an image in the same folder, or a
 *   drawing on the same site. Its owner already knows the reader opened the presentation.
 * - `outside`: anywhere else. Loading it tells that site who is looking, so the reader decides.
 */
export type PicturePlace = "own" | "beside" | "outside";
export function picturePlace(
  session: PodSession,
  deck: string | undefined,
  kind: PictureKind,
  url: string,
): PicturePlace {
  if (isWithinPodScope(session.storageUrl, url)) return "own";
  if (
    deck &&
    !isWithinPodScope(session.storageUrl, deck) &&
    isWithinPodScope(new URL(kind === "image" ? "." : "/", deck).href, url)
  )
    return "beside";
  return "outside";
}

/** Outside pictures the reader chose to load, for as long as this session lasts. */
const chosen = new WeakMap<PodSession, Set<string>>();
const listeners = new Set<() => void>();
export const isChosen = (session: PodSession, url: string) =>
  chosen.get(session)?.has(url) ?? false;
export function choosePicture(session: PodSession, url: string) {
  chosen.set(session, new Set([...(chosen.get(session) ?? []), url]));
  for (const listener of listeners) listener();
}
export function onChosen(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Pictures remembered per session: the stage, thumbnails and presenting share one read. */
export const PICTURE_CACHE_LIMIT = 40;
/** Pictures read from one site at once. Each site has its own queue, so a slow one only delays itself. */
export const PICTURE_READS = 6;
const queues = new Map<string, ConcurrentMapper>();
async function readImage(transport: typeof fetch, url: string): Promise<SlideDrawing> {
  const { origin } = new URL(url);
  const queue = queues.get(origin) ?? createConcurrentMapper(PICTURE_READS);
  queues.set(origin, queue);
  const [picture] = await queue([url], () => readSlideImage(transport, url));
  return { picture: picture as Blob };
}
const images = new WeakMap<PodSession, Map<string, Promise<SlideDrawing>>>();
function loadImage(session: PodSession, url: string, transport: typeof fetch) {
  let entries = images.get(session);
  if (!entries) {
    entries = new Map();
    images.set(session, entries);
  }
  const known = entries;
  let image = known.get(url);
  if (!image) {
    image = readImage(transport, url);
    known.set(url, image);
    // A failed read is forgotten, so the next picture to ask tries again.
    const asked = image;
    image.catch(() => {
      if (known.get(url) === asked) known.delete(url);
    });
    const oldest = known.size > PICTURE_CACHE_LIMIT && known.keys().next().value;
    if (oldest) known.delete(oldest);
  }
  return image;
}
type DrawingSession = Parameters<typeof loadSlideDrawing>[0];
const foreign = new WeakMap<PodSession, Map<string, DrawingSession>>();
/** Another person's drawings are read from their own site only, and cached apart from ours. */
function foreignDrawings(session: PodSession, url: string): DrawingSession {
  const site = new URL("/", url).href;
  const sites = foreign.get(session) ?? new Map<string, DrawingSession>();
  foreign.set(session, sites);
  const known = sites.get(site) ?? { fetch: sharedTransport(session), storageUrl: site };
  sites.set(site, known);
  return known;
}
/**
 * Ask for every picture again: the reader has just agreed to open more of them with their account,
 * and a read still on its way was sent without it.
 */
export function forgetPictures(session: PodSession) {
  images.get(session)?.clear();
  foreign.delete(session);
}
export function loadPicture(
  session: PodSession,
  place: PicturePlace,
  kind: PictureKind,
  url: string,
): Promise<SlideDrawing> {
  if (kind === "drawing") {
    if (place === "outside") return Promise.reject(new Error("Drawing outside this pod"));
    return loadSlideDrawing(place === "own" ? session : foreignDrawings(session, url), url);
  }
  return loadImage(
    session,
    url,
    place === "beside" ? sharedTransport(session) : slideImageFetch(session, url),
  );
}
/** The address the pod refused without knowing who is asking, if that is why a read failed. */
export function privatePicture(error: unknown, url: string): string | undefined {
  if (!(error instanceof Error) || !("status" in error) || error.status !== 401) return;
  return "url" in error && typeof error.url === "string" ? error.url : url;
}
