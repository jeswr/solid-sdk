// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
/** Requests to one shared folder of the owner's. */
import { RdfFetchError } from "@jeswr/fetch-rdf";
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import { listContainer } from "../../../drive/lib/model/drive";
import { deletionConfirmed } from "../data/library";
import { loadMusic, MusicWriteError, putConfirmed, saveMusic } from "../model";
import { LIST_FILE, sharedFile } from "./address";
import { fingerprintOf, readList, type SharedList, writeList } from "./list";

export const goneStatus = (status: number): boolean => status === 404 || status === 410;
const isGone = (error: unknown) => error instanceof RdfFetchError && goneStatus(error.status ?? 0);

/** The list changed on another device since it was read. */
export class ListConflictError extends Error {
  override name = "ListConflictError";
}
export interface StoredList {
  readonly list: SharedList | undefined;
  /** null: there is no description yet. */
  readonly etag: string | null;
}

export type SharedFolder = ReturnType<typeof openFolder>;
export function openFolder(fetch: typeof globalThis.fetch, url: string) {
  const scoped = createPodScopedFetch(url, { fetch, maxRedirects: 0 });
  // Another device may have changed any of it, so nothing here comes from the browser's cache.
  const fresh: typeof fetch = (input, init) => scoped(input, { ...init, cache: "no-cache" });
  /** When the server answered the last listing, if it lets this page read that. */
  let answered: number | undefined;
  const listing: typeof fetch = async (input, init) => {
    const response = await fresh(input, init);
    answered = Date.parse(response.headers.get("date") ?? "") || undefined;
    return response;
  };
  const listUrl = `${url}${LIST_FILE}`;
  async function description(): Promise<StoredList> {
    try {
      const { dataset, etag } = await loadMusic(fresh, listUrl);
      return { list: readList(dataset, url), etag };
    } catch (error) {
      if (isGone(error)) return { list: undefined, etag: null };
      throw error;
    }
  }
  return {
    url,
    description,
    /** The server's own time of the last look at `files`, where it is known. */
    serverTime: () => answered,
    /** The files in the folder and when each was written, or undefined when the folder is gone. */
    async files(): Promise<Map<string, Date | undefined> | undefined> {
      try {
        const { container } = await listContainer(listing, url);
        return new Map(
          container.entries.flatMap((entry) => {
            const name = sharedFile(url, entry.url);
            return name ? [[name, entry.modifiedAt] as const] : [];
          }),
        );
      } catch (error) {
        if (isGone(error)) return undefined;
        throw error;
      }
    },
    /** Everything directly inside, whatever it is. */
    async members(): Promise<string[]> {
      try {
        const { container } = await listContainer(fresh, url);
        return container.entries
          .map((entry) => entry.url)
          .filter((entry) => entry.startsWith(url) && entry !== url);
      } catch (error) {
        if (isGone(error)) return [];
        throw error;
      }
    },
    /** Replaces the description that was read, and answers the one that is stored now. */
    async describe(list: SharedList, former: StoredList): Promise<StoredList> {
      let etag: string | null;
      try {
        etag = await saveMusic(
          fetch,
          url,
          listUrl,
          writeList(url, list),
          former.etag === null ? { ifNoneMatch: "*" } : { ifMatch: former.etag },
        );
      } catch (error) {
        if (error instanceof MusicWriteError && error.status === 412) throw new ListConflictError();
        throw error;
      }
      if (etag) return { list, etag };
      // Some servers name the version they saved only when it is read.
      const stored = await description();
      if (!stored.list || !stored.etag || fingerprintOf(stored.list) !== fingerprintOf(list))
        throw new ListConflictError();
      return stored;
    },
    async put(name: string, body: Blob, type: string, signal?: AbortSignal): Promise<void> {
      const response = await scoped(`${url}${name}`, {
        method: "PUT",
        headers: { "Content-Type": type, "If-None-Match": "*" },
        body,
        ...(signal ? { signal } : {}),
      });
      if (!putConfirmed(response.status))
        throw new MusicWriteError(response.status, response.headers.get("etag"));
    },
    /** Resolves once the server says that it is gone. */
    async remove(target: string): Promise<void> {
      const response = await scoped(target, { method: "DELETE" });
      if (!deletionConfirmed(response.status) && !goneStatus(response.status))
        throw new MusicWriteError(response.status, response.headers.get("etag"));
    },
  };
}
