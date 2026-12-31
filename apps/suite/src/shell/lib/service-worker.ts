// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
/**
 * The suite's offline service worker (02-suite-shell §10), served from `/service-worker`.
 *
 * It precaches the shell routes and their static assets and, while the browser is offline,
 * answers navigations from that cache with `/offline` as the fallback. Visited pages the shell
 * asks it to remember are kept too, so the recent items on `/offline` open.
 *
 * SECURITY: it never caches storage. It handles same-origin GETs only, never a request that
 * carries `Authorization` or `DPoP`, never a cross-origin or opaque response, and nothing but
 * the suite's own HTML pages and `/_next/static/` assets. The one POST it answers is a link from a
 * phone's share sheet, which it hands to Bookmarks without the network (see `shared`). A part of a
 * video or a recording is asked of the page that plays it, which reads it as the person (see
 * `mediaPart`): the worker is told neither its address nor any credentials, and keeps nothing.
 * Caching signed-in storage reads needs the solid-offline per-account design and is out of scope here.
 *
 * `installServiceWorker` is serialised with `Function.prototype.toString`, so it must stay
 * self-contained: it may use only its parameters and worker globals (`URL`, `URLSearchParams`,
 * `Response`, `Request`, `Promise`, `Set`, `MessageChannel`, `setTimeout`, `ReadableStream`,
 * `AbortController`, `AbortSignal`), never module-level values.
 */

/**
 * Routes precached at install. `/home` is where `/` redirects to, and the manifest's
 * `start_url` and shortcuts must all be listed here so an installed app opens offline
 * (a test pins this). Sub-app pages are account-independent HTML shells.
 */
export const SHELL_ROUTES = [
  "/offline",
  "/",
  "/home",
  // Where a signed-out launch lands: `/home` -> `/signin?next=` (session guard) and `/` -> `/welcome`.
  "/signin",
  "/welcome",
  "/drive/my",
  "/docs",
  "/mail",
  "/calendar",
  "/tasks",
  // Where the Mail, Calendar and Tasks launch routes redirect, so the installed app opens offline.
  "/mail/inbox",
  "/calendar/week",
  // Calendar opens the default view chosen in its settings (client-side), so each view is kept.
  "/calendar/month",
  "/calendar/day",
  "/calendar/agenda",
  "/tasks/inbox",
  // Cards are shown where there is no signal.
  "/wallet",
  "/search",
  "/notifications",
  "/settings/account",
  "/settings/offline",
] as const;
export const SHELL_CACHE_PREFIX = "app-shell-";
/** Starts with "suite-" so Settings › Offline › Clear saved copies removes remembered pages. */
export const PAGES_CACHE_PREFIX = "suite-pages-";
export const PAGES_LIMIT = 30;
export const REMEMBER_PAGE = "remember-page";
/** Sign-out or account change: the worker discards remembered pages and in-flight writes. */
export const FORGET_PAGES = "forget-pages";
/** A player asks this address, with an id only its own page knows, for a part of what it plays. */
export const MEDIA_PART_PATH = "/media-part/";
export const MEDIA_PART = "media-part";

interface ExtendableEventLike {
  waitUntil(promise: Promise<unknown>): void;
}
interface FetchEventLike extends ExtendableEventLike {
  request: Request;
  clientId?: string;
  preloadResponse?: Promise<Response | undefined>;
  respondWith(response: Promise<Response>): void;
}
interface MessageEventLike extends ExtendableEventLike {
  data: unknown;
  ports?: readonly MessagePort[];
}
interface CacheLike {
  match(request: Request | string): Promise<Response | undefined>;
  put(request: Request | string, response: Response): Promise<void>;
  keys(): Promise<readonly Request[]>;
  delete(request: Request | string): Promise<boolean>;
}
export interface WorkerScope {
  location: { origin: string };
  navigator: { onLine: boolean };
  caches: {
    open(name: string): Promise<CacheLike>;
    match(request: string, options: { cacheName: string }): Promise<Response | undefined>;
    keys(): Promise<string[]>;
    delete(name: string): Promise<boolean>;
  };
  clients: {
    claim(): Promise<void>;
    get(
      id: string,
    ): Promise<{ postMessage(message: unknown, ports: MessagePort[]): void } | undefined>;
  };
  registration?: { navigationPreload?: { enable(): Promise<void> } };
  skipWaiting(): Promise<void>;
  fetch(request: Request | string): Promise<Response>;
  addEventListener(
    type: "install" | "activate",
    listener: (event: ExtendableEventLike) => void,
  ): void;
  addEventListener(type: "fetch", listener: (event: FetchEventLike) => void): void;
  addEventListener(type: "message", listener: (event: MessageEventLike) => void): void;
}

export function installServiceWorker(
  sw: WorkerScope,
  version: string,
  routes: readonly string[],
): void {
  const shellName = `app-shell-${version}`;
  const pagesName = `suite-pages-${version}`;
  const ownCaches = ["app-shell-", "suite-pages-"];
  const pagesLimit = 30;
  /** Old builds' leftovers end here, and what is missed is fetched again on its next use. */
  const carriedLimit = 120;
  const origin = sw.location.origin;
  const absolute = (path: string) => `${origin}${path}`;
  const isPage = (response: Response) =>
    response.ok &&
    response.type === "basic" &&
    !response.redirected &&
    (response.headers.get("content-type") ?? "").includes("text/html");
  const isAsset = (response: Response) =>
    response.ok && response.type === "basic" && !response.redirected;
  /** The hashed assets a page loads first; anything later is cached when it is fetched. */
  const assetsIn = (html: string) => {
    const found = new Set<string>();
    for (const match of html.matchAll(/(?:src|href)="(\/_next\/static\/[^"#]+)"/g))
      found.add((match[1] as string).replaceAll("&amp;", "&"));
    return [...found];
  };
  /** A page path the shell may ask to remember: same-origin, no query, not an asset. */
  const isPagePath = (path: unknown): path is string =>
    typeof path === "string" &&
    /^\/(?!\/)[^?#\\\s]*$/.test(path) &&
    !path.startsWith("/_next/") &&
    !path.startsWith("/api/");

  /** Bumped by "forget-pages"; a write that began under an older value is discarded. */
  let generation = 0;
  const pendingMedia = new Set<() => void>();
  const pageNames = async () =>
    (await sw.caches.keys()).filter((name) => name.startsWith("suite-pages-"));
  // Even open() creates a cache. Order opens and deletion, never waiting on a network
  // request. A failed operation must not prevent the next clear.
  let pageWork: Promise<unknown> = Promise.resolve();
  function ordered<T>(work: () => Promise<T>): Promise<T> {
    const result = pageWork.then(work, work);
    pageWork = result;
    return result;
  }

  /**
   * Fetch pages, store them, then fetch each distinct asset they load once. Resolves to one
   * boolean per path: whether that page was stored. `gen` (when given) guards the page writes.
   */
  async function storePages(
    cacheName: string,
    paths: readonly string[],
    gen?: number,
  ): Promise<boolean[]> {
    const wanted = new Set<string>();
    const stored = await Promise.all(
      paths.map(async (path) => {
        try {
          const response = await sw.fetch(absolute(path));
          if (!isPage(response)) return false;
          const html = await response.clone().text();
          const save = async () => {
            if (gen !== undefined && gen !== generation) return false;
            const cache = await sw.caches.open(cacheName);
            await cache.put(absolute(path), response);
            return true;
          };
          if (!(await (gen === undefined ? save() : ordered(save)))) return false;
          for (const found of assetsIn(html)) wanted.add(found);
          return true;
        } catch {
          return false;
        }
      }),
    );
    const shell = await sw.caches.open(shellName);
    await Promise.all(
      [...wanted].map(async (asset) => {
        if (await shell.match(absolute(asset))) return;
        try {
          const file = await sw.fetch(absolute(asset));
          if (isAsset(file)) await shell.put(absolute(asset), file);
        } catch {
          /* Fetched again on first use. */
        }
      }),
    );
    return stored;
  }
  async function asset(event: FetchEventLike): Promise<Response> {
    const { request } = event;
    try {
      const hit = await (await sw.caches.open(shellName)).match(request);
      if (hit) return hit;
    } catch {
      /* A disabled or full cache must never prevent an online load. */
    }
    const response = await sw.fetch(request);
    if (isAsset(response)) {
      const copy = response.clone();
      event.waitUntil(
        sw.caches
          .open(shellName)
          .then((shell) => shell.put(request, copy))
          .catch(() => {}),
      );
    }
    return response;
  }
  async function navigate(event: FetchEventLike, path: string): Promise<Response> {
    const preloaded = await event.preloadResponse?.catch(() => undefined);
    if (preloaded) return preloaded;
    try {
      return await sw.fetch(event.request);
    } catch {
      for (const name of [pagesName, shellName]) {
        const hit = await sw.caches.match(absolute(path), { cacheName: name });
        if (hit) return hit;
      }
      const fallback = await (await sw.caches.open(shellName)).match(absolute("/offline"));
      return (
        fallback ??
        new Response("You're offline.", {
          status: 503,
          headers: { "content-type": "text/plain; charset=utf-8" },
        })
      );
    }
  }
  /**
   * What a phone's share sheet sends (the manifest's `share_target`), moved after the `#` of the
   * Bookmarks page. It never reaches a server, and nothing is kept until the person presses Save.
   */
  async function shared(request: Request): Promise<Response> {
    const given = new URLSearchParams();
    try {
      const form = await request.formData();
      const text = (name: string) => String(form.get(name) ?? "").trim();
      const link = text("url") || text("text");
      if (link) given.set("add", link);
      if (link && text("title")) given.set("title", text("title"));
      // Words shared beside a link are kept as its note.
      if (text("url") && text("text") && text("text") !== text("url"))
        given.set("note", text("text"));
    } catch {
      /* Bookmarks still opens, with nothing filled in. */
    }
    const hash = given.toString();
    return Response.redirect(absolute(`/bookmarks${hash ? `#${hash}` : ""}`), 303);
  }
  // A page can disappear or seek repeatedly before answering. Bound the ports
  // kept open for it, allowing a video and a recording to seek independently.
  const mediaRequests = new Map<string, Set<() => void>>();
  /**
   * A part of a video or a recording, from the page that plays it and from no other. Only ever one
   * of these, so that nothing from a pod can be opened as a page of the suite.
   */
  async function mediaPart(event: FetchEventLike, id: string): Promise<Response> {
    const none = (status: number) =>
      new Response(null, { status, headers: { "cache-control": "no-store" } });
    const gen = generation;
    const { clientId } = event;
    const { headers, signal, destination } = event.request;
    const asked = /^bytes=(\d{1,16})-(\d{1,16})?$/i.exec(headers.get("range") ?? "");
    const start = Number(asked?.[1]);
    const end = asked?.[2] === undefined ? undefined : Number(asked[2]);
    if (
      !Number.isSafeInteger(start) ||
      (end !== undefined && (!Number.isSafeInteger(end) || end < start)) ||
      !clientId ||
      signal.aborted
    )
      return none(404);
    const read = async (start: number, signal: AbortSignal) => {
      // A suspended page can stall the lookup itself. Sign-out, cancellation
      // and the same 30 second deadline cover both lookup and playback.
      let askedPage = false;
      const given = await new Promise<unknown>((resolve) => {
        let reply: MessagePort | undefined;
        let pending = new Set<() => void>();
        // Tell the page too, so that it stops reading a part nobody is waiting for.
        const stop = () => {
          reply?.postMessage(null);
          finish(null);
        };
        const late = setTimeout(stop, 30_000);
        const finish = (data: unknown) => {
          clearTimeout(late);
          signal.removeEventListener("abort", stop);
          pendingMedia.delete(stop);
          pending.delete(stop);
          if (!pending.size && mediaRequests.get(clientId) === pending)
            mediaRequests.delete(clientId);
          reply?.close();
          resolve(data);
        };
        pendingMedia.add(stop);
        signal.addEventListener("abort", stop, { once: true });
        void sw.clients.get(clientId).then((page) => {
          if (!pendingMedia.has(stop)) return;
          if (!page) return stop();
          const { port1, port2 } = new MessageChannel();
          reply = port1;
          port1.onmessage = ({ data }) => finish(data);
          port1.onmessageerror = stop;
          pending = mediaRequests.get(clientId) ?? pending;
          pending.add(stop);
          mediaRequests.set(clientId, pending);
          if (pending.size > 8) {
            const [oldest] = pending;
            (oldest as () => void)();
          }
          askedPage = true;
          try {
            page.postMessage(
              { type: "media-part", id, destination, start, ...(end === undefined ? {} : { end }) },
              [port2],
            );
          } catch {
            port2.close();
            stop();
          }
        }, stop);
      });
      if (!askedPage) return none(404);
      const { body, size, type, start: offset, status } = (given ?? {}) as Record<string, unknown>;
      if (
        signal.aborted ||
        gen !== generation ||
        (offset !== undefined && offset !== start) ||
        typeof size !== "number" ||
        !Number.isSafeInteger(size) ||
        size <= 0 ||
        typeof type !== "string" ||
        !type.startsWith(`${destination}/`) ||
        !/^(?:audio|video)\/[\w.+-]+$/.test(type)
      )
        return none(504);
      // Only the page can say how long this recording is. A refusal, an
      // interrupted read or a malformed reply must never disclose a length.
      if (status === 416 && offset === start && start >= size && body === undefined)
        return new Response(null, {
          status: 416,
          headers: {
            "accept-ranges": "bytes",
            "cache-control": "no-store",
            "content-length": "0",
            "content-range": `bytes */${size}`,
          },
        });
      if (
        status !== undefined ||
        !(body instanceof ArrayBuffer) ||
        !body.byteLength ||
        body.byteLength > 2 ** 20 ||
        size - start < body.byteLength
      )
        return none(504);
      // A page opened before this worker was installed can still send a
      // full part without an offset, even for Safari's two-byte probe.
      const part =
        end !== undefined && end - start < body.byteLength - 1
          ? body.slice(0, end - start + 1)
          : body;
      return { part, size, type };
    };
    const first = await read(start, signal);
    if (first instanceof Response) return first;
    const { size, type, part } = first;
    // For an open range the player asks again after each part. WebKit can
    // specify the last byte of the entire movie and expect it in this response.
    const last = end === undefined ? start + part.byteLength - 1 : Math.min(end, size - 1);
    const length = last - start + 1;
    const remaining = (head: ArrayBuffer | undefined) => {
      let at = start;
      const cancel = new AbortController();
      const wanted = AbortSignal.any([signal, cancel.signal]);
      return new ReadableStream<Uint8Array>(
        {
          async pull(controller) {
            if (wanted.aborted || gen !== generation) throw new Error("Playback stopped");
            let bytes = head;
            head = undefined;
            if (!bytes) {
              const next = await read(at, wanted);
              if (next instanceof Response || next.type !== type || next.size !== size)
                throw new Error("Part unavailable");
              bytes = next.part;
            }
            controller.enqueue(new Uint8Array(bytes));
            at += bytes.byteLength;
            if (at > last) controller.close();
          },
          cancel: () => cancel.abort(),
        },
        // Never read ahead on a seek or keep a queue of parts in the worker.
        { highWaterMark: 0 },
      );
    };
    return new Response(length === part.byteLength ? part : remaining(part), {
      status: 206,
      headers: {
        "accept-ranges": "bytes",
        "cache-control": "no-store",
        "content-length": String(length),
        "content-range": `bytes ${start}-${last}/${size}`,
        "content-type": type,
        "x-content-type-options": "nosniff",
      },
    });
  }
  async function remember(path: string): Promise<void> {
    const gen = generation;
    if (!(await storePages(pagesName, [path], gen))[0]) return;
    await ordered(async () => {
      if (gen !== generation) return;
      const pages = await sw.caches.open(pagesName);
      const keys = await pages.keys();
      await Promise.all(
        keys.slice(0, Math.max(0, keys.length - pagesLimit)).map((key) => pages.delete(key)),
      );
    });
  }
  /** Paths remembered by earlier builds, oldest first, validated and de-duplicated. */
  async function rememberedPaths(): Promise<string[]> {
    const found: string[] = [];
    for (const name of (await pageNames()).filter((item) => item !== pagesName)) {
      try {
        for (const key of await (await sw.caches.open(name)).keys()) {
          const url = new URL(key.url);
          if (url.origin === origin && isPagePath(url.pathname) && !url.search)
            found.push(url.pathname);
        }
      } catch {
        /* Unreadable old cache: those pages are visited again. */
      }
    }
    return [...new Set(found)].slice(-pagesLimit);
  }

  /**
   * Keep the assets the previous worker fetched when they were first needed. A page of this build
   * may have loaded some of them (a module that opens a card offline, say) while that worker was
   * still in charge, and nothing would fetch them again before the connection goes. Their names
   * change with their content, so an old one is never wrong.
   */
  async function carryAssets(): Promise<void> {
    const shell = await sw.caches.open(shellName);
    const found: { from: CacheLike; key: Request }[] = [];
    for (const name of await sw.caches.keys()) {
      if (!name.startsWith("app-shell-") || name === shellName) continue;
      const from = await sw.caches.open(name);
      for (const key of await from.keys()) {
        if (!new URL(key.url).pathname.startsWith("/_next/static/")) continue;
        const own = await shell.match(key);
        if (!own) found.push({ from, key });
      }
    }
    // The last ones fetched, which a cache lists last.
    await Promise.allSettled(
      found
        .slice(-carriedLimit)
        .map(async ({ from, key }) => shell.put(key, (await from.match(key)) as Response)),
    );
  }

  sw.addEventListener("install", (event) => {
    event.waitUntil(
      (async () => {
        const gen = generation;
        const [fallback = "/offline", ...rest] = routes;
        // The fallback page is required; the other shell routes are best effort.
        const [stored] = await storePages(shellName, [fallback, ...rest]);
        if (!stored) throw new Error("Offline page unavailable");
        // Warm remembered pages while the previous worker still serves; activate never waits on
        // the network, and the old caches stay until these exist.
        try {
          await storePages(pagesName, await ordered(rememberedPaths), gen);
        } catch {
          /* Best effort: those pages are visited again. */
        }
        await sw.skipWaiting();
      })(),
    );
  });
  sw.addEventListener("activate", (event) => {
    event.waitUntil(
      (async () => {
        try {
          await carryAssets();
        } catch {
          /* A full or unreadable cache: they are fetched again on their next use. */
        }
        const names = await sw.caches.keys();
        await Promise.all(
          names
            .filter(
              (name) =>
                ownCaches.some((prefix) => name.startsWith(prefix)) &&
                name !== shellName &&
                name !== pagesName,
            )
            .map((name) => sw.caches.delete(name)),
        );
        await sw.registration?.navigationPreload?.enable().catch(() => {});
        await sw.clients.claim();
      })(),
    );
  });
  sw.addEventListener("fetch", (event) => {
    const request = event.request;
    if (request.method === "POST" && request.mode === "navigate") {
      const { origin: from, pathname } = new URL(request.url);
      if (from === origin && pathname === "/bookmarks") event.respondWith(shared(request));
      return;
    }
    if (request.method !== "GET") return;
    if (request.headers.has("authorization") || request.headers.has("dpop")) return;
    const url = new URL(request.url);
    if (url.origin !== origin) return;
    if (url.pathname.startsWith("/_next/static/")) return event.respondWith(asset(event));
    if (
      url.pathname.startsWith("/media-part/") &&
      (request.destination === "video" || request.destination === "audio")
    )
      return event.respondWith(mediaPart(event, url.pathname.slice("/media-part/".length)));
    // Network-first even when the browser has not detected a lost connection.
    if (request.mode === "navigate") event.respondWith(navigate(event, url.pathname));
  });
  sw.addEventListener("message", (event) => {
    const data = event.data as { type?: unknown; path?: unknown } | null;
    if (data?.type === "forget-pages") {
      generation += 1;
      for (const stop of pendingMedia) stop();
      event.waitUntil(
        ordered(async () => {
          const names = await pageNames();
          await Promise.all(names.map((name) => sw.caches.delete(name)));
          event.ports?.[0]?.postMessage("forgotten");
        }),
      );
      return;
    }
    if (data?.type !== "remember-page" || !isPagePath(data.path) || !sw.navigator.onLine) return;
    event.waitUntil(remember(data.path));
  });
}

/** The `/service-worker` body: the worker above, invoked with this build's version and routes. */
export function serviceWorkerSource(version: string, routes: readonly string[] = SHELL_ROUTES) {
  return `"use strict";\n(${installServiceWorker.toString()})(self, ${JSON.stringify(version)}, ${JSON.stringify(routes)});\n`;
}
