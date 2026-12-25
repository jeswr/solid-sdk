// AUTHORED-BY Claude Opus 5.6
/**
 * News of one open note: whether the pod has another version than the one on screen, and the
 * pod's own change notices where it offers them and lets this account listen.
 */
import { createNotifications } from "@jeswr/pod-notifications";
import { createMemoryCache } from "@jeswr/storage-capabilities/cache";
import { createPodClient, wacAllowOf } from "@jeswr/storage-client";
import type { StoredNote } from "./model/store";

/** A server that has not let this account listen by then is asked in the ordinary way instead. */
export const LISTEN_WITHIN = 20_000;

export interface NoteVersion {
  status: number;
  etag: string | null;
  /** Whether this account may change the note, where the server says. */
  write: boolean | undefined;
}

/** Whether two reads gave the same note. A server that names no version leaves only its text. */
export function sameVersion(a: StoredNote, b: StoredNote): boolean {
  if (a.etag !== null || b.etag !== null) return a.etag === b.etag;
  const text = ({ title, body, labels, reminder, repeat }: StoredNote) =>
    JSON.stringify([title, body, [...labels].sort(), reminder, repeat]);
  return text(a) === text(b);
}

/** What the pod has now, without its text: a long note with its history is megabytes. */
export async function noteVersion(
  url: string,
  http: typeof fetch,
  signal?: AbortSignal,
): Promise<NoteVersion> {
  const { status, headers } = await http(url, {
    method: "HEAD",
    cache: "no-store",
    ...(signal ? { signal } : {}),
    // The answer to a read of the note names its version for this same choice of formats.
    headers: { accept: "text/turtle, application/ld+json;q=0.9" },
  });
  return { status, etag: headers.get("etag"), write: wacAllowOf(headers)?.write };
}

/**
 * The transport for finding and using a pod's change notices. Its description chooses the
 * addresses, so requests stay on the server that holds the note, and for someone else's note
 * never reach the reader's own storage. `http` still decides which of them carry a sign-in.
 */
export function noticesFetch(url: string, storageUrl: string, http: typeof fetch): typeof fetch {
  const own = url.startsWith(storageUrl);
  return async (input, init) => {
    const target = new URL(input instanceof Request ? input.url : input, url);
    if (target.origin !== new URL(url).origin)
      throw new TypeError("Change notices can only use the server that holds the note.");
    if (!own && target.href.startsWith(storageUrl))
      throw new TypeError("Another person's note cannot use your own storage.");
    return http(input, { ...init, redirect: "error" });
  };
}

/**
 * Listen for changes of this one note until `signal` ends. `live` hears whether notices are
 * arriving; while they are not, the caller looks for itself. Rejects when listening could not start.
 */
export async function listenToNote({
  url,
  http,
  signal,
  changed,
  live,
  notifications = createNotifications,
}: {
  url: string;
  http: typeof fetch;
  signal: AbortSignal;
  changed: () => void;
  live: (on: boolean) => void;
  notifications?: typeof createNotifications;
}): Promise<void> {
  const { storage } = await createPodClient({
    storage: url,
    fetch: http,
    capabilities: createMemoryCache(),
    signal,
  });
  const subscription = await notifications({ storage, fetch: http }).subscribe([url], {
    pollIntervalMs: 0,
    signal,
  });
  const tell = (state: string) => {
    if (signal.aborted) return;
    live(state === "live");
    // Whatever happened before the first notice, or while the line was down.
    if (state === "live") changed();
  };
  let heard = false;
  subscription.on("change", changed);
  subscription.on("state", (state) => {
    heard ||= state === "live";
    tell(state);
  });
  // A server that refuses this account would otherwise be asked for ever.
  const timer = setTimeout(() => {
    if (!heard) void subscription.close();
  }, LISTEN_WITHIN);
  signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
}
