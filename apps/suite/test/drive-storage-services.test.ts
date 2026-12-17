// AUTHORED-BY Claude Opus 5.5
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ createPodClient: vi.fn() }));
vi.mock("@jeswr/storage-client", () => ({ createPodClient: mocks.createPodClient }));

const { discoverStorageServices, listAllTrash } = await import(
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
  it("is off in the demo and without a fetch, and unknown offline", async () => {
    expect(await discoverStorageServices(session("demo"))).toEqual({});
    vi.stubGlobal("navigator", { onLine: false });
    expect(await discoverStorageServices(session())).toEqual({ failed: true });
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
    expect(found.trashBatch?.()).not.toBe(found.trash);
    // Recent never uses the label search (review dec16 H1): nothing else is offered.
    expect(Object.keys(found).sort()).toEqual(["trash", "trashBatch"]);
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
    expect(await discoverStorageServices(failing)).toEqual({ failed: true });
    mocks.createPodClient.mockResolvedValueOnce(pod({ trash: available }));
    expect((await discoverStorageServices(failing)).trash).toBeDefined();
  });

  it("keeps a newer discovery when an older one fails", async () => {
    const active = session();
    let fail!: (error: Error) => void;
    mocks.createPodClient.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)));
    const first = discoverStorageServices(active);
    const other = { ...(active as object), webId: "https://other/#me" } as never;
    mocks.createPodClient.mockResolvedValueOnce(pod({ trash: available }));
    const second = await discoverStorageServices(other);
    fail(new Error("late"));
    expect(await first).toEqual({ failed: true });
    expect(await discoverStorageServices(other)).toBe(second);
  });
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
    expect(await listAllTrash(session(), DRIVE, async () => [app])).toEqual({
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
    const { entries, server } = await listAllTrash(active, DRIVE, async () => [app]);
    expect(server).toBe(true);
    expect(entries.map((entry) => entry.name)).toEqual(["b", "a", "c"]);
  });

  it("leaves out server entries other apps trashed outside the Drive root (M1)", async () => {
    mocks.createPodClient.mockResolvedValue(pod({ trash: available }));
    const active = session();
    const services = await discoverStorageServices(active);
    vi.spyOn(services.trash as { listTrash: () => unknown }, "listTrash").mockResolvedValue([
      {
        url: `${ROOT}.service/notes`,
        original: `${ROOT}notes/n.ttl`,
        trashedAt: new Date(3000),
        size: null,
        contentType: null,
      },
      {
        url: `${ROOT}.service/drivelike`,
        original: `${ROOT}drive-other/x`,
        trashedAt: new Date(3000),
        size: null,
        contentType: null,
      },
      {
        url: `${ROOT}.service/b`,
        original: `${DRIVE}b`,
        trashedAt: new Date(2000),
        size: null,
        contentType: null,
      },
    ]);
    const { entries } = await listAllTrash(active, DRIVE, async () => [app]);
    expect(entries.map((entry) => entry.original)).toEqual([`${DRIVE}b`, `${DRIVE}a`]);
  });

  it("keeps Drive's entries when the server listing fails (M2)", async () => {
    mocks.createPodClient.mockResolvedValue(pod({ trash: available }));
    const active = session();
    const services = await discoverStorageServices(active);
    vi.spyOn(services.trash as { listTrash: () => unknown }, "listTrash").mockRejectedValue(
      new Error("invalid service"),
    );
    vi.spyOn(console, "debug").mockImplementation(() => {});
    expect(await listAllTrash(active, DRIVE, async () => [app])).toEqual({
      entries: [app],
      server: true,
      serverFailed: true,
    });
  });

  it("says the server's trash is unknown when discovery fails (M2)", async () => {
    mocks.createPodClient.mockRejectedValue(new Error("down"));
    expect(await listAllTrash(session(), DRIVE, async () => [app])).toEqual({
      entries: [app],
      server: false,
      serverFailed: true,
    });
  });
});
