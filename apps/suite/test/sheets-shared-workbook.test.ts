// AUTHORED-BY Codex GPT-6.2-Astra
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import { describe, expect, it, vi } from "vitest";
import { WorkbookLinkError } from "../src/apps/sheets/lib/contract";
import { createWorkbookService } from "../src/apps/sheets/lib/workbook";
import {
  linkTypes,
  opensInSheets,
  ownerStorageVerdict,
} from "../src/apps/sheets/lib/workbook/layout";
import { harness, snapshot } from "./sheets-workbook-helpers";

const RECIPIENT = "https://pod.example/bob/";
const OWNER = "https://pod.example/alice/";
/** The owner pod's one anonymous storage-discovery HEAD (sst-57a3). */
const discovery = (url: string, init?: RequestInit) =>
  url.endsWith("/") &&
  init?.method === "HEAD" &&
  init.credentials === "omit" &&
  init.redirect === "manual";
async function setup() {
  const owner = await harness();
  const book = await owner.service.create({ title: "Alice's spreadsheet", snapshot: snapshot() });
  const reader = createWorkbookService({
    ...owner.options,
    publicFetch: owner.fetch,
    podRoot: RECIPIENT,
    webId: `${RECIPIENT}profile/card#me`,
  });
  owner.calls.length = 0;
  return { ...owner, book, reader };
}

describe("shared workbook credential boundary", () => {
  it.each([
    401, 403,
  ])("explains private foreign access (%s) and opens public workbooks anonymously", async (status) => {
    const { book, pod, options } = await setup();
    let publicRead = false;
    const publicFetch = vi.fn<typeof fetch>(async (input, init) => {
      expect(init?.credentials).toBe("omit");
      expect(init?.redirect).toBe("manual");
      expect(new Headers(init?.headers).has("authorization")).toBe(false);
      return publicRead ? pod.fetch(input, init) : new Response(null, { status });
    });
    const sessionFetch = vi.fn<typeof fetch>(async () => {
      throw new Error("Foreign reads must use the public transport");
    });
    const reader = createWorkbookService({
      ...options,
      podRoot: RECIPIENT,
      fetch: sessionFetch,
      publicFetch,
    });
    await expect(reader.openShared(book.container)).rejects.toMatchObject({
      name: "PrivateWorkbookError",
      reason: "private",
      message: "This spreadsheet is private. You need access from its owner's pod to open it.",
    });
    publicRead = true;
    expect((await reader.openShared(book.container)).snapshot).toEqual(book.snapshot);
    expect(sessionFetch).not.toHaveBeenCalled();
    // Two reads per open, plus one storage-discovery HEAD that the service remembers.
    expect(publicFetch).toHaveBeenCalledTimes(5);
    expect(publicFetch.mock.calls.filter(([url, init]) => discovery(String(url), init))).toEqual([
      [OWNER, expect.anything()],
    ]);
  });
  it("reads a granted private workbook through the session, only when asked", async () => {
    const { book, pod, options } = await setup();
    const publicFetch = vi.fn<typeof fetch>(async () => new Response(null, { status: 401 }));
    let allowed = true;
    const sessionFetch = vi.fn<typeof fetch>(async (input, init) =>
      allowed ? pod.fetch(input, init) : new Response(null, { status: 403 }),
    );
    const grantResource = vi.fn(async (_url: string) => ({ revoke: vi.fn() }));
    const reader = createWorkbookService({
      ...options,
      podRoot: RECIPIENT,
      fetch: sessionFetch,
      publicFetch,
      grantResource,
    });
    await expect(reader.openShared(book.container)).rejects.toMatchObject({ reason: "private" });
    expect(sessionFetch).not.toHaveBeenCalled();
    await reader.grantShared?.(book.container);
    // One address: the workbook's own folder, with its edit log and comments.
    expect(grantResource.mock.calls).toEqual([[book.container]]);
    const opened = await reader.openShared(book.container);
    expect(opened.account).toBe(true);
    expect(opened.snapshot).toEqual(book.snapshot);
    expect(sessionFetch.mock.calls.every(([, init]) => init?.redirect === "manual")).toBe(true);
    allowed = false;
    await expect(reader.openShared(book.container)).rejects.toMatchObject({
      name: "PrivateWorkbookError",
      reason: "denied",
      message:
        "Your account doesn't have access to this spreadsheet. Ask its owner to share it with you.",
    });
    // The failed read ended the permission: the next one is anonymous again.
    sessionFetch.mockClear();
    await expect(reader.openShared(book.container)).rejects.toMatchObject({ reason: "private" });
    expect(sessionFetch).not.toHaveBeenCalled();
    await expect(reader.grantShared?.("https://localhost/sheets/a/")).rejects.toBeInstanceOf(
      WorkbookLinkError,
    );
    expect(grantResource).toHaveBeenCalledOnce();
  });
  it.each([
    "/alice/",
    "/alice/private/",
    "/alice/sheets/",
    "/sheets/book/",
    "/alice/sheets/book/subfolder/",
    "/alice//sheets/book/",
    "/alice/sheets/book/?",
    "/alice/sheets/book/#",
  ])("rejects %s before a read or consent can cover it", async (path) => {
    const { options } = await harness();
    const fetch = vi.fn(async () => new Response(null, { status: 403 }));
    const grantResource = vi.fn();
    const reader = createWorkbookService({
      ...options,
      podRoot: RECIPIENT,
      fetch,
      publicFetch: fetch,
      grantResource,
    });
    const url = new URL(path, RECIPIENT).href;
    await expect(reader.openShared(url)).rejects.toThrow("direct link");
    await expect(reader.grantShared?.(url)).rejects.toThrow("direct link");
    // At most the owner pod's discovery HEAD (`/` for /sheets/book/); never a workbook read.
    expect(fetch.mock.calls.length).toBeLessThanOrEqual(1);
    expect(
      (fetch.mock.calls as unknown as [string, RequestInit][]).every(([url, init]) =>
        discovery(url, init),
      ),
    ).toBe(true);
    expect(grantResource).not.toHaveBeenCalled();
  });

  it("keeps the current permission when an earlier one is released", async () => {
    const { options, pod, book } = await setup();
    const reader = createWorkbookService({
      ...options,
      podRoot: RECIPIENT,
      fetch: pod.fetch,
      publicFetch: async () => new Response(null, { status: 401 }),
      grantResource: async () => ({ revoke: vi.fn() }),
    });
    const previous = await reader.grantShared?.(book.container);
    const current = await reader.grantShared?.(book.container);
    await previous?.revoke();
    expect((await reader.openShared(book.container)).account).toBe(true);
    await current?.revoke();
    await expect(reader.openShared(book.container)).rejects.toMatchObject({ reason: "private" });
  });

  it("forgets a permission that was refused", async () => {
    const { options, pod } = await harness();
    const fetch = vi.fn<typeof globalThis.fetch>(pod.fetch);
    const reader = createWorkbookService({
      ...options,
      podRoot: RECIPIENT,
      fetch,
      publicFetch: async () => new Response(null, { status: 401 }),
      grantResource: async () => {
        throw new Error("Grant refused");
      },
    });
    const container = "https://pod.example/alice/sheets/budget/";
    await expect(reader.grantShared?.(container)).rejects.toThrow("Grant refused");
    await expect(reader.openShared(container)).rejects.toMatchObject({ reason: "private" });
    expect(fetch).not.toHaveBeenCalled();
  });
  it("starts the grant synchronously, within the click's user activation", async () => {
    const { options } = await harness();
    const grantResource = vi.fn(async (_url: string) => ({ revoke: vi.fn() }));
    const reader = createWorkbookService({ ...options, podRoot: RECIPIENT, grantResource });
    const container = "https://pod.example/alice/sheets/budget/";
    const granting = reader.grantShared?.(container);
    // No await yet: pod-auth reads navigator.userActivation before its first await.
    expect(grantResource.mock.calls).toEqual([[container]]);
    await granting;
  });
  it("offers no grant without an account that supports it", async () => {
    const { reader } = await setup();
    expect(reader.grantShared).toBeUndefined();
  });
  it("reads another pod on the storage origin as view-only even with Write hints, without discovery or writes", async () => {
    const { reader, book, pod, calls, setHook } = await setup();
    setHook(async (call) => {
      const response = await pod.fetch(call.url, call.init);
      const headers = new Headers(response.headers);
      headers.set("wac-allow", 'user="read write control",public=""');
      return new Response(response.body, { status: response.status, headers });
    });
    const opened = await reader.openShared(book.container);
    expect(reader.root).toBe(`${RECIPIENT}sheets/`);
    expect(opened).toEqual({ ...book, readOnly: true, version: { ...book.version, derived: {} } });
    expect(calls.map(({ url }) => url).sort()).toEqual([
      OWNER,
      `${book.container}index.ttl`,
      `${book.container}workbook.json`,
    ]);
    expect(
      calls.every(
        (call) =>
          (call.method === "GET" || discovery(call.url, call.init)) &&
          call.init.redirect === "manual",
      ),
    ).toBe(true);
    calls.length = 0;
    await expect(
      reader.save(book.container, opened.snapshot, opened.version, { force: true }),
    ).rejects.toThrow();
    await expect(reader.rename(book.container, "Changed", opened.version)).rejects.toThrow();
    await expect(reader.remove(book.container)).rejects.toThrow();
    await expect(reader.open(book.container)).rejects.toThrow();
    expect(calls).toEqual([]);
  });

  it.each([
    // [reader pod, link, accepted]
    ["https://pod.example/bob/", "https://pod.example/alice/sheets/book/", true],
    ["https://pod.example/bob/", "https://pod.example/alice/sheets/sheets/", true],
    ["https://pod.example/bob/", "https://pod.example/alice/sheets/x.acl/", true],
    ["https://pod.example/bob/", "https://pod.example/bob-2/sheets/q3-budget/", true],
    ["https://pod.example/pods/bob/", "https://pod.example/pods/alice/sheets/book/", true],
    ["https://pod.example/bob/", "https://pod.example/bob/private/sheets/a/", false],
    ["https://pod.example/bob/", "https://pod.example/team/alice/sheets/book/", false],
    ["https://pod.example/bob/", "https://pod.example/bob/sheets/a/sheets/b/", false],
    ["https://pod.example/bob/", "https://pod.example/alice/sheets/a/sheets/b/", false],
    ["https://pod.example/bob/", "https://pod.example/sheets/sheets/a/", false],
    ["https://pod.example/bob/", "https://pod.example/sheets/book/", false],
    ["https://pod.example/pods/bob/", "https://pod.example/alice/sheets/book/", false],
    ["https://pod.example/pods/bob/", "https://pod.example/pods/sheets/sheets/a/", false],
    ["https://pod.example/", "https://pod.example/alice/sheets/book/", false],
    ["https://pod.example/bob/", "https://pod.example/alice/sheets/", false],
    ["https://pod.example/bob/", "https://pod.example/alice/sheets/.x/", false],
    ["https://pod.example/bob/", "https://pod.example/.alice/sheets/x/", false],
    ["https://pod.example/bob/", "https://pod.example/alice/sheets/x;/", false],
  ])("for a reader at %s, a link to %s is accepted: %s", async (podRoot, link, accepted) => {
    const { options } = await harness();
    const fetch = vi.fn(async () => new Response(null, { status: 403 }));
    const grantResource = vi.fn(async (_url: string) => ({ revoke: vi.fn() }));
    const reader = createWorkbookService({
      ...options,
      podRoot,
      fetch,
      publicFetch: fetch,
      grantResource,
    });
    if (accepted) {
      await reader.grantShared?.(link);
      expect(grantResource.mock.calls).toEqual([[link]]);
    } else {
      await expect(reader.openShared(link)).rejects.toBeInstanceOf(WorkbookLinkError);
      await expect(reader.grantShared?.(link)).rejects.toBeInstanceOf(WorkbookLinkError);
      // The owner pod (and its ancestors below the origin root) answer 403 here, so the depth
      // rule decides; nothing but discovery is fetched.
      expect(fetch.mock.calls.length).toBeLessThanOrEqual(2);
      expect(
        (fetch.mock.calls as unknown as [string, RequestInit][]).every(([url, init]) =>
          discovery(url, init),
        ),
      ).toBe(true);
      expect(grantResource).not.toHaveBeenCalled();
    }
  });

  it.each([
    "http://pod.example/alice/sheets/book/",
    "http://other.example/alice/sheets/book/",
    "https://localhost/alice/sheets/book/",
    "https://router.local/sheets/book/",
    "https://192.168.0.1/sheets/book/",
    "https://alice:secret@other.example/sheets/book/",
    "https://alice:secret@pod.example/alice/sheets/book/",
    "https://pod.example/alice/sheets/book/?query",
    "https://pod.example/alice/sheets/book/#fragment",
    "https://pod.example/alice/sheets/book",
    "https://pod.example/alice/sheets/a%2fb/",
    "https://pod.example/alice/sheets/a%5cb/",
    "https://pod.example/alice/sheets/../book/",
    "https://pod.example/alice/sheets/.acl/",
    "https://pod.example/alice/.acl/sheets/book/",
    "https://pod.example/.well-known/sheets/book/",
    "https://pod.example/alice/sheets/book;x/",
    "//pod.example/alice/sheets/book/",
    "file:///alice/sheets/book/",
    "not a URL",
  ])("rejects an unsafe shared link before fetching: %s", async (url) => {
    const { reader, calls } = await setup();
    await expect(reader.openShared(url)).rejects.toBeInstanceOf(WorkbookLinkError);
    await expect(reader.openShared(url)).rejects.toThrow("isn't a direct link");
    expect(calls).toEqual([]);
  });

  it.each([
    "index.ttl",
    "workbook.json",
  ])("refuses redirects on %s without fetching their target", async (resource) => {
    const { reader, book, calls, setHook } = await setup();
    setHook((call) =>
      call.url === `${book.container}${resource}`
        ? new Response(null, { status: 302, headers: { location: `${RECIPIENT}redirected` } })
        : undefined,
    );
    await expect(reader.openShared(book.container)).rejects.toBeInstanceOf(WorkbookLinkError);
    await expect(reader.openShared(book.container)).rejects.toThrow("direct link");
    expect(
      calls.every((call) => call.url.startsWith(book.container) || discovery(call.url, call.init)),
    ).toBe(true);
    expect(calls.every((call) => call.init.redirect === "manual")).toBe(true);
  });

  it.each([
    401, 403, 404, 410, 500,
  ])("reports a shared read failure (%s) without writes", async (status) => {
    const { reader, book, calls, setHook } = await setup();
    setHook(() => new Response(null, { status }));
    const opening = reader.openShared(book.container);
    if (status === 500)
      await expect(opening).rejects.toMatchObject({ name: "SheetStorageError", status });
    else if (status === 401 || status === 403)
      await expect(opening).rejects.toBeInstanceOf(WorkbookLinkError);
    else
      await expect(opening).rejects.toMatchObject({
        name: "WorkbookNotFoundError",
        reason: "missing",
      });
    expect(
      calls.every(
        (call) =>
          (call.method === "GET" && call.url.startsWith(book.container)) ||
          (call.url === OWNER && discovery(call.url, call.init)),
      ),
    ).toBe(true);
  });
});

// AUTHORED-BY Claude Opus 5.5
describe("shared workbook owner discovery (sst-57a3)", () => {
  const Storage = "http://www.w3.org/ns/pim/space#Storage";
  const Container = "http://www.w3.org/ns/ldp#BasicContainer";
  function reader(podRoot: string, owner: string, types: string[] | number | Error) {
    const publicFetch = vi.fn<typeof fetch>(async (input, init) => {
      if (String(input) === owner && init?.method === "HEAD") {
        if (types instanceof Error) throw types;
        if (typeof types === "number") return new Response(null, { status: types });
        const link = types.map((type) => `<${type}>; rel="type"`).join(", ");
        return new Response(null, { status: 200, headers: { link } });
      }
      return new Response(null, { status: 403 });
    });
    const grantResource = vi.fn(async (_url: string) => ({ revoke: vi.fn() }));
    return {
      publicFetch,
      grantResource,
      init: async () => {
        const { options } = await harness();
        return createWorkbookService({
          ...options,
          podRoot,
          fetch: publicFetch,
          publicFetch,
          grantResource,
        });
      },
    };
  }

  it("admits a workbook in a deeper pod that says it is a storage", async () => {
    const link = "https://pod.example/users/bob/sheets/a/";
    const r = reader("https://pod.example/alice/", "https://pod.example/users/bob/", [
      Container,
      Storage,
    ]);
    const service = await r.init();
    // Past the link check: the workbook itself is private here.
    await expect(service.openShared(link)).rejects.toMatchObject({ name: "PrivateWorkbookError" });
    await service.grantShared?.(link);
    expect(r.grantResource.mock.calls).toEqual([[link]]);
    expect(() => service.versions?.(link)).not.toThrow();
    await service.openShared(link).catch(() => undefined);
    expect(r.publicFetch.mock.calls.filter(([, init]) => init?.method === "HEAD")).toHaveLength(1);
  });

  // People's pods usually each have a web address of their own, so this is the ordinary case.
  // It used to be refused outright, which left sharing working only between pods on one site.
  it.each([
    ["https://bob.other.example/sheets/a/", true],
    ["https://other.example/bob/sheets/a/", true],
    ["https://other.example/bob/private/sheets/a/", false],
  ])("opens a private workbook on another site after consent, for that folder alone: %s", async (link, accepted) => {
    const { options } = await harness();
    const publicFetch = vi.fn<typeof fetch>(async () => new Response(null, { status: 401 }));
    const sessionFetch = vi.fn<typeof fetch>(async () => new Response(null, { status: 403 }));
    const grantResource = vi.fn(async (_url: string) => ({ revoke: vi.fn() }));
    const service = createWorkbookService({
      ...options,
      podRoot: "https://alice.pod.example/",
      fetch: sessionFetch,
      publicFetch,
      grantResource,
    });
    if (!accepted) {
      await expect(service.openShared(link)).rejects.toBeInstanceOf(WorkbookLinkError);
      await expect(service.grantShared?.(link)).rejects.toBeInstanceOf(WorkbookLinkError);
      expect(grantResource).not.toHaveBeenCalled();
      return;
    }
    await expect(service.openShared(link)).rejects.toMatchObject({ reason: "private" });
    expect(sessionFetch).not.toHaveBeenCalled();
    expect(publicFetch.mock.calls.every(([, init]) => init?.credentials === "omit")).toBe(true);
    await service.grantShared?.(link);
    expect(grantResource.mock.calls).toEqual([[link]]);
    await expect(service.openShared(link)).rejects.toMatchObject({ reason: "denied" });
    expect(sessionFetch.mock.calls.length).toBeGreaterThan(0);
    for (const [url, init] of sessionFetch.mock.calls) {
      expect(String(url).startsWith(link)).toBe(true);
      expect(init?.redirect).toBe("manual");
    }
  });

  it("refuses a same-depth folder that answers with other types", async () => {
    const link = "https://pod.example/bob/private/sheets/a/";
    const r = reader("https://pod.example/users/alice/", "https://pod.example/bob/private/", [
      Container,
    ]);
    const service = await r.init();
    await expect(service.openShared(link)).rejects.toBeInstanceOf(WorkbookLinkError);
    await expect(service.grantShared?.(link)).rejects.toBeInstanceOf(WorkbookLinkError);
    expect(() => service.versions?.(link)).toThrow(WorkbookLinkError);
    expect(r.grantResource).not.toHaveBeenCalled();
    expect(r.publicFetch.mock.calls.map(([url, init]) => [url, init?.method])).toEqual([
      ["https://pod.example/bob/private/", "HEAD"],
    ]);
  });

  it.each([
    [401, "https://pod.example/users/bob/sheets/a/", false],
    [403, "https://pod.example/bob/sheets/a/", true],
    [500, "https://pod.example/bob/sheets/a/", true],
    [[] as string[], "https://pod.example/users/bob/sheets/a/", false],
    [new TypeError("Failed to fetch"), "https://pod.example/users/bob/sheets/a/", false],
    [new TypeError("Failed to fetch"), "https://pod.example/bob/sheets/a/", true],
  ])("falls back to the depth rule when the owner pod gives no typed answer (%s)", async (answer, link, accepted) => {
    const owner = new URL("../../", link).href;
    const r = reader("https://pod.example/alice/", owner, answer);
    const service = await r.init();
    const opening = service.openShared(link);
    if (accepted) await expect(opening).rejects.toMatchObject({ name: "PrivateWorkbookError" });
    else await expect(opening).rejects.toBeInstanceOf(WorkbookLinkError);
  });

  it("refuses a same-depth folder inside a pod whose private root's parent is a storage", async () => {
    const link = "https://pod.example/bob/private/sheets/a/";
    const publicFetch = vi.fn<typeof fetch>(async (input, init) => {
      if (String(input) === "https://pod.example/bob/" && init?.method === "HEAD")
        return new Response(null, { status: 200, headers: { link: `<${Storage}>; rel="type"` } });
      return new Response(null, { status: 401 });
    });
    const { options } = await harness();
    const service = createWorkbookService({
      ...options,
      podRoot: "https://pod.example/users/alice/",
      fetch: publicFetch,
      publicFetch,
    });
    await expect(service.openShared(link)).rejects.toBeInstanceOf(WorkbookLinkError);
    expect(publicFetch.mock.calls.map(([url, init]) => [url, init?.method])).toEqual([
      ["https://pod.example/bob/private/", "HEAD"],
      ["https://pod.example/bob/", "HEAD"],
    ]);
  });

  it("asks every ancestor below the origin root, never the origin root itself", async () => {
    const asked: string[] = [];
    const fetch = vi.fn<typeof globalThis.fetch>(async (input) => {
      asked.push(String(input));
      return new Response(null, {
        status: 200,
        headers: { link: `<${Container}>; rel="type"` },
      });
    });
    // The owner gives no typed answer; its ancestors are untyped-storage containers.
    fetch.mockImplementationOnce(async (input) => {
      asked.push(String(input));
      return new Response(null, { status: 404 });
    });
    await expect(ownerStorageVerdict("https://pod.example/a/b/c/", fetch)).resolves.toBe(undefined);
    expect(asked).toEqual([
      "https://pod.example/a/b/c/",
      "https://pod.example/a/b/",
      "https://pod.example/a/",
    ]);
    await expect(
      ownerStorageVerdict(
        "https://pod.example/",
        vi.fn(async () => new Response(null, { status: 404 })),
      ),
    ).resolves.toBe(undefined);
  });

  // AUTHORED-BY Claude Opus 5.5
  it("refuses an owner path deeper than eight segments without asking anything (review L3)", async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 404 }));
    const deep = `https://pod.example/${Array.from({ length: 9 }, (_, i) => `s${i}`).join("/")}/`;
    await expect(ownerStorageVerdict(deep, fetch)).resolves.toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    // Eight segments is still walked: the owner, then its seven ancestors below the origin.
    const eight = `https://pod.example/${Array.from({ length: 8 }, (_, i) => `s${i}`).join("/")}/`;
    await expect(ownerStorageVerdict(eight, fetch)).resolves.toBe(undefined);
    expect(fetch).toHaveBeenCalledTimes(8);
  });

  it("reads rel=type targets from a Link header", () => {
    expect(
      linkTypes(
        `<http://www.w3.org/ns/ldp#Container>; rel="type", <../acl>; rel=acl, <#s>; rel="describedby type", <${Storage}>;rel=type`,
        "https://pod.example/alice/",
      ),
    ).toEqual(["http://www.w3.org/ns/ldp#Container", "https://pod.example/alice/#s", Storage]);
    expect(linkTypes(null, "https://pod.example/")).toEqual([]);
    // A link without a rel parameter types nothing.
    expect(linkTypes(`<${Storage}>; title="storage"`, "https://pod.example/")).toEqual([]);
  });
});

describe("whether Sheets opens an address", () => {
  const root = `${RECIPIENT}sheets/`;
  const says = (link?: string) =>
    vi.fn<typeof fetch>(async () => new Response(null, link ? { headers: { link } } : {}));
  const storage = '<http://www.w3.org/ns/pim/space#Storage>; rel="type"';
  const folder = '<http://www.w3.org/ns/ldp#Container>; rel="type"';
  it.each([
    ["https://maya.example/sheets/trip/", undefined, true],
    ["https://maya.example/people/maya/sheets/trip/", undefined, false],
    ["https://maya.example/people/maya/sheets/trip/", storage, true],
    ["https://maya.example/sheets/trip/", folder, false],
  ])("answers as openShared does: %s, %s", async (address, link, expected) => {
    const fetch = says(link);
    expect(await opensInSheets(root, address, fetch)).toBe(expected);
    const reader = createWorkbookService({
      fetch,
      publicFetch: fetch,
      podRoot: RECIPIENT,
      webId: `${RECIPIENT}me`,
    });
    const failure = await reader.openShared(address).catch((error: unknown) => error);
    expect(failure instanceof WorkbookLinkError).toBe(!expected);
  });
  it.each([
    "http://maya.example/sheets/trip/",
    "https://192.168.1.2/sheets/trip/",
    "https://maya.example/sheets/a/sheets/b/",
    "https://maya.example/sheets/a%2Fb/",
  ])("refuses %s before asking anyone", async (address) => {
    const fetch = says(storage);
    expect(await opensInSheets(root, address, fetch)).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });
});
