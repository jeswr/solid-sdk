// AUTHORED-BY Claude Opus 5.6
"use client";
/** The songs that are kept on this device, and the ones on their way to it. */
import { toast } from "@jeswr/suite-ui";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { PodSession } from "@/lib/session/pod-session";
import { rememberPage } from "@/shell/sync/service-worker";
import { DOWNLOADED } from "../lib/collections";
import {
  type DownloadStore,
  downloadSong,
  downloadStore,
  type Followed,
  type LibraryReading,
  readLibraryWith,
} from "../lib/data/downloads";
import type { Library } from "../lib/data/library";
import { playlistHref } from "../lib/navigation";
import { smartId } from "../lib/smart/saved";
import { songs } from "../lib/words";

const PAGES = ["", "/tracks", "/albums", "/artists", "/playlists", "/liked", "/history"].map(
  (path) => `/music${path}`,
);
type Urls = readonly string[];
export interface Downloads {
  /** Kept on this device, with the size of each file in bytes. */
  readonly kept: ReadonlyMap<string, number>;
  /** Being downloaded, or waiting for it. */
  readonly waiting: ReadonlySet<string>;
  /** With `list`, the identity of a playlist or album, songs added to it later are downloaded too. */
  download(urls: Urls, list?: string): void;
  /** Deletes the copies, and stops what has not arrived yet. With `list`, that ends for it. */
  remove(urls: Urls, list?: string): void;
  /** Downloads what has joined the followed lists. */
  keepUp(filesOf: (list: string) => Urls): void;
  /** Reads the library in a way that also works without a connection. */
  reading(fetch: typeof globalThis.fetch): Promise<LibraryReading>;
  /** The library as it is on the pod now: songs that left it leave this device, and waiting ones go on. */
  settle(library: Library, reading: LibraryReading): void;
}
interface Work {
  readonly store: DownloadStore;
  readonly ready: Promise<ReadonlyMap<string, number>>;
  /** Songs still to come, the one that is on its way included. */
  readonly queue: Set<string>;
  current: { url: string; controller: AbortController } | undefined;
  /** Unknown until it has been read. */
  followed: Followed | undefined;
  readonly last: { signature?: string };
}
const NONE: Downloads = {
  kept: new Map(),
  waiting: new Set(),
  download() {},
  remove() {},
  keepUp() {},
  reading: async (fetch) => ({
    fetch,
    offline: () => false,
    copied: () => false,
    keep: async () => {},
  }),
  settle() {},
};
const Context = createContext<Downloads>(NONE);
export const useDownloads = () => useContext(Context);

function follow(work: Work, change: (lists: Map<string, ReadonlySet<string>>) => void): void {
  const lists = new Map(work.followed);
  change(lists);
  work.followed = lists;
  // If it can't be kept, songs added later are not downloaded by themselves, as without it.
  void work.store.follow(lists).catch(() => {});
}
const full = (error: unknown) =>
  error instanceof DOMException && error.name === "QuotaExceededError";

export function DownloadsProvider({
  session,
  children,
}: {
  session: PodSession;
  children: ReactNode;
}) {
  const [kept, setKept] = useState<Downloads["kept"]>(NONE.kept);
  const [waiting, setWaiting] = useState<ReadonlySet<string>>(NONE.waiting);
  const latest = useRef(session);
  latest.current = session;
  const { webId, storageUrl } = session;
  /** Whether the followed lists have been read, for which `keepUp` waits. */
  const [knowsLists, setKnowsLists] = useState(false);
  /** Counts how often the copies were deleted while Music was open; each time it starts afresh. */
  const [deletions, setDeletions] = useState(0);
  const work = useRef<Work | undefined>(undefined);

  /**
   * Downloads one song after another until none is left. A song that the pod refuses is given up;
   * while the pod can't be reached the songs stay on the list, and go on once it can.
   */
  const start = useCallback(
    async (asked: boolean) => {
      const mine = work.current;
      if (!mine || mine.current) return;
      const { store, queue } = mine;
      let refused = 0;
      let unreached = 0;
      let problem: unknown;
      for (;;) {
        const [url] = queue;
        if (url === undefined || work.current !== mine) break;
        const controller = new AbortController();
        const { signal } = controller;
        mine.current = { url, controller };
        try {
          const saved = await downloadSong(store, {
            fetch: (input, init) => latest.current.fetch(input, init),
            storage: storageUrl,
            url,
            signal,
          });
          if (work.current !== mine) break;
          if (!saved) {
            // This browser keeps nothing, which goes for the others too.
            refused += queue.size;
            queue.clear();
            setWaiting(NONE.waiting);
            break;
          }
          unreached = 0;
          const size = (await store.sizes()).get(url) ?? 0;
          // Stopped while it was being saved, which can't be broken off.
          if (signal.aborted) await store.remove([url]);
          else if (work.current === mine) setKept((now) => new Map(now).set(url, size));
        } catch (error) {
          // Leaving Music, or the person, stopped it.
          if (work.current !== mine) break;
          if (!signal.aborted) {
            if (error instanceof TypeError) {
              // The next one may do better, unless it is the connection that is gone.
              queue.delete(url);
              queue.add(url);
              if (++unreached < Math.min(2, queue.size)) continue;
              break;
            }
            refused++;
            problem = error;
            if (full(error)) {
              refused += queue.size - 1;
              queue.clear();
            }
          }
        }
        // One that was stopped has left the list already, and may have been put back on it.
        if (!signal.aborted) queue.delete(url);
        if (work.current !== mine) break;
        setWaiting(new Set(queue));
        await store.want([...queue]).catch(() => {});
      }
      mine.current = undefined;
      if (work.current !== mine) return;
      if (refused)
        toast.error(
          full(problem)
            ? `This device is full, so ${songs(refused)} couldn’t be downloaded.`
            : `Couldn’t download ${songs(refused)}. Please try again.`,
        );
      if (asked && queue.size)
        toast.error(
          `Your pod can’t be reached. ${songs(queue.size)} will be downloaded when it can.`,
        );
    },
    [storageUrl],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: A deletion ends what was there.
  useEffect(() => {
    const store = downloadStore(webId, storageUrl, () => {
      if (work.current !== mine) return;
      end();
      setDeletions((count) => count + 1);
    });
    const ready = store.sizes().catch(() => NONE.kept);
    const mine: Work = {
      store,
      ready,
      queue: new Set(),
      current: undefined,
      followed: undefined,
      last: {},
    };
    const end = () => {
      work.current = undefined;
      mine.current?.controller.abort();
      store.close();
      setKept(NONE.kept);
      setWaiting(NONE.waiting);
      setKnowsLists(false);
    };
    work.current = mine;
    void ready.then(async (sizes) => {
      if (work.current !== mine) return;
      if (sizes.size) setKept(sizes);
      const lists = await store.followed().catch(() => new Map<string, ReadonlySet<string>>());
      if (work.current !== mine) return;
      // What was downloaded while this was being read is newer.
      mine.followed = new Map([...lists, ...(mine.followed ?? [])]);
      setKnowsLists(true);
      // What was still to come when Music was last closed.
      const wanted = await store.wanted().catch(() => []);
      if (work.current !== mine || !wanted.length) return;
      for (const url of wanted) if (!sizes.has(url)) mine.queue.add(url);
      setWaiting(new Set(mine.queue));
      void start(false);
    });
    return () => {
      if (work.current === mine) end();
    };
  }, [webId, storageUrl, start, deletions]);

  // A page that was never opened could not be shown without a connection, so these are kept too.
  const any = kept.size > 0;
  useEffect(() => {
    if (any)
      for (const page of [...PAGES, playlistHref(smartId(storageUrl, DOWNLOADED))])
        rememberPage(page);
  }, [any, storageUrl]);

  const value = useMemo<Downloads>(() => {
    const fetchMissing = (mine: Work, urls: Urls, asked: boolean) => {
      const missing = urls.filter((url) => !kept.has(url));
      if (!missing.length) return;
      for (const url of missing) mine.queue.add(url);
      setWaiting(new Set(mine.queue));
      void mine.store.want([...mine.queue]).catch(() => {});
      void start(asked);
    };
    return {
      kept,
      waiting,
      download(urls, list) {
        const mine = work.current;
        if (!mine) return;
        // Without this, a browser may clear them when the device is short of room.
        void navigator.storage?.persist?.().catch(() => {});
        if (list) follow(mine, (lists) => lists.set(list, new Set(urls)));
        fetchMissing(mine, urls, true);
      },
      keepUp(filesOf) {
        const mine = work.current;
        if (!knowsLists || !mine?.followed?.size) return;
        const joined = [...mine.followed].flatMap(([list, known]) => {
          const urls = filesOf(list).filter((url) => !known.has(url));
          return urls.length ? [{ list, known: new Set([...known, ...urls]), urls }] : [];
        });
        if (!joined.length) return;
        follow(mine, (lists) => {
          for (const { list, known } of joined) lists.set(list, known);
        });
        fetchMissing(
          mine,
          joined.flatMap(({ urls }) => urls),
          false,
        );
      },
      remove(urls, list) {
        const mine = work.current;
        if (!mine) return;
        if (list) follow(mine, (lists) => lists.delete(list));
        for (const url of urls) mine.queue.delete(url);
        if (mine.current && urls.includes(mine.current.url)) mine.current.controller.abort();
        setWaiting(new Set(mine.queue));
        void mine.store.want([...mine.queue]).catch(() => {});
        const gone = urls.filter((url) => kept.has(url));
        if (!gone.length) return;
        void mine.store.remove(gone).then(
          () => {
            if (work.current !== mine) return;
            setKept((now) => new Map([...now].filter(([url]) => !gone.includes(url))));
          },
          () => toast.error("Couldn’t remove the download. Please try again."),
        );
      },
      async reading(fetch) {
        const mine = work.current;
        if (!mine) return NONE.reading(fetch);
        const sizes = await mine.ready;
        return readLibraryWith(mine.store, fetch, sizes.size + kept.size > 0, mine.last);
      },
      settle(library, reading) {
        void reading.keep().catch(() => {});
        const mine = work.current;
        if (!mine || reading.copied()) return;
        const there = new Set(library.tracks.map((track) => track.contentUrl));
        const gone = [...kept.keys(), ...mine.queue].filter((url) => !there.has(url));
        if (gone.length) value.remove(gone);
        // The pod answers, so the songs that could not be reached before get another try.
        void start(false);
      },
    };
  }, [kept, waiting, knowsLists, start]);
  return <Context value={value}>{children}</Context>;
}
