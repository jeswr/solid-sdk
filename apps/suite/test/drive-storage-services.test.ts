// AUTHORED-BY Claude Opus 5.5
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ createPodClient: vi.fn() }));
vi.mock("@jeswr/storage-client", () => ({ createPodClient: mocks.createPodClient }));

const { discoverStorageServices, listAllTrash, noLocal, recentWithServices } = await import(
  "../src/apps/drive/state/storage-services"
);

const ROOT = "https://pod.example/";
const DRIVE = `${ROOT}drive/`;
function session(mode = "oidc") {
  return {
    mode,
    fetch: vi.fn() as unknown as typeof fetch,
    storageUrl: ROOT,
    webId: `${ROOT}profile#me`,
  } as never;
}
const unavailable = { state: "unavailable" };
function pod(features: { trash?: object; serverSearch?: object; listTrash?: unknown[] } = {}) {
  return {
    storage: {
      root: ROOT,
      protocol: "solid",
      features: {
        trash: unavailable,
        serverSearch: unavailable,
        ...features,
      },
    },
    features: { trash: unavailable, serverSearch: unavailable, ...features },
  };
}
const available = { state: "available", endpoint: `${ROOT}.service/` };

beforeEach(() => {
  vi.stubGlobal("navigator", { onLine: true });
});
afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("discoverStorageServices", () => {
  it("is off in the demo, offline and without a fetch", async () => {
    expect(await discoverStorageServices(session("demo"))).toEqual({});
    vi.stubGlobal("navigator", { onLine: false });
    expect(await discoverStorageServices(session())).toEqual({});
    vi.stubGlobal("navigator", { onLine: true });
    expect(
      await discoverStorageServices({ ...(session() as object), fetch: undefined } as never),
    ).toEqual({});
    expect(mocks.createPodClient).not.toHaveBeenCalled();
  });

  it("offers the advertised services once per account and storage", async () => {
    mocks.createPodClient.mockResolvedValue(pod({ trash: available, serverSearch: available }));
    const active = session();
    const found = await discoverStorageServices(active);
    expect(found.trash?.listTrash).toBeTypeOf("function");
    expect(found.search?.recent).toBeTypeOf("function");
    expect(await discoverStorageServices(active)).toBe(found);
    expect(mocks.createPodClient).toHaveBeenCalledTimes(1);
    await discoverStorageServices({ ...(active as object), webId: "https://other/#me" } as never);
    expect(mocks.createPodClient).toHaveBeenCalledTimes(2);
  });

  it("offers nothing without services and retries after a failure", async () => {
    mocks.createPodClient.mockResolvedValueOnce(pod());
    expect(await discoverStorageServices(session())).toEqual({});
    const failing = session();
    mocks.createPodClient.mockRejectedValueOnce(new Error("down"));
    expect(await discoverStorageServices(failing)).toEqual({});
    mocks.createPodClient.mockResolvedValueOnce(pod({ trash: available }));
    expect((await discoverStorageServices(failing)).trash).toBeDefined();
  });

  it("keeps a newer discovery when an older one fails", async () => {
    const active = session();
    let fail!: (error: Error) => void;
    mocks.createPodClient.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)));
    const first = discoverStorageServices(active);
    const other = { ...(active as object), webId: "https://other/#me" } as never;
    mocks.createPodClient.mockResolvedValueOnce(pod({ serverSearch: available }));
    const second = await discoverStorageServices(other);
    fail(new Error("late"));
    expect(await first).toEqual({});
    expect(await discoverStorageServices(other)).toBe(second);
  });
});

describe("recentWithServices", () => {
  const scanned = [{ url: `${DRIVE}scan.txt`, name: "scan.txt", kind: "file" as const }];

  it("scans without a search service or outside the signed-in storage", async () => {
    mocks.createPodClient.mockResolvedValue(pod({ serverSearch: available }));
    const scan = vi.fn(async () => scanned as never);
    const signal = new AbortController().signal;
    expect(await recentWithServices(session("demo"), scan, DRIVE, signal)).toBe(scanned);
    expect(await recentWithServices(session(), scan, "https://else.example/", signal)).toBe(
      scanned,
    );
    expect(scan).toHaveBeenCalledTimes(2);
  });

  it("uses the service, and scans when it fails", async () => {
    const results = [{ url: `${DRIVE}a.txt`, title: "", parent: DRIVE, modified: new Date(1) }];
    const fetch = vi.fn(async () => {
      throw new Error("offline");
    });
    mocks.createPodClient.mockResolvedValue(pod({ serverSearch: available }));
    const active = { ...(session() as object), fetch } as never;
    const scan = vi.fn(async () => scanned as never);
    const signal = new AbortController().signal;
    // The SDK search refuses the failing transport: Recent falls back to the scan.
    const debug = vi.spyOn(console, "debug").mockImplementation(() => {});
    expect(await recentWithServices(active, scan, DRIVE, signal)).toBe(scanned);
    expect(debug).toHaveBeenCalled();
    const services = await discoverStorageServices(active);
    vi.spyOn(services.search as { recent: () => unknown }, "recent").mockResolvedValue({
      source: "server",
      results,
    });
    expect(await recentWithServices(active, scan, DRIVE, signal)).toEqual([
      { url: `${DRIVE}a.txt`, name: "a.txt", kind: "file", folder: DRIVE, modified: new Date(1) },
    ]);
  });

  it("stops when aborted, before and after a failed search", async () => {
    mocks.createPodClient.mockResolvedValue(pod({ serverSearch: available }));
    const active = session();
    const services = await discoverStorageServices(active);
    const controller = new AbortController();
    const scan = vi.fn();
    vi.spyOn(services.search as { recent: () => unknown }, "recent").mockImplementation(
      async () => {
        controller.abort(new Error("gone"));
        throw new Error("aborted");
      },
    );
    await expect(recentWithServices(active, scan, DRIVE, controller.signal)).rejects.toThrow(
      "gone",
    );
    await expect(recentWithServices(active, scan, DRIVE, controller.signal)).rejects.toThrow(
      "gone",
    );
    expect(scan).not.toHaveBeenCalled();
  });
});

it("never answers from a local index", async () => {
  expect(await noLocal.search()).toEqual({ source: "local", results: [] });
});

describe("listAllTrash", () => {
  const app = {
    url: `${DRIVE}.trash/1/a`,
    original: `${DRIVE}a`,
    name: "a",
    trashedAt: new Date(1000),
  };

  it("lists only Drive's trash without a service", async () => {
    mocks.createPodClient.mockResolvedValue(pod());
    expect(await listAllTrash(session(), async () => [app])).toEqual({
      entries: [app],
      server: false,
    });
  });

  it("merges the server's trash, newest first", async () => {
    mocks.createPodClient.mockResolvedValue(pod({ trash: available }));
    const active = session();
    const services = await discoverStorageServices(active);
    vi.spyOn(services.trash as { listTrash: () => unknown }, "listTrash").mockResolvedValue([
      {
        url: `${ROOT}.service/b`,
        original: `${DRIVE}b`,
        trashedAt: new Date(2000),
        size: 4,
        contentType: "text/plain",
      },
      {
        url: `${ROOT}.service/c`,
        original: `${DRIVE}c`,
        trashedAt: new Date(500),
        size: null,
        contentType: null,
      },
    ]);
    const { entries, server } = await listAllTrash(active, async () => [app]);
    expect(server).toBe(true);
    expect(entries.map((entry) => entry.name)).toEqual(["b", "a", "c"]);
  });
});
