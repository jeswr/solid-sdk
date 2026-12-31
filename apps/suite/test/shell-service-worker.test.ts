// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2-Astra
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { openVideo, PART_BYTES } from "../src/apps/photos/lib/browser/video-stream";
import {
  installServiceWorker,
  MEDIA_PART,
  PAGES_CACHE_PREFIX,
  PAGES_LIMIT,
  REMEMBER_PAGE,
  SHELL_CACHE_PREFIX,
  SHELL_ROUTES,
  serviceWorkerSource,
  type WorkerScope,
} from "../src/shell/lib/service-worker";

const origin = "https://suite.example";
const html = (body: string) =>
  `<!doctype html><link rel="stylesheet" href="/_next/static/css/app.css"><script src="/_next/static/chunks/${body}.js" async></script><script src="/_next/static/chunks/shared.js"></script><img src="/icon.svg"><h1>${body}</h1>`;

/** Node's Response has type "default"; the browser's same-origin responses are "basic". */
function basic(body: string | null, init: ResponseInit & { redirected?: boolean } = {}) {
  const response = new Response(body, init);
  Object.defineProperty(response, "type", { value: "basic" });
  if (init.redirected) Object.defineProperty(response, "redirected", { value: true });
  return response;
}
const page = (name: string) =>
  basic(html(name), { headers: { "content-type": "text/html; charset=utf-8" } });

class FakeCache {
  readonly entries = new Map<string, Response>();
  async match(request: Request | string) {
    return this.entries.get(typeof request === "string" ? request : request.url)?.clone();
  }
  async put(request: Request | string, response: Response) {
    const key = typeof request === "string" ? request : request.url;
    this.entries.delete(key);
    this.entries.set(key, response);
  }
  async keys() {
    return [...this.entries.keys()].map((url) => new Request(url));
  }
  async delete(request: Request | string) {
    return this.entries.delete(typeof request === "string" ? request : request.url);
  }
}

type Listener = (event: never) => void;
function scope(responses: Record<string, () => Response | Promise<Response>> = {}) {
  const stores = new Map<string, FakeCache>();
  const listeners = new Map<string, Listener>();
  const fetcher = vi.fn(async (request: Request | string) => {
    const url = typeof request === "string" ? request : request.url;
    const respond = responses[url.slice(origin.length)] ?? responses[url];
    if (!respond) throw new TypeError("Failed to fetch");
    return respond();
  });
  const sw = {
    location: { origin },
    navigator: { onLine: true },
    caches: {
      async match(request: string, { cacheName }: { cacheName: string }) {
        return stores.get(cacheName)?.match(request);
      },
      async open(name: string) {
        const cache = stores.get(name) ?? new FakeCache();
        stores.set(name, cache);
        return cache;
      },
      async keys() {
        return [...stores.keys()];
      },
      async delete(name: string) {
        return stores.delete(name);
      },
    },
    clients: { claim: vi.fn(async () => {}) },
    skipWaiting: vi.fn(async () => {}),
    fetch: fetcher,
    addEventListener(type: string, listener: Listener) {
      listeners.set(type, listener);
    },
  };
  const dispatch = async (type: string, extra: Record<string, unknown> = {}) => {
    const waits: Promise<unknown>[] = [];
    let response: Promise<Response> | undefined;
    const event = {
      ...extra,
      waitUntil: (promise: Promise<unknown>) => waits.push(promise),
      respondWith: (promise: Promise<Response>) => {
        response = promise;
      },
    };
    (listeners.get(type) as (event: unknown) => void)(event);
    const result = await response;
    await Promise.all(waits);
    return result;
  };
  return { sw, stores, fetcher, dispatch, listeners };
}
const shellRoutes = Object.fromEntries(
  SHELL_ROUTES.map((route) => [route, () => page(route.slice(1) || "home")]),
);
const assets = {
  "/_next/static/css/app.css": () => basic("body{}"),
  "/_next/static/chunks/shared.js": () => basic("shared"),
  "/_next/static/chunks/offline.js": () => basic("offline"),
};
const navigation = (path: string, init: RequestInit = {}) =>
  new Request(`${origin}${path}`, { ...init, mode: "same-origin" });
/** `mode: "navigate"` cannot be constructed outside a browser; fake the getter. */
function navigate(path: string) {
  const request = navigation(path);
  Object.defineProperty(request, "mode", { value: "navigate" });
  return request;
}
async function installed(responses: Record<string, () => Response | Promise<Response>> = {}) {
  const context = scope({ ...shellRoutes, ...assets, ...responses });
  installServiceWorker(context.sw as unknown as WorkerScope, "v2", SHELL_ROUTES);
  await context.dispatch("install");
  return context;
}

describe("service worker source", () => {
  it("is self-contained and carries the version and routes", async () => {
    const source = serviceWorkerSource("abc");
    expect(source.startsWith('"use strict";\n(function installServiceWorker(')).toBe(true);
    expect(source).toContain('"abc", ["/offline","/","/home","/signin","/welcome","/drive/my"');
    const context = scope();
    new Function("self", source)(context.sw);
    expect([...context.listeners.keys()]).toEqual(["install", "activate", "fetch", "message"]);
    expect(serviceWorkerSource("abc", ["/offline"])).toContain('"abc", ["/offline"]);');
  });
  it("names its caches so Clear saved copies removes pages but keeps the shell", () => {
    expect(SHELL_CACHE_PREFIX).toBe("app-shell-");
    expect(PAGES_CACHE_PREFIX).toBe("suite-pages-");
    expect(PAGES_LIMIT).toBe(30);
    expect(REMEMBER_PAGE).toBe("remember-page");
    expect(SHELL_ROUTES[0]).toBe("/offline");
  });
});

describe("install and activate", () => {
  it("precaches the shell routes and the assets they load first", async () => {
    const { stores, sw, fetcher } = await installed();
    const shell = stores.get("app-shell-v2") as FakeCache;
    expect([...shell.entries.keys()]).toEqual(
      expect.arrayContaining([
        `${origin}/offline`,
        `${origin}/drive/my`,
        `${origin}/_next/static/css/app.css`,
        `${origin}/_next/static/chunks/shared.js`,
        `${origin}/_next/static/chunks/offline.js`,
      ]),
    );
    // A missing asset is fetched on first use; images outside /_next/static are never cached.
    expect(shell.entries.has(`${origin}/_next/static/chunks/search.js`)).toBe(false);
    expect(shell.entries.has(`${origin}/icon.svg`)).toBe(false);
    // Shared assets are fetched once.
    expect(
      fetcher.mock.calls.filter(([url]) => url === `${origin}/_next/static/chunks/shared.js`),
    ).toHaveLength(1);
    expect(sw.skipWaiting).toHaveBeenCalledOnce();
  });

  it("fails install without the offline page and tolerates other missing routes", async () => {
    const missing = scope({ ...assets });
    installServiceWorker(missing.sw as unknown as WorkerScope, "v2", SHELL_ROUTES);
    await expect(missing.dispatch("install")).rejects.toThrow("Offline page unavailable");
    const partial = scope({ "/offline": () => page("offline") });
    installServiceWorker(partial.sw as unknown as WorkerScope, "v2", ["/offline", "/missing"]);
    await partial.dispatch("install");
    expect(partial.stores.get("app-shell-v2")?.entries.has(`${origin}/offline`)).toBe(true);
    expect(partial.sw.skipWaiting).toHaveBeenCalledOnce();
  });

  it.each([
    ["an error", () => basic("no", { status: 500, headers: { "content-type": "text/html" } })],
    [
      "a redirect",
      () => basic("x", { redirected: true, headers: { "content-type": "text/html" } }),
    ],
    ["not HTML", () => basic("{}", { headers: { "content-type": "application/json" } })],
    ["no content type", () => basic(null)],
    ["cross-origin", () => new Response("x", { headers: { "content-type": "text/html" } })],
  ])("never stores %s as a page", async (_name, respond) => {
    const context = scope({ "/offline": respond });
    installServiceWorker(context.sw as unknown as WorkerScope, "v2", SHELL_ROUTES);
    await expect(context.dispatch("install")).rejects.toThrow("Offline page unavailable");
  });

  it("removes old versions of its own caches and takes control", async () => {
    const context = await installed();
    for (const name of ["app-shell-v1", "suite-pages-v1", "suite-pages-v2", "other-app"])
      await context.sw.caches.open(name);
    await context.dispatch("activate");
    expect([...context.stores.keys()].sort()).toEqual(
      ["app-shell-v2", "other-app", "suite-pages-v2"].sort(),
    );
    expect(context.sw.clients.claim).toHaveBeenCalledOnce();
  });

  /** The next build's worker, over the caches of the one before it. */
  async function replaced(before: [string, string][]) {
    const context = scope({ ...shellRoutes, ...assets });
    installServiceWorker(context.sw as unknown as WorkerScope, "v1", SHELL_ROUTES);
    await context.dispatch("install");
    await context.dispatch("activate");
    const old = await context.sw.caches.open("app-shell-v1");
    for (const [path, body] of before) await old.put(`${origin}${path}`, basic(body));
    installServiceWorker(context.sw as unknown as WorkerScope, "v2", SHELL_ROUTES);
    await context.dispatch("install");
    return context;
  }
  // A page of the new build loads them through the old worker, whose cache is then deleted.
  it("keeps what the previous worker fetched when it was first needed", async () => {
    const module = "/_next/static/media/writer.wasm";
    const chunk = "/_next/static/chunks/writer.js";
    const context = await replaced([
      [module, "module"],
      [chunk, "chunk"],
      ["/other.js", "no asset"],
      // The new build brought this one along itself.
      ["/_next/static/chunks/shared.js", "old copy"],
    ]);
    const calls = context.fetcher.mock.calls.length;
    await context.dispatch("activate");
    for (const [path, body] of [
      [module, "module"],
      [chunk, "chunk"],
      ["/_next/static/chunks/shared.js", "shared"],
    ] as const) {
      const request = new Request(`${origin}${path}`);
      expect(await (await context.dispatch("fetch", { request }))?.text()).toBe(body);
    }
    expect(context.fetcher.mock.calls.length).toBe(calls);
    const kept = context.stores.get("app-shell-v2") as FakeCache;
    expect(kept.entries.has(`${origin}/other.js`)).toBe(false);
    // The new build's own pages are never replaced by the old ones.
    expect(context.stores.has("app-shell-v1")).toBe(false);
  });

  it("keeps only the latest of what old builds left behind", async () => {
    const left = Array.from({ length: 200 }, (_, i) => `/_next/static/chunks/old-${i}.js`);
    const context = await replaced(left.map((path) => [path, path]));
    await context.dispatch("activate");
    const kept = [...(context.stores.get("app-shell-v2") as FakeCache).entries.keys()].filter(
      (url) => url.includes("/old-"),
    );
    expect(kept).toEqual(left.slice(-120).map((path) => `${origin}${path}`));
  });

  it("takes over even when the old files can't be kept", async () => {
    const context = await replaced([["/_next/static/chunks/a.js", "a"]]);
    const shell = context.stores.get("app-shell-v2") as FakeCache;
    vi.spyOn(shell, "match").mockRejectedValue(new Error("unreadable"));
    await context.dispatch("activate");
    expect(context.stores.has("app-shell-v1")).toBe(false);
    expect(context.sw.clients.claim).toHaveBeenCalled();
  });

  it("precaches the launch and shortcut routes so an installed app opens offline", async () => {
    const { stores } = await installed();
    const shell = stores.get("app-shell-v2") as FakeCache;
    for (const route of ["/home", "/docs", "/mail", "/calendar", "/tasks", "/drive/my", "/wallet"])
      expect(shell.entries.has(`${origin}${route}`), route).toBe(true);
    // Launched offline, /home and a shortcut open their own precached page, not /offline.
    let online = true;
    const launch = await installed(
      Object.fromEntries(
        ["/home", "/docs"].map((route) => [
          route,
          () => {
            if (!online) throw new TypeError("Failed to fetch");
            return page(route.slice(1));
          },
        ]),
      ),
    );
    online = false;
    for (const route of ["/home", "/docs"]) {
      const served = await launch.dispatch("fetch", { request: navigate(route) });
      expect(await served?.text()).toContain(`<h1>${route.slice(1)}</h1>`);
    }
  });

  /** A scope with an earlier build's remembered pages, before this build installs. */
  async function upgrading(
    responses: Record<string, () => Response | Promise<Response>>,
    remembered: (string | [string, Response])[],
  ) {
    const context = scope({ ...shellRoutes, ...assets, ...responses });
    const old = await context.sw.caches.open("suite-pages-v1");
    await context.sw.caches.open("app-shell-v1");
    for (const entry of remembered) {
      const [url, response] =
        typeof entry === "string" ? [`${origin}${entry}`, page("old")] : entry;
      await old.put(url, response);
    }
    installServiceWorker(context.sw as unknown as WorkerScope, "v2", SHELL_ROUTES);
    return context;
  }

  it("warms remembered pages during install and keeps the old caches until activate", async () => {
    const context = await upgrading({ "/notes/a": () => page("notes a fresh") }, [
      "/notes/a",
      "/notes/gone",
    ]);
    await context.dispatch("install");
    const saved = context.stores.get("suite-pages-v2") as FakeCache;
    expect(await (await saved.match(`${origin}/notes/a`))?.text()).toContain("notes a fresh");
    // A path that no longer serves a page is not kept.
    expect(saved.entries.has(`${origin}/notes/gone`)).toBe(false);
    // The previous worker still serves from its caches until the new one activates.
    expect(context.stores.has("suite-pages-v1")).toBe(true);
    expect(context.stores.has("app-shell-v1")).toBe(true);
    const calls = context.fetcher.mock.calls.length;
    await context.dispatch("activate");
    // Activation does no network work and only then removes the old caches.
    expect(context.fetcher.mock.calls.length).toBe(calls);
    expect(context.stores.has("suite-pages-v1")).toBe(false);
    expect(context.stores.has("app-shell-v1")).toBe(false);
    expect(context.stores.has("suite-pages-v2")).toBe(true);
  });

  it("caps warmed pages and fetches each shared asset once", async () => {
    const paths = Array.from({ length: PAGES_LIMIT + 5 }, (_, i) => `/p/${i}`);
    const context = await upgrading(
      Object.fromEntries(paths.map((path) => [path, () => page(path)])),
      paths,
    );
    await context.dispatch("install");
    const saved = context.stores.get("suite-pages-v2") as FakeCache;
    expect(saved.entries.size).toBe(PAGES_LIMIT);
    expect(saved.entries.has(`${origin}/p/4`)).toBe(false);
    expect(saved.entries.has(`${origin}/p/${PAGES_LIMIT + 4}`)).toBe(true);
    const sharedFetches = context.fetcher.mock.calls.filter(
      ([url]) => url === `${origin}/_next/static/chunks/shared.js`,
    );
    expect(sharedFetches).toHaveLength(1);
  });

  it("never warms an unsafe path from an old cache", async () => {
    const context = await upgrading({}, [
      "/search?q=secret",
      "/api/session",
      ["https://evil.example/x", page("x")],
    ]);
    await context.dispatch("install");
    const fetched = context.fetcher.mock.calls.map(([url]) => String(url));
    expect(fetched.some((url) => /secret|api|evil/.test(url))).toBe(false);
  });

  it("still installs when reading the old caches fails", async () => {
    const context = await upgrading({}, ["/notes/a"]);
    const open = context.sw.caches.open.bind(context.sw.caches);
    context.sw.caches.open = async (name: string) => {
      if (name === "suite-pages-v1") throw new Error("unreadable");
      return open(name);
    };
    await context.dispatch("install");
    expect(context.sw.skipWaiting).toHaveBeenCalledOnce();
    expect((context.stores.get("suite-pages-v2") as FakeCache | undefined)?.entries.size ?? 0).toBe(
      0,
    );
  });

  it.each([false, true])("enables supported navigation preload (failure: %s)", async (fails) => {
    const context = await installed();
    const enable = vi.fn(async () => {
      if (fails) throw new Error("unavailable");
    });
    Object.assign(context.sw, { registration: { navigationPreload: { enable } } });
    await context.dispatch("activate");
    expect(enable).toHaveBeenCalledOnce();
    expect(context.sw.clients.claim).toHaveBeenCalledOnce();
    Object.assign(context.sw, { registration: {} });
    await context.dispatch("activate");
  });

  it("discovers assets with query strings and decodes HTML ampersands", async () => {
    const asset = "/_next/static/app.js?v=1&build=2";
    const { stores, fetcher } = await installed({
      "/offline": () =>
        basic('<script src="/_next/static/app.js?v=1&amp;build=2"></script>', {
          headers: { "content-type": "text/html" },
        }),
      [asset]: () => basic("queried"),
    });
    expect(fetcher).toHaveBeenCalledWith(`${origin}${asset}`);
    expect(stores.get("app-shell-v2")?.entries.has(`${origin}${asset}`)).toBe(true);
  });
});

describe("fetch", () => {
  it("never handles writes, credentialed, cross-origin or storage requests", async () => {
    const { dispatch } = await installed();
    for (const request of [
      new Request(`${origin}/_next/static/chunks/shared.js`, { method: "POST", body: "x" }),
      new Request(`${origin}/_next/static/chunks/shared.js`, {
        headers: { Authorization: "DPoP token" },
      }),
      new Request(`${origin}/_next/static/chunks/shared.js`, { headers: { DPoP: "proof" } }),
      new Request("https://alice.example.org/_next/static/chunks/shared.js"),
      new Request("https://alice.example.org/notes.ttl"),
      new Request(`${origin}/drive/my?_rsc=1`, { headers: { RSC: "1" } }),
    ])
      expect(await dispatch("fetch", { request })).toBeUndefined();
  });

  it("serves static assets cache-first and caches successful misses", async () => {
    let served = 0;
    const { dispatch, stores } = await installed({
      "/_next/static/chunks/late.js": () => basic(`late ${++served}`),
      "/_next/static/chunks/broken.js": () => basic("gone", { status: 404 }),
    });
    const hit = await dispatch("fetch", {
      request: new Request(`${origin}/_next/static/chunks/shared.js`),
    });
    expect(await hit?.text()).toBe("shared");
    const late = () =>
      dispatch("fetch", { request: new Request(`${origin}/_next/static/chunks/late.js`) });
    expect(await (await late())?.text()).toBe("late 1");
    expect(await (await late())?.text()).toBe("late 1");
    const broken = await dispatch("fetch", {
      request: new Request(`${origin}/_next/static/chunks/broken.js`),
    });
    expect(broken?.status).toBe(404);
    expect(stores.get("app-shell-v2")?.entries.has(`${origin}/_next/static/chunks/broken.js`)).toBe(
      false,
    );
  });

  it("returns online navigations untouched and falls back even if the browser reports online", async () => {
    const response = page("tasks live");
    const { dispatch, sw } = await installed({ "/tasks/upcoming": () => response });
    expect(await dispatch("fetch", { request: navigate("/tasks/upcoming") })).toBe(response);
    expect(sw.navigator.onLine).toBe(true);
    expect(
      await (await dispatch("fetch", { request: navigate("/unreachable") }))?.text(),
    ).toContain("<h1>offline</h1>");
  });

  it("uses navigation preload and fetches normally if it fails", async () => {
    const { dispatch } = await installed({ "/docs": () => page("network") });
    const preloaded = page("preloaded");
    expect(
      await dispatch("fetch", {
        request: navigate("/docs"),
        preloadResponse: Promise.resolve(preloaded),
      }),
    ).toBe(preloaded);
    expect(
      await (
        await dispatch("fetch", {
          request: navigate("/docs"),
          preloadResponse: Promise.reject(new Error("preload failed")),
        })
      )?.text(),
    ).toContain("network");
    expect(
      await (
        await dispatch("fetch", {
          request: navigate("/docs"),
          preloadResponse: Promise.resolve(undefined),
        })
      )?.text(),
    ).toContain("network");
  });

  it.each([
    "open",
    "match",
    "put",
  ] as const)("returns online assets when cache %s fails", async (operation) => {
    const { sw, dispatch, stores } = await installed({
      "/_next/static/new.js": () => basic("online"),
    });
    if (operation === "open") vi.spyOn(sw.caches, "open").mockRejectedValue(new Error("blocked"));
    else
      vi.spyOn(stores.get("app-shell-v2") as FakeCache, operation).mockRejectedValue(
        new Error("full"),
      );
    expect(
      await (
        await dispatch("fetch", { request: new Request(`${origin}/_next/static/new.js`) })
      )?.text(),
    ).toBe("online");
  });

  it("returns an asset before its cache write finishes", async () => {
    const { listeners, stores } = await installed({
      "/_next/static/new.js": () => basic("online"),
    });
    let finish!: () => void;
    vi.spyOn(stores.get("app-shell-v2") as FakeCache, "put").mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const waits: Promise<unknown>[] = [];
    let response!: Promise<Response>;
    (listeners.get("fetch") as (event: unknown) => void)({
      request: new Request(`${origin}/_next/static/new.js`),
      waitUntil: (promise: Promise<unknown>) => waits.push(promise),
      respondWith: (promise: Promise<Response>) => {
        response = promise;
      },
    });
    expect(await (await response).text()).toBe("online");
    expect(waits).toHaveLength(1);
    finish();
    await Promise.all(waits);
  });

  it.each([
    ["redirected", () => basic("redirect", { redirected: true })],
    ["cross-origin", () => new Response("opaque")],
  ])("never caches %s assets", async (_name, respond) => {
    const { dispatch, stores } = await installed({ "/_next/static/unsafe.js": respond });
    await dispatch("fetch", { request: new Request(`${origin}/_next/static/unsafe.js`) });
    expect(stores.get("app-shell-v2")?.entries.has(`${origin}/_next/static/unsafe.js`)).toBe(false);
  });

  it("offline: tries the network, then saved pages, then the shell, then /offline", async () => {
    let network = false;
    const { dispatch, sw, stores } = await installed({
      "/tasks/today": () => {
        if (network) return page("tasks live");
        throw new TypeError("Failed to fetch");
      },
    });
    sw.navigator.onLine = false;
    await (await sw.caches.open("suite-pages-v2")).put(`${origin}/docs`, page("docs saved"));
    const body = async (path: string) =>
      (await (await dispatch("fetch", { request: navigate(path) }))?.text()) ?? "";
    expect(await body("/docs?x=1")).toContain("docs saved");
    expect(await body("/search")).toContain("<h1>search</h1>");
    expect(await body("/tasks/upcoming")).toContain("<h1>offline</h1>");
    network = true;
    expect(await body("/tasks/today")).toContain("tasks live");
    stores.get("app-shell-v2")?.entries.delete(`${origin}/offline`);
    const last = await dispatch("fetch", { request: navigate("/tasks/upcoming") });
    expect(last?.status).toBe(503);
    expect(await last?.text()).toBe("You're offline.");
  });
});

describe("remember-page", () => {
  it("ignores anything but a same-origin page path while online", async () => {
    const { dispatch, sw, fetcher } = await installed();
    const calls = fetcher.mock.calls.length;
    for (const data of [
      null,
      "remember-page",
      { type: "other", path: "/search" },
      { type: REMEMBER_PAGE },
      { type: REMEMBER_PAGE, path: "//evil.example/" },
      { type: REMEMBER_PAGE, path: "https://evil.example/" },
      { type: REMEMBER_PAGE, path: "/search?q=secret" },
      { type: REMEMBER_PAGE, path: "/_next/static/chunks/shared.js" },
      { type: REMEMBER_PAGE, path: "/api/session" },
    ])
      await dispatch("message", { data });
    sw.navigator.onLine = false;
    await dispatch("message", { data: { type: REMEMBER_PAGE, path: "/search" } });
    expect(fetcher.mock.calls.length).toBe(calls);
  });

  it("keeps the most recent pages and their assets", async () => {
    const pages = Object.fromEntries(
      Array.from({ length: PAGES_LIMIT + 2 }, (_, i) => [`/p/${i}`, () => page(`p${i}`)]),
    );
    const { dispatch, stores } = await installed({
      ...pages,
      "/_next/static/chunks/p0.js": () => basic("p0"),
      "/_next/static/chunks/p1.js": () => {
        throw new TypeError("Failed to fetch");
      },
      "/_next/static/chunks/p2.js": () => basic("gone", { status: 404 }),
    });
    for (let i = 0; i < PAGES_LIMIT + 2; i++)
      await dispatch("message", { data: { type: REMEMBER_PAGE, path: `/p/${i}` } });
    const saved = stores.get("suite-pages-v2") as FakeCache;
    expect(saved.entries.size).toBe(PAGES_LIMIT);
    expect(saved.entries.has(`${origin}/p/0`)).toBe(false);
    expect(saved.entries.has(`${origin}/p/${PAGES_LIMIT + 1}`)).toBe(true);
    const shell = stores.get("app-shell-v2") as FakeCache;
    expect(shell.entries.has(`${origin}/_next/static/chunks/p0.js`)).toBe(true);
    expect(shell.entries.has(`${origin}/_next/static/chunks/p1.js`)).toBe(false);
    expect(shell.entries.has(`${origin}/_next/static/chunks/p2.js`)).toBe(false);
    // A page that fails to load is not remembered and keeps nothing stale.
    await dispatch("message", { data: { type: REMEMBER_PAGE, path: "/missing" } });
    expect(saved.entries.has(`${origin}/missing`)).toBe(false);
  });

  it("forget-pages deletes remembered pages and discards a remember still in flight", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { dispatch, stores, sw, listeners } = await installed({
      "/slow": async () => {
        await gate;
        return page("slow");
      },
      "/fast": () => page("fast"),
    });
    await dispatch("message", { data: { type: REMEMBER_PAGE, path: "/fast" } });
    const saved = stores.get("suite-pages-v2") as FakeCache;
    expect(saved.entries.has(`${origin}/fast`)).toBe(true);
    const waits: Promise<unknown>[] = [];
    (listeners.get("message") as (event: unknown) => void)({
      data: { type: REMEMBER_PAGE, path: "/slow" },
      waitUntil: (promise: Promise<unknown>) => waits.push(promise),
    });
    await dispatch("message", { data: { type: "forget-pages" } });
    expect(stores.has("suite-pages-v2")).toBe(false);
    expect(sw.caches.keys).toBeTypeOf("function");
    release();
    await Promise.all(waits);
    // The write that started before the clear never lands.
    const after = stores.get("suite-pages-v2") as FakeCache | undefined;
    expect(after?.entries.has(`${origin}/slow`) ?? false).toBe(false);
    expect(after).toBeUndefined();
    // Later remembers work again.
    await dispatch("message", { data: { type: REMEMBER_PAGE, path: "/fast" } });
    expect((stores.get("suite-pages-v2") as FakeCache).entries.has(`${origin}/fast`)).toBe(true);
  });

  it("finishes a pending cache open before forgetting, even on a first visit", async () => {
    const { dispatch, stores, sw } = await installed({ "/notes": () => page("notes") });
    const opening = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const open = sw.caches.open.bind(sw.caches);
    vi.spyOn(sw.caches, "open").mockImplementation(async (name) => {
      if (name === "suite-pages-v2") {
        opening.resolve();
        await release.promise;
      }
      return open(name);
    });
    const pending = dispatch("message", { data: { type: REMEMBER_PAGE, path: "/notes" } });
    await opening.promise;
    const clearing = dispatch("message", { data: { type: "forget-pages" } });
    await Promise.resolve();
    release.resolve();
    await Promise.all([pending, clearing]);
    expect(stores.has("suite-pages-v2")).toBe(false);
  });

  it("an offline navigation after clearing uses the shell without creating a pages cache", async () => {
    const { dispatch, stores } = await installed();
    await dispatch("message", { data: { type: "forget-pages" } });
    expect(await (await dispatch("fetch", { request: navigate("/missing") }))?.text()).toContain(
      "<h1>offline</h1>",
    );
    expect(stores.has("suite-pages-v2")).toBe(false);
  });

  it("keeps the pages cache deleted when a remembered page's asset finishes after forget-pages", async () => {
    const assetRequested = Promise.withResolvers<void>();
    const assetResponse = Promise.withResolvers<Response>();
    const { dispatch, stores } = await installed({
      "/notes": () => page("notes"),
      "/_next/static/chunks/notes.js": () => {
        assetRequested.resolve();
        return assetResponse.promise;
      },
    });

    const remember = dispatch("message", { data: { type: REMEMBER_PAGE, path: "/notes" } });
    await assetRequested.promise;
    expect(stores.get("suite-pages-v2")?.entries.has(`${origin}/notes`)).toBe(true);
    await dispatch("message", { data: { type: "forget-pages" } });
    assetResponse.resolve(basic("notes asset"));
    await remember;
    expect(stores.has("suite-pages-v2")).toBe(false);
  });

  it("forget-pages leaves the app shell alone", async () => {
    const { dispatch, stores } = await installed();
    await dispatch("message", { data: { type: REMEMBER_PAGE, path: "/search" } });
    const postMessage = vi.fn(() => expect(stores.has("suite-pages-v2")).toBe(false));
    await dispatch("message", { data: { type: "forget-pages" }, ports: [{ postMessage }] });
    expect(postMessage).toHaveBeenCalledWith("forgotten");
    expect(stores.has("app-shell-v2")).toBe(true);
  });
});

describe("a link from a phone's share sheet", () => {
  const send = async (fields: Record<string, string>, path = "/bookmarks", from = origin) => {
    const body = new FormData();
    for (const [name, value] of Object.entries(fields)) body.set(name, value);
    const request = new Request(`${from}${path}`, { method: "POST", body });
    Object.defineProperty(request, "mode", { value: "navigate" });
    const context = scope();
    installServiceWorker(context.sw as unknown as WorkerScope, "v2", SHELL_ROUTES);
    const response = await context.dispatch("fetch", { request });
    // Nothing that was shared goes to the network.
    expect(context.fetcher).not.toHaveBeenCalled();
    return response;
  };
  const given = (response: Response | undefined) => {
    expect(response?.status).toBe(303);
    const {
      origin: to,
      pathname,
      search,
      hash,
    } = new URL(response?.headers.get("location") as string);
    expect([to, pathname, search]).toEqual([origin, "/bookmarks", ""]);
    return Object.fromEntries(new URLSearchParams(hash.slice(1)));
  };

  it("opens Bookmarks with the link, its title and the words beside it after the #", async () => {
    const link = "https://bread.example/loaf?a=1&b=2";
    expect(given(await send({ title: "A loaf", text: "Try this", url: link }))).toEqual({
      add: link,
      title: "A loaf",
      note: "Try this",
    });
    expect(given(await send({ title: "", text: link, url: link }))).toEqual({ add: link });
  });

  it("takes a link that arrives as text, as most phone apps send it", async () => {
    expect(given(await send({ title: "", text: "Look https://a.example/x" }))).toEqual({
      add: "Look https://a.example/x",
    });
    expect(given(await send({ title: "Only a title" }))).toEqual({});
  });

  it("still opens Bookmarks when what was sent can't be read", async () => {
    const request = new Request(`${origin}/bookmarks`, { method: "POST", body: "not a form" });
    Object.defineProperty(request, "mode", { value: "navigate" });
    const context = scope();
    installServiceWorker(context.sw as unknown as WorkerScope, "v2", SHELL_ROUTES);
    expect(given(await context.dispatch("fetch", { request }))).toEqual({});
  });

  it("leaves every other post alone", async () => {
    expect(await send({ url: "https://a.example/" }, "/notes")).toBeUndefined();
    expect(
      await send({ url: "https://a.example/" }, "/bookmarks", "https://pod.example"),
    ).toBeUndefined();
  });
});

type Installed = Awaited<ReturnType<typeof installed>>;
describe("a part of a video", () => {
  const four = () => new Uint8Array([1, 2, 3, 4]).buffer;
  const ask = (path = "/media-part/abc", headers: HeadersInit = { range: "bytes=8-" }) => {
    const request = new Request(`${origin}${path}`, { headers });
    Object.defineProperty(request, "destination", { value: "video" });
    return request;
  };
  async function watching(answer: (question: unknown) => unknown, context?: Installed) {
    context ??= await installed();
    const page = {
      postMessage: vi.fn((question: unknown, [port]: MessagePort[]) => {
        const given = answer(question);
        if (given !== undefined) port?.postMessage(given);
        port?.close();
      }),
    };
    const get = vi.fn(async (id: string) => (id === "page-1" ? page : undefined));
    Object.assign(context.sw.clients, { get });
    const put = context.stores.size;
    const fetched = context.fetcher.mock.calls.length;
    const play = (request = ask(), clientId: string | undefined = "page-1") =>
      context.dispatch("fetch", { request, clientId });
    return {
      ...context,
      page,
      get,
      play,
      untouched: () => context.stores.size === put && context.fetcher.mock.calls.length === fetched,
    };
  }

  it("is asked of the page that plays it, and kept nowhere", async () => {
    const { play, page, get, untouched } = await watching(() => ({
      body: four(),
      size: 100,
      type: "video/mp4",
    }));
    const response = await play();
    expect(response?.status).toBe(206);
    expect(Object.fromEntries(response?.headers ?? [])).toEqual({
      "accept-ranges": "bytes",
      "cache-control": "no-store",
      "content-length": "4",
      "content-range": "bytes 8-11/100",
      "content-type": "video/mp4",
      "x-content-type-options": "nosniff",
    });
    expect([...new Uint8Array((await response?.arrayBuffer()) as ArrayBuffer)]).toEqual([
      1, 2, 3, 4,
    ]);
    expect(get).toHaveBeenCalledWith("page-1");
    expect(page.postMessage.mock.calls[0]?.[0]).toEqual({
      type: MEDIA_PART,
      id: "abc",
      destination: "video",
      start: 8,
    });
    expect(untouched()).toBe(true);
  });
  it("works in the worker as it is served, on its own", async () => {
    const context = scope({ ...shellRoutes, ...assets });
    new Function("self", serviceWorkerSource("v2"))(context.sw);
    const given = { body: four(), size: 100, type: "video/mp4" };
    const { play } = await watching(() => given, context);
    expect((await play())?.headers.get("content-range")).toBe("bytes 8-11/100");
    const probe = await play(ask("/media-part/abc", { range: "bytes=0-1" }));
    expect(probe?.status).toBe(206);
    expect(probe?.headers.get("content-range")).toBe("bytes 0-1/100");
    expect(probe?.headers.get("content-length")).toBe("2");
    expect([...new Uint8Array(await (probe as Response).arrayBuffer())]).toEqual([1, 2]);
  });
  it.each([
    [0, 1, [1, 2]],
    [8, 8, [1]],
    [8, 10, [1, 2, 3]],
    [96, 99, [1, 2, 3, 4]],
    [96, 120, [1, 2, 3, 4]],
  ] as const)("passes the inclusive end of %i-%i and clips even an older page's answer", async (start, end, wanted) => {
    const { play, page, untouched } = await watching(() => ({
      body: four(),
      size: 100,
      type: "video/mp4",
    }));
    const result = await play(ask("/media-part/abc", { range: `bytes=${start}-${end}` }));
    expect(page.postMessage.mock.calls[0]?.[0]).toEqual({
      type: MEDIA_PART,
      id: "abc",
      destination: "video",
      start,
      end,
    });
    expect(result?.status).toBe(206);
    expect(Object.fromEntries(result?.headers ?? [])).toEqual({
      "accept-ranges": "bytes",
      "cache-control": "no-store",
      "content-length": String(wanted.length),
      "content-range": `bytes ${start}-${start + wanted.length - 1}/100`,
      "content-type": "video/mp4",
      "x-content-type-options": "nosniff",
    });
    expect([...new Uint8Array(await (result as Response).arrayBuffer())]).toEqual(wanted);
    expect(untouched()).toBe(true);
  });
  it("never passes on a signed request or one with an invalid range", async () => {
    const { play, page, untouched } = await watching(() => null);
    for (const range of [
      "bytes=0-1,8-9",
      "bytes=7-1",
      "bytes=3-4x",
      "bytes=1--",
      "bytes=0-9007199254740992",
    ])
      expect((await play(ask("/media-part/abc", { range })))?.status).toBe(404);
    for (const name of ["authorization", "dpop"])
      expect(
        await play(ask("/media-part/abc", { range: "bytes=0-1", [name]: "secret" })),
      ).toBeUndefined();
    expect(page.postMessage).not.toHaveBeenCalled();
    expect(untouched()).toBe(true);
  });
  it("rejects a missing or impossible file length", async () => {
    for (const size of [undefined, "12", 11, 12.5, Number.MAX_SAFE_INTEGER + 1]) {
      const { play } = await watching(() => ({ size, body: four(), type: "video/mp4" }));
      expect((await play())?.status).toBe(504);
    }
  });
  it("serves recording ranges only to a player, without a network or cache copy", async () => {
    const context = scope({ ...shellRoutes, ...assets });
    new Function("self", serviceWorkerSource("v2"))(context.sw);
    const given = { body: four(), size: 100, type: "audio/wav" };
    const { play, untouched } = await watching(() => given, context);
    const request = new Request(`${origin}/media-part/abc`, { headers: { range: "bytes=8-" } });
    expect(await play(request)).toBeUndefined();
    Object.defineProperty(request, "destination", { value: "audio" });
    const response = await play(request);
    expect(response?.status).toBe(206);
    expect(response?.headers.get("content-type")).toBe("audio/wav");
    expect(response?.headers.get("content-range")).toBe("bytes 8-11/100");
    expect(response?.headers.get("cache-control")).toBe("no-store");
    given.type = "audio/wav, text/html";
    expect((await play(request))?.status).toBe(504);
    expect(untouched()).toBe(true);
  });
  it("is refused without a page to ask or a place to start", async () => {
    const { play, page } = await watching(() => null);
    expect((await play(ask(), "gone"))?.status).toBe(404);
    expect((await play(ask(), ""))?.status).toBe(404);
    expect((await play(ask("/media-part/abc", {})))?.status).toBe(404);
    expect((await play(ask("/media-part/abc", { range: "bytes=-5" })))?.status).toBe(404);
    expect(page.postMessage).not.toHaveBeenCalled();
  });
  it("is only ever a video, for a player", async () => {
    let given: unknown;
    const { play } = await watching(() => given);
    for (given of [
      null,
      { body: "text", size: 4, type: "video/mp4" },
      { body: new ArrayBuffer(0), size: 4, type: "video/mp4" },
      { body: four(), size: 4 },
      { body: four(), size: 4, type: "text/html" },
      { body: four(), size: 4, type: "video/mp4, text/html" },
    ])
      expect((await play())?.status).toBe(504);
    // Opened as a page or read by a script, it is an address the suite doesn't have.
    given = { body: four(), size: 4, type: "video/mp4" };
    expect(await play(new Request(`${origin}/media-part/abc`))).toBeUndefined();
  });
  it("respects a bounded range and rejects malformed or multiple ranges", async () => {
    const context = scope();
    new Function("self", serviceWorkerSource("ranges"))(context.sw);
    const { play, page, untouched } = await watching(
      () => ({ body: four(), size: 100, type: "video/mp4", start: 8 }),
      context,
    );
    const reply = await play(ask(undefined, { range: "bytes=8-9" }));
    expect(reply?.headers.get("content-range")).toBe("bytes 8-9/100");
    expect(reply?.headers.get("content-length")).toBe("2");
    expect(await reply?.arrayBuffer()).toEqual(four().slice(0, 2));
    for (const range of [
      "bytes=8-7",
      "bytes=8-9,11-15",
      "bytes=8-junk",
      "bytes=8-9007199254740992",
    ])
      expect((await play(ask(undefined, { range })))?.status).toBe(404);
    expect(page.postMessage).toHaveBeenCalledOnce();
    expect(untouched()).toBe(true);
  });

  it("rejects a different kind, offset, impossible size or oversized reply", async () => {
    let change: object = {};
    const { play } = await watching(() => ({
      body: four(),
      size: 100,
      type: "video/mp4",
      ...change,
    }));
    for (change of [
      { type: "audio/wav" },
      { start: 0 },
      { size: "100" },
      { size: 11 },
      { size: 12.5 },
      { size: Number.POSITIVE_INFINITY },
      { size: 2 ** 22, body: new ArrayBuffer(2 ** 20 + 1) },
    ])
      expect((await play())?.status).toBe(504);
  });

  it("never turns an unverified reply into a 416 or reveals its length", async () => {
    let change: object = {};
    const { play } = await watching(() => ({
      status: 416,
      type: "video/mp4",
      size: 8,
      start: 8,
      ...change,
    }));
    for (change of [
      { status: 404 },
      { type: "audio/mp4" },
      { size: 0 },
      { start: 7 },
      { start: undefined },
      { size: 9 },
      { body: four() },
    ]) {
      const response = await play();
      expect(response?.status).toBe(504);
      expect(response?.headers.has("content-range")).toBe(false);
    }
  });

  it.each([
    null,
    { size: 101 },
    { type: "video/webm" },
    { start: 11 },
  ])("ends the response if the following part is missing or changes (%j)", async (change) => {
    const { play } = await watching((question) => {
      const { start } = question as { start: number };
      const part = { type: "video/mp4", body: four(), size: 100, start };
      return start === 8 ? part : change && { ...part, ...change };
    });
    const response = await play(ask(undefined, { range: "bytes=8-15" }));
    expect(response?.status).toBe(206);
    expect(response?.headers.get("content-length")).toBe("8");
    await expect(response?.arrayBuffer()).rejects.toThrow("Part unavailable");
  });

  it("withholds a part still on its way at sign-out or cancellation", async () => {
    const { dispatch, play, page } = await watching(() => ({
      body: four(),
      size: 100,
      type: "video/mp4",
    }));
    const pending = play();
    await Promise.resolve();
    await dispatch("message", { data: { type: "forget-pages" } });
    expect((await pending)?.status).not.toBe(206);
    const request = ask();
    Object.defineProperty(request, "signal", { value: AbortSignal.abort() });
    expect((await play(request))?.status).not.toBe(206);
    expect(page.postMessage.mock.calls.length).toBeLessThanOrEqual(1);
    expect((await play())?.status).toBe(206);
  });

  it("cancels pending port replies immediately once a signed-out page has been asked", async () => {
    const asked = Promise.withResolvers<void>();
    const { play, dispatch } = await watching(() => {
      asked.resolve();
      return { body: four(), size: 100, type: "video/mp4" };
    });
    const pending = play();
    await asked.promise;
    await dispatch("message", { data: { type: "forget-pages" } });
    const reply = await pending;
    expect(reply?.status).toBe(504);
    expect(reply?.body).toBeNull();
  });

  it("handles a closing page while locating it or requesting a single audio byte", async () => {
    const { get, page, play, untouched } = await watching(() => ({
      body: four(),
      size: 100,
      type: "audio/wav",
      start: 0,
    }));
    const request = new Request(`${origin}/media-part/abc`, { headers: { range: "bytes=0-0" } });
    Object.defineProperty(request, "destination", { value: "audio" });
    get.mockRejectedValueOnce(new Error("Gone"));
    expect((await play(request))?.status).toBe(404);
    page.postMessage.mockImplementationOnce(() => {
      throw new Error("Closed");
    });
    expect((await play(request))?.status).toBe(504);
    const response = await play(request);
    expect(response?.headers.get("content-range")).toBe("bytes 0-0/100");
    expect(await response?.arrayBuffer()).toEqual(four().slice(0, 1));
    expect(untouched()).toBe(true);
  });

  it("is given up when the page doesn't answer", async () => {
    const { play } = await watching(() => undefined);
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      const response = play();
      await vi.waitFor(() => expect(vi.getTimerCount()).toBe(1));
      vi.advanceTimersByTime(30_000);
      expect((await response)?.status).toBe(504);
    } finally {
      vi.useRealTimers();
    }
  });

  it("releases abandoned player requests and keeps a bounded number of unanswered ports per page", async () => {
    const { play, page, untouched } = await watching(() => undefined);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const requests = Array.from({ length: 30 }, () => {
        const cancel = new AbortController();
        const request = ask();
        Object.defineProperty(request, "signal", { value: cancel.signal });
        return { cancel, response: play(request) };
      });
      await vi.waitFor(() => expect(page.postMessage).toHaveBeenCalledTimes(30));
      const waiting = vi.getTimerCount();
      for (const { cancel } of requests) cancel.abort();
      await vi.advanceTimersByTimeAsync(1);
      const left = vi.getTimerCount();
      await vi.advanceTimersByTimeAsync(30_000);
      const responses = await Promise.all(requests.map(({ response }) => response));
      expect(responses.every((response) => response?.status === 504)).toBe(true);
      expect(waiting).toBeLessThanOrEqual(8);
      expect(left).toBe(0);
      expect(untouched()).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("handles a page disappearing before or during the handoff without leaking a port", async () => {
    const { play, page, get, untouched } = await watching(() => null);
    get.mockRejectedValueOnce(new Error("Window closed"));
    expect((await play())?.status).toBe(404);
    const request = ask();
    Object.defineProperty(request, "signal", { value: AbortSignal.abort() });
    expect((await play(request))?.status).toBe(404);
    expect(page.postMessage).not.toHaveBeenCalled();
    page.postMessage.mockImplementationOnce(() => {
      throw new Error("Window closed");
    });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      expect((await play())?.status).toBe(504);
      expect(vi.getTimerCount()).toBe(0);
      expect(untouched()).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects oversized parts and a reply for the wrong player", async () => {
    let given = { body: new ArrayBuffer(2 ** 20 + 1), size: 2 ** 21, type: "video/mp4" };
    const { play } = await watching(() => given);
    expect((await play())?.status).toBe(504);
    given = { body: four(), size: 100, type: "audio/mp4" };
    expect((await play())?.status).toBe(504);
  });

  it.each([
    "abort",
    "sign out",
    "timeout",
  ])("settles a stalled player lookup on %s, ignoring a late client", async (cause) => {
    const { play, get, page, dispatch } = await watching(() => undefined);
    const lookup = Promise.withResolvers<typeof page>();
    get.mockReturnValueOnce(lookup.promise);
    const controller = new AbortController();
    const request = ask();
    Object.defineProperty(request, "signal", { value: controller.signal });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const pending = play(request);
      expect(get).toHaveBeenCalledOnce();
      if (cause === "abort") controller.abort();
      if (cause === "sign out") await dispatch("message", { data: { type: "forget-pages" } });
      await vi.advanceTimersByTimeAsync(cause === "timeout" ? 30_000 : 0);
      const first = await Promise.race([pending, Promise.resolve(undefined)]);
      expect(first?.status).toBe(404);
      expect(vi.getTimerCount()).toBe(0);
      lookup.resolve(page);
      await vi.advanceTimersByTimeAsync(0);
      expect(page.postMessage).not.toHaveBeenCalled();
    } finally {
      lookup.resolve(page);
      controller.abort();
      vi.useRealTimers();
    }
  });
});

// Exercise both ends of the private port. Only the browser's FetchEvent, client
// lookup and pod are simulated. The served script must work without module globals.
describe("Safari playing a long video", () => {
  const size = 5 * PART_BYTES + 1;
  const original = Buffer.alloc(size);
  for (let i = 0; i < size; i++) original[i] = (i * 7 + (i >> 16)) % 251;
  const clip = "https://private.example/films/secret.mp4";
  const type = "video/mp4";
  async function playing(served: boolean) {
    const context = scope();
    const worker = new EventTarget();
    const close = new AbortController();
    onTestFinished(() => {
      close.abort();
      vi.unstubAllGlobals();
    });
    vi.stubGlobal("navigator", { vendor: "Apple Computer, Inc.", serviceWorker: worker });
    if (served) new Function("self", serviceWorkerSource("webkit"))(context.sw);
    else installServiceWorker(context.sw as unknown as WorkerScope, "webkit", []);
    const ranges: string[] = [];
    const read = vi.fn<typeof fetch>(async (_url, init) => {
      const range = new Headers(init?.headers).get("range") ?? "";
      ranges.push(range);
      const [, from, to] = /^bytes=(\d+)-(\d*)$/.exec(range) ?? [];
      const start = Number(from);
      const end = to ? Number(to) : size - 1;
      // Community Solid Server refuses both a one-byte range and one longer than the file.
      if (!(start < end && end < size))
        return new Response(null, { status: 416, headers: { "content-range": `bytes */${size}` } });
      return new Response(original.subarray(start, end + 1), {
        status: 206,
        headers: {
          "content-type": type,
          "content-range": `bytes ${start}-${end}/${size}`,
          etag: '"private-validator"',
        },
      });
    });
    const stream = await openVideo(read, clip, close.signal);
    if (!stream || !("broken" in stream)) throw new Error("Expected a stream");
    const id = stream.url.slice("/media-part/".length);
    const messages: unknown[] = [];
    const page = {
      postMessage(data: unknown, ports: MessagePort[]) {
        messages.push(data);
        worker.dispatchEvent(Object.assign(new Event("message"), { data, ports }));
      },
    };
    Object.assign(context.sw.clients, {
      get: async (id: string) => (id === "viewer" ? page : null),
    });
    const play = async (range: string, signal?: AbortSignal) => {
      const request = new Request(origin + stream.url, {
        headers: { range },
        signal: signal ?? null,
      });
      Object.defineProperty(request, "destination", { value: "video" });
      const response = await context.dispatch("fetch", { request, clientId: "viewer" });
      if (!response) throw new Error("Expected a worker response");
      return response;
    };
    return { ...context, play, stream, ranges, messages, read, id };
  }
  const startReading = async (reply: Response) => {
    if (!reply.body) throw new Error("Missing video stream");
    const reader = reply.body.getReader();
    const { value } = await reader.read();
    if (!value) throw new Error("Missing first part");
    expect(Buffer.from(value).equals(original.subarray(0, PART_BYTES))).toBe(true);
    return reader;
  };
  const check = async (reply: Response, start: number, end: number) => {
    expect(reply.status).toBe(206);
    expect(Object.fromEntries(reply.headers)).toEqual({
      "accept-ranges": "bytes",
      "cache-control": "no-store",
      "content-length": String(end - start + 1),
      "content-range": `bytes ${start}-${end}/${size}`,
      "content-type": type,
      "x-content-type-options": "nosniff",
    });
    expect(Buffer.from(await reply.arrayBuffer()).equals(original.subarray(start, end + 1))).toBe(
      true,
    );
  };
  it.each([
    true,
    false,
  ])("answers the probe, 0-end, seeks and parallel reads (served=%s)", async (served) => {
    const { play, messages, id, ranges, stream, stores, fetcher } = await playing(served);
    await check(await play("bytes=0-1"), 0, 1);
    expect(stream.broken()).toBe(true);
    const begin = await play(`bytes=0-${size - 1}`);
    expect(begin.headers.get("content-range")).toBe(`bytes 0-${size - 1}/${size}`);
    const reader = await startReading(begin);
    // No speculative pod download while the player decides where to seek.
    expect(ranges).toEqual([`bytes=0-${PART_BYTES - 1}`]);
    await reader.cancel();
    expect(stream.broken()).toBe(false);
    const end = size - 1;
    await check(await play(`bytes=${end}-${end}`), end, end);
    expect(ranges.at(-1)).toBe(`bytes=${end - 1}-`);
    await check(await play(`bytes=${end - 1}-${size + 20}`), end - 1, end);
    expect(ranges).toHaveLength(2);
    const seeks = [
      [PART_BYTES - 5, PART_BYTES + 21],
      [3 * PART_BYTES, 3 * PART_BYTES + 1],
      [0, 1],
    ] as const;
    await Promise.all(
      seeks.map(async ([start, end]) => check(await play(`bytes=${start}-${end}`), start, end)),
    );
    await check(await play(`bytes=0-${end}`), 0, end);
    await check(await play(`bytes=${size - 11}-`), size - 11, end);
    expect(messages[0]).toEqual({ type: MEDIA_PART, id, destination: "video", start: 0, end: 1 });
    expect(JSON.stringify(messages)).not.toMatch(/secret|private|authorization|dpop/i);
    expect(stores.size).toBe(0);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("gives the player the length for an unsatisfiable range without another pod read", async () => {
    const { play, ranges, stream } = await playing(false);
    await check(await play("bytes=0-15"), 0, 15);
    for (const range of [`bytes=${size}-`, `bytes=${size + 11}-${size + 13}`]) {
      const result = await play(range);
      expect(result.status).toBe(416);
      expect(result.headers.get("content-range")).toBe(`bytes */${size}`);
      expect(result.headers.get("content-length")).toBe("0");
      expect(result.headers.get("accept-ranges")).toBe("bytes");
      expect(result.headers.get("cache-control")).toBe("no-store");
      expect(result.body).toBeNull();
    }
    expect(ranges).toHaveLength(1);
    expect(stream.broken()).toBe(false);
  });
  it.each([
    401, 403, 416,
  ])("handles a pod %s after the worker has already sent 206", async (status) => {
    const { play, read, stream, fetcher } = await playing(true);
    const missing = vi.fn();
    const denied = vi.fn();
    stream.onUnavailable(missing);
    stream.onRefusal(denied);
    const response = await play(`bytes=0-${size - 1}`);
    expect(response.status).toBe(206);
    const reader = await startReading(response);
    read.mockResolvedValueOnce(new Response(null, { status }));
    await expect(reader.read()).rejects.toThrow("Part unavailable");
    if (status === 416) {
      expect(missing).toHaveBeenCalledExactlyOnceWith("missing");
      expect(denied).not.toHaveBeenCalled();
    } else {
      expect(denied).toHaveBeenCalledExactlyOnceWith(status === 401 ? "reauth" : "forbidden");
      expect(missing).not.toHaveBeenCalled();
      for (const range of ["bytes=0-1", `bytes=${size}-`]) {
        const blocked = await play(range);
        expect(blocked.status).toBe(504);
        expect(blocked.headers.has("content-range")).toBe(false);
        expect(blocked.body).toBeNull();
      }
    }
    expect(read).toHaveBeenCalledTimes(2);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("never joins a changed original to a response already in progress", async () => {
    const { play, read, stream } = await playing(true);
    const missing = vi.fn();
    stream.onUnavailable(missing);
    const reader = await startReading(await play(`bytes=0-${size - 1}`));
    const initial = read.getMockImplementation() as typeof fetch;
    read.mockImplementationOnce(async (...args) => {
      const replaced = await initial(...args);
      replaced.headers.set("etag", '"different"');
      return replaced;
    });
    await expect(reader.read()).rejects.toThrow("Part unavailable");
    expect(missing).toHaveBeenCalledExactlyOnceWith("changed");
    expect(stream.broken()).toBe(true);
    // A changed part must not have displaced even one cached byte of the old recording.
    await check(await play(`bytes=${PART_BYTES}-${PART_BYTES + 20}`), PART_BYTES, PART_BYTES + 20);
    expect(read).toHaveBeenCalledTimes(3);
  });
  it.each([
    "cancel",
    "abort",
    "sign out",
  ])("stops a pod read in the middle of a long range on %s", async (how) => {
    const { play, read, dispatch, stream } = await playing(true);
    const controller = new AbortController();
    const reply = await play(`bytes=0-${size - 1}`, controller.signal);
    const reader = await startReading(reply);
    const started = Promise.withResolvers<AbortSignal>();
    read.mockImplementationOnce(async (_, init) => {
      started.resolve(init?.signal as AbortSignal);
      return new Promise(() => {});
    });
    const next = reader.read();
    const pending = await started.promise;
    expect(pending.aborted).toBe(false);
    if (how === "cancel") {
      await reader.cancel();
      expect((await next).done).toBe(true);
    } else {
      const failed = expect(next).rejects.toThrow("Part unavailable");
      if (how === "abort") controller.abort();
      else await dispatch("message", { data: { type: "forget-pages" } });
      await failed;
    }
    await vi.waitFor(() => expect(pending.aborted).toBe(true));
    expect(read).toHaveBeenCalledTimes(2);
    expect(stream.broken()).toBe(false);
    if (how !== "sign out") await check(await play("bytes=5-17"), 5, 17);
  });
  it.each([
    "abort",
    "sign out",
  ])("will not request the next part after %s between reads", async (how) => {
    const { play, read, dispatch } = await playing(false);
    const controller = new AbortController();
    const reply = await play(`bytes=0-${size - 1}`, controller.signal);
    const reader = await startReading(reply);
    if (how === "abort") controller.abort();
    else await dispatch("message", { data: { type: "forget-pages" } });
    await expect(reader.read()).rejects.toThrow("Playback stopped");
    expect(read).toHaveBeenCalledOnce();
  });
  it("does not deliver a queued first part after sign-out", async () => {
    const { play, dispatch, read } = await playing(true);
    const reply = await play(`bytes=0-${size - 1}`);
    await dispatch("message", { data: { type: "forget-pages" } });
    await expect(reply.body?.getReader().read()).rejects.toThrow("Playback stopped");
    expect(read).toHaveBeenCalledOnce();
  });
});
