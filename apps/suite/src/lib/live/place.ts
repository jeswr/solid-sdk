// AUTHORED-BY Claude Opus 5.6
import { readBoundedText } from "@jeswr/guarded-fetch";
import { createNotifications } from "@jeswr/pod-notifications";
import { createPodClient } from "@jeswr/storage-client";
import { sessionCapabilitiesCache } from "@/lib/session/capabilities-cache";
import type { PodSession } from "@/lib/session/pod-session";
import { MOST_MESSAGE_BYTES } from "./message";

/** An answer that takes longer counts as none. */
const ANSWER_WITHIN_MS = 15_000;
/** How long after a lost connection a watch that never began is tried again. */
export const WATCH_AGAIN_MS = 30_000;

export interface Told {
  /** Something changed at this address, or is gone from it. */
  changed(url: string, gone: boolean): void;
  /** The server tells of changes from now on; also after a lost connection. */
  on(): void;
  /** The server doesn't tell this person of changes, and asking again would not help. */
  never(): void;
}

/** Where the pages of one room leave word for each other. */
export interface LivePlace {
  readonly folder: string;
  list(): Promise<string[]>;
  /** Undefined when nothing is there any more. */
  read(url: string): Promise<{ text: string; etag: string | null } | undefined>;
  write(url: string, text: string): Promise<void>;
  /** With a version, only that version. */
  remove(url: string, version?: string): Promise<void>;
  /** Gives the function that stops it. */
  watch(topic: string, told: Told): () => void;
}

/** The server refused, and would again. */
export class PlaceRefused extends Error {}

/**
 * A folder in a pod, the person's own or another's. The account is sent to that folder's server
 * alone, whatever addresses the server names, and redirects are not followed.
 */
export function podPlace(
  session: Pick<PodSession, "mode" | "webId" | "fetch" | "storageUrl">,
  folder: string,
): LivePlace {
  const { origin } = new URL(folder);
  const send = (url: string, init: RequestInit = {}) =>
    session.fetch(url, {
      ...init,
      redirect: "error",
      signal: init.signal
        ? AbortSignal.any([init.signal, AbortSignal.timeout(ANSWER_WITHIN_MS)])
        : AbortSignal.timeout(ANSWER_WITHIN_MS),
    });
  const mine = (url: string) => {
    if (!url.startsWith(folder) || !/^[\w.-]+$/.test(url.slice(folder.length)))
      throw new TypeError("Not a member of this folder");
    return url;
  };
  const failed = (response: Response) => {
    const words = `The server answered ${response.status}`;
    return [401, 403, 405, 409, 415, 501].includes(response.status)
      ? new PlaceRefused(words)
      : new Error(words);
  };
  const client = (http: typeof fetch) =>
    sessionCapabilitiesCache(session).then((capabilities) =>
      createPodClient({ storage: folder, fetch: http, capabilities }),
    );
  return {
    folder,
    async list() {
      const { storage } = await client(send as typeof fetch);
      const found: string[] = [];
      try {
        for await (const { kind, url } of storage.listAll(folder, { revalidate: true })) {
          if (kind !== "resource" || !url.startsWith(folder)) continue;
          if (/^[\w.-]+$/.test(url.slice(folder.length))) found.push(url);
        }
      } catch (error) {
        if ((error as { code?: string }).code !== "not-found") throw error;
      }
      return found;
    },
    async read(url) {
      const response = await send(mine(url), {
        headers: { accept: "application/json" },
        cache: "no-store",
      });
      if (response.status === 404 || response.status === 410) return undefined;
      if (!response.ok) throw failed(response);
      return {
        text: await readBoundedText(response, MOST_MESSAGE_BYTES),
        etag: response.headers.get("etag"),
      };
    },
    async write(url, text) {
      const response = await send(mine(url), {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: text,
      });
      if (!response.ok) throw failed(response);
    },
    async remove(url, version) {
      const response = await send(url === folder ? url : mine(url), {
        method: "DELETE",
        // It is sent as the page closes.
        keepalive: true,
        ...(version && { headers: { "if-match": version } }),
      });
      if (!response.ok && response.status !== 404 && response.status !== 410)
        throw failed(response);
    },
    watch(topic, told) {
      const stop = new AbortController();
      const never = () => {
        if (stop.signal.aborted) return;
        stop.abort();
        told.never();
      };
      const http = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = input instanceof Request ? input.url : String(input);
        if (new URL(url).origin !== origin)
          throw new TypeError("The account is sent to this folder's own server only");
        const response = await session.fetch(input, init);
        // A server that refuses the subscription would refuse each time it is asked again.
        if (init?.method === "POST" && response.status >= 400 && response.status < 500) never();
        return response;
      }) as typeof fetch;
      const begin = async () => {
        const { storage } = await client(http);
        if (stop.signal.aborted) return;
        const notifications = createNotifications({ storage, fetch: http });
        if (notifications.plan().channel === "poll") return never();
        const { signal } = stop;
        const subscription = await notifications.subscribe([topic], { pollIntervalMs: 0, signal });
        if (signal.aborted) return void subscription.close().catch(() => {});
        signal.addEventListener("abort", () => void subscription.close().catch(() => {}));
        subscription.on("change", ({ object, type }) =>
          told.changed(object, type === "Remove" || type === "Delete"),
        );
        const state = (value: string) => {
          if (value === "live") told.on();
          else if (value === "closed") never();
        };
        subscription.on("state", state);
        state(subscription.state);
      };
      let timer: ReturnType<typeof setTimeout> | undefined;
      const start = () => {
        begin().catch(() => {
          if (!stop.signal.aborted) timer = setTimeout(start, WATCH_AGAIN_MS);
        });
      };
      start();
      return () => {
        clearTimeout(timer);
        stop.abort();
      };
    },
  };
}
