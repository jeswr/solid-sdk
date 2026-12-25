// AUTHORED-BY Claude Opus 5.6
/** Opening a list in someone else's pod. */
import { createPodScopedFetch, readBoundedText, refuseRedirects } from "@jeswr/guarded-fetch";
import type { PodSession } from "@/lib/session/pod-session";
import { audioType } from "../data/owned";
import { parseMusic } from "../model";
import { LIST_FILE, sharedListPod } from "./address";
import { goneStatus } from "./folder";
import { readList, type SharedList, UnreadableListError } from "./list";

/** Why a shared list can't be shown. */
export class SharedListError extends Error {
  override name = "SharedListError";
  constructor(readonly reason: "private" | "denied" | "missing" | "unreadable" | "unreachable") {
    super(reason);
  }
}
/** The largest list that the limits allow stays well below this. */
const MAX_BYTES = 16 * 1024 * 1024;

type Reader = Pick<PodSession, "webId" | "storageUrl" | "fetch" | "mode">;
/** Reads without the person's sign-in, so another server can't tell who opened a link. */
export const withoutAccount: typeof fetch = (input, init) =>
  limited(globalThis.fetch)(input, { ...init, credentials: "omit", redirect: "error" });

/** The demo's own people: their storage is in this browser, and nothing is asked of a server. */
export const inDemo = (url: string, { mode }: Pick<Reader, "mode">): boolean =>
  mode === "demo" && new URL(url).hostname.endsWith(".demo.pod");
/** Another server is asked for a list only after the person chose to open it. */
export const opensAtOnce = (url: string, session: Pick<Reader, "mode" | "storageUrl">): boolean =>
  inDemo(url, session) || new URL(url).origin === new URL(session.storageUrl).origin;

/** Lists that the person opened with their account, until the page closes. */
const granted = new Set<string>();
const grantKey = ({ webId }: Pick<Reader, "webId">, folder: string) => `${webId} ${folder}`;
export function readWithAccount(
  session: Pick<Reader, "webId">,
  folder: string,
  use: boolean,
): void {
  if (use) granted.add(grantKey(session, folder));
  else granted.delete(grantKey(session, folder));
}

const MEBIBYTE = 1024 * 1024;
const MAX_FILE = { song: 1024 * MEBIBYTE, other: 32 * MEBIBYTE };
/** Passes a file on up to the size that its kind may have, and fails beyond that. */
export function limited(fetch: typeof globalThis.fetch, sizes = MAX_FILE): typeof fetch {
  return async (input, init) => {
    const response = await fetch(input, init);
    if (!response.body) return response;
    const max = audioType(new URL(response.url || String(input)).pathname, "")
      ? sizes.song
      : sizes.other;
    let seen = 0;
    const body = response.body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          seen += chunk.byteLength;
          if (seen > max) controller.error(new Error("The file is too large"));
          else controller.enqueue(chunk);
        },
      }),
    );
    const { status, statusText, headers, url, redirected } = response;
    // Where an answer came from is asked again by those who only accept some places.
    return Object.defineProperties(new Response(body, { status, statusText, headers }), {
      url: { value: url },
      redirected: { value: redirected },
    });
  };
}
const folderOf = (url: string) => url.slice(0, url.lastIndexOf("/") + 1);

const wrapped = new WeakMap<typeof fetch, typeof fetch>();
/** The same function for the same sign-in, so that a picture isn't asked for again. */
function ownFetch(fetch: typeof globalThis.fetch): typeof fetch {
  const found = wrapped.get(fetch) ?? limited(fetch);
  wrapped.set(fetch, found);
  return found;
}
/**
 * How a song's files are read: with the person's sign-in from their own pod, and from a shared
 * list in the way that it was opened, never outside its folder.
 */
export function sourceOf(
  session: Omit<Reader, "mode"> & Partial<Pick<Reader, "mode">>,
  url: string,
): { fetch: typeof fetch; storageUrl: string } {
  const folder = folderOf(url);
  const { fetch, storageUrl } = session;
  if (folder.startsWith(storageUrl) || !sharedListPod(folder)) return { fetch, storageUrl };
  const own =
    inDemo(folder, { mode: session.mode ?? "solid" }) || granted.has(grantKey(session, folder));
  return { fetch: own ? ownFetch(fetch) : withoutAccount, storageUrl: folder };
}

export async function openSharedList(session: Reader, folder: string): Promise<SharedList> {
  if (!sharedListPod(folder)) throw new SharedListError("missing");
  const source = sourceOf(session, `${folder}${LIST_FILE}`);
  const http = createPodScopedFetch(folder, { fetch: refuseRedirects(source.fetch) });
  const url = `${folder}${LIST_FILE}`;
  let response: Response;
  let text: string;
  try {
    response = await http(url, { cache: "no-cache", headers: { Accept: "text/turtle" } });
    text = response.ok ? await readBoundedText(response, MAX_BYTES) : "";
  } catch {
    throw new SharedListError("unreachable");
  }
  if (response.status === 401 || response.status === 403)
    throw new SharedListError(source.fetch === withoutAccount ? "private" : "denied");
  if (goneStatus(response.status)) throw new SharedListError("missing");
  if (!response.ok) throw new SharedListError("unreachable");
  try {
    return readList(
      await parseMusic(text, url, response.headers.get("content-type") ?? undefined),
      folder,
    );
  } catch (error) {
    throw new SharedListError(error instanceof UnreadableListError ? "missing" : "unreadable");
  }
}
