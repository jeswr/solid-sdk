// AUTHORED-BY Codex GPT-6.2-Astra
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import { describe, expect, it, vi } from "vitest";
import { WorkbookLinkError } from "../src/apps/sheets/lib/contract";
import { createWorkbookService } from "../src/apps/sheets/lib/workbook";
import { harness, snapshot } from "./sheets-workbook-helpers";

const RECIPIENT = "https://pod.example/bob/";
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
    expect(publicFetch).toHaveBeenCalledTimes(4);
  });
  it("reads a granted private workbook through the session, view-only, only when asked", async () => {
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
    expect(grantResource.mock.calls).toEqual([
      [`${book.container}index.ttl`],
      [`${book.container}workbook.json`],
    ]);
    const opened = await reader.openShared(book.container, { account: true });
    expect(opened.readOnly).toBe(true);
    expect(opened.snapshot).toEqual(book.snapshot);
    expect(sessionFetch.mock.calls.every(([, init]) => init?.redirect === "manual")).toBe(true);
    allowed = false;
    await expect(reader.openShared(book.container, { account: true })).rejects.toMatchObject({
      name: "PrivateWorkbookError",
      reason: "denied",
      message:
        "Your account doesn't have access to this spreadsheet. Ask its owner to share it with you.",
    });
    await expect(
      reader.grantShared?.("https://elsewhere.example/sheets/a/"),
    ).rejects.toBeInstanceOf(WorkbookLinkError);
    expect(grantResource).toHaveBeenCalledTimes(2);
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
    await expect(reader.openShared(url)).rejects.toThrow("workbook link");
    await expect(reader.grantShared?.(url)).rejects.toThrow("workbook link");
    expect(fetch).not.toHaveBeenCalled();
    expect(grantResource).not.toHaveBeenCalled();
  });

  it.each([
    "index.ttl",
    "workbook.json",
  ])("revokes the other file if granting %s fails", async (failed) => {
    const { options } = await harness();
    const revoke = vi.fn();
    const grantResource = vi.fn(async (url: string) => {
      if (url.endsWith(failed)) throw new Error("Grant refused");
      return { revoke };
    });
    const reader = createWorkbookService({ ...options, podRoot: RECIPIENT, grantResource });
    const container = "https://pod.example/alice/sheets/budget/";
    await expect(reader.grantShared?.(container)).rejects.toThrow("Grant refused");
    expect(revoke).toHaveBeenCalledOnce();
  });
  it("starts both grants synchronously, within the click's user activation", async () => {
    const { options } = await harness();
    const grantResource = vi.fn(async (_url: string) => ({ revoke: vi.fn() }));
    const reader = createWorkbookService({ ...options, podRoot: RECIPIENT, grantResource });
    const container = "https://pod.example/alice/sheets/budget/";
    const granting = reader.grantShared?.(container);
    // No await yet: pod-auth reads navigator.userActivation before its first await.
    expect(grantResource.mock.calls).toEqual([
      [`${container}index.ttl`],
      [`${container}workbook.json`],
    ]);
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
      `${book.container}index.ttl`,
      `${book.container}workbook.json`,
    ]);
    expect(calls.every((call) => call.method === "GET" && call.init.redirect === "manual")).toBe(
      true,
    );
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
      expect(grantResource.mock.calls).toEqual([[`${link}index.ttl`], [`${link}workbook.json`]]);
    } else {
      await expect(reader.openShared(link)).rejects.toBeInstanceOf(WorkbookLinkError);
      await expect(reader.grantShared?.(link)).rejects.toBeInstanceOf(WorkbookLinkError);
      expect(fetch).not.toHaveBeenCalled();
      expect(grantResource).not.toHaveBeenCalled();
    }
  });

  it.each([
    "https://other.example/alice/sheets/book/",
    "http://pod.example/alice/sheets/book/",
    "https://pod.example:444/alice/sheets/book/",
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
    await expect(reader.openShared(url)).rejects.toThrow("same origin as your pod");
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
    await expect(reader.openShared(book.container)).rejects.toThrow("Open a direct workbook link");
    expect(calls.every((call) => call.url.startsWith(book.container))).toBe(true);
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
      calls.every((call) => call.method === "GET" && call.url.startsWith(book.container)),
    ).toBe(true);
  });
});
