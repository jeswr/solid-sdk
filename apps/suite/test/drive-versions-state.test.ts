// AUTHORED-BY Claude Opus 5.5
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createPodClient: vi.fn(),
  saveAppVersion: vi.fn(),
  moveHistory: vi.fn(),
  purgeHistory: vi.fn(),
}));
vi.mock("@jeswr/storage-client", () => ({ createPodClient: mocks.createPodClient }));
vi.mock("../src/apps/drive/lib/versions", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  saveAppVersion: mocks.saveAppVersion,
  moveHistory: mocks.moveHistory,
  purgeHistory: mocks.purgeHistory,
}));

const {
  carryHistory,
  discoverServerVersions,
  dropHistory,
  keepVersionAgainst,
  keepVersionBeforeReplace,
  reportVersionLost,
} = await import("../src/apps/drive/state/versions");

const DRIVE = "https://pod.example/drive/";
const storage = { root: "https://pod.example/" };
function session(mode = "oidc") {
  return {
    mode,
    fetch: vi.fn() as unknown as typeof fetch,
    storageUrl: "https://pod.example/",
    webId: "https://pod.example/profile#me",
  } as never;
}
function features(state: string) {
  return { storage, features: { versioning: { state } } };
}

beforeEach(() => {
  vi.stubGlobal("navigator", { onLine: true });
});
afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("discoverServerVersions", () => {
  it("is off in the demo and offline", async () => {
    expect(await discoverServerVersions(session("demo"))).toBeUndefined();
    vi.stubGlobal("navigator", { onLine: false });
    expect(await discoverServerVersions(session())).toBeUndefined();
    vi.stubGlobal("navigator", { onLine: true });
    expect(
      await discoverServerVersions({ ...(session() as object), fetch: undefined } as never),
    ).toBeUndefined();
    expect(mocks.createPodClient).not.toHaveBeenCalled();
  });

  it("returns a versions client when the storage advertises the service, once per session", async () => {
    mocks.createPodClient.mockResolvedValue(features("available"));
    const active = session();
    const found = await discoverServerVersions(active);
    expect(found?.versions).toBeTypeOf("function");
    expect(await discoverServerVersions(active)).toBe(found);
    expect(mocks.createPodClient).toHaveBeenCalledTimes(1);
    // Another account on the same fetch discovers again.
    await discoverServerVersions({ ...(active as object), webId: "https://other/#me" } as never);
    expect(mocks.createPodClient).toHaveBeenCalledTimes(2);
  });

  it("returns nothing without the service and retries after a failure", async () => {
    mocks.createPodClient.mockResolvedValueOnce(features("unavailable"));
    expect(await discoverServerVersions(session())).toBeUndefined();
    const failing = session();
    mocks.createPodClient.mockRejectedValueOnce(new Error("down"));
    expect(await discoverServerVersions(failing)).toBeUndefined();
    mocks.createPodClient.mockResolvedValueOnce(features("available"));
    expect(await discoverServerVersions(failing)).toBeDefined();
  });

  it("keeps a newer discovery when an older one fails", async () => {
    const active = session();
    let fail!: (error: Error) => void;
    mocks.createPodClient.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)));
    const first = discoverServerVersions(active);
    mocks.createPodClient.mockResolvedValueOnce(features("available"));
    const second = discoverServerVersions({ ...(active as object), webId: "x" } as never);
    fail(new Error("down"));
    expect(await first).toBeUndefined();
    const newer = await second;
    expect(await discoverServerVersions({ ...(active as object), webId: "x" } as never)).toBe(
      newer,
    );
  });
});

describe("keepVersionBeforeReplace", () => {
  const client = {} as never;

  it("skips files Drive cannot keep versions of", async () => {
    expect(
      await keepVersionBeforeReplace(
        { client, driveRoot: undefined, session: session() },
        `${DRIVE}a`,
      ),
    ).toBe(true);
    expect(
      await keepVersionBeforeReplace(
        { client, driveRoot: DRIVE, session: session() },
        "https://elsewhere/a",
      ),
    ).toBe(true);
    expect(mocks.saveAppVersion).not.toHaveBeenCalled();
  });

  it("leaves versions to a storage that keeps them", async () => {
    mocks.createPodClient.mockResolvedValue(features("available"));
    expect(
      await keepVersionBeforeReplace({ client, driveRoot: DRIVE, session: session() }, `${DRIVE}a`),
    ).toBe(true);
    expect(mocks.saveAppVersion).not.toHaveBeenCalled();
  });

  it("keeps an app-managed copy, never throws and reports a copy it could not keep", async () => {
    const demo = session("demo");
    expect(
      await keepVersionBeforeReplace({ client, driveRoot: DRIVE, session: demo }, `${DRIVE}a`),
    ).toBe(true);
    expect(mocks.saveAppVersion).toHaveBeenCalledWith(client, DRIVE, `${DRIVE}a`, {
      webId: "https://pod.example/profile#me",
    });
    mocks.saveAppVersion.mockRejectedValueOnce(new Error("forbidden"));
    const debug = vi.spyOn(console, "debug").mockImplementation(() => undefined);
    await expect(
      keepVersionBeforeReplace({ client, driveRoot: DRIVE, session: demo }, `${DRIVE}a`),
    ).resolves.toBe(false);
    expect(debug).toHaveBeenCalled();
  });
});

describe("keepVersionAgainst (review dec16 M4)", () => {
  const body = new Blob(["old"]);
  const reading = (etag?: string) => ({
    readVersion: vi.fn(async () => ({ body, ...(etag ? { etag } : {}) })),
  });

  it("skips files Drive cannot keep versions of and storages that keep them", async () => {
    const client = reading('"a"');
    expect(
      await keepVersionAgainst(
        { client: client as never, driveRoot: undefined, session: session() },
        `${DRIVE}a`,
        '"a"',
      ),
    ).toBe("kept");
    mocks.createPodClient.mockResolvedValue(features("available"));
    expect(
      await keepVersionAgainst(
        { client: client as never, driveRoot: DRIVE, session: session() },
        `${DRIVE}a`,
        '"a"',
      ),
    ).toBe("kept");
    expect(client.readVersion).not.toHaveBeenCalled();
  });

  it("keeps the content it read once, when that read is the version the save replaces", async () => {
    const client = reading('"a"');
    const demo = session("demo");
    expect(
      await keepVersionAgainst(
        { client: client as never, driveRoot: DRIVE, session: demo },
        `${DRIVE}a`,
        '"a"',
      ),
    ).toBe("kept");
    expect(client.readVersion).toHaveBeenCalledOnce();
    expect(mocks.saveAppVersion).toHaveBeenCalledWith(client, DRIVE, `${DRIVE}a`, {
      webId: "https://pod.example/profile#me",
      captured: { body, etag: '"a"' },
    });
  });

  it("keeps nothing when the file changed, and says when no copy could be kept", async () => {
    const demo = session("demo");
    const changed = reading('"b"');
    expect(
      await keepVersionAgainst(
        { client: changed as never, driveRoot: DRIVE, session: demo },
        `${DRIVE}a`,
        '"a"',
      ),
    ).toBe("conflict");
    const unvalidated = reading();
    expect(
      await keepVersionAgainst(
        { client: unvalidated as never, driveRoot: DRIVE, session: demo },
        `${DRIVE}a`,
        '"a"',
      ),
    ).toBe("lost");
    expect(mocks.saveAppVersion).not.toHaveBeenCalled();
    const debug = vi.spyOn(console, "debug").mockImplementation(() => undefined);
    const offline = { readVersion: vi.fn().mockRejectedValue(new TypeError("Failed to fetch")) };
    expect(
      await keepVersionAgainst(
        { client: offline as never, driveRoot: DRIVE, session: demo },
        `${DRIVE}a`,
        '"a"',
      ),
    ).toBe("lost");
    expect(debug).toHaveBeenCalled();
  });

  it("reports a lost copy by file name", () => {
    expect(() => reportVersionLost(`${DRIVE}notes%20one.txt`)).not.toThrow();
  });
});

describe("carryHistory / dropHistory", () => {
  const client = {} as never;
  const webId = "https://pod.example/profile#me";

  it("does nothing without a Drive root", async () => {
    expect(await carryHistory({ client, driveRoot: undefined }, [{ from: "a", to: "b" }])).toEqual(
      [],
    );
    expect(await dropHistory({ client, driveRoot: undefined }, ["a"])).toEqual([]);
    expect(mocks.moveHistory).not.toHaveBeenCalled();
    expect(mocks.purgeHistory).not.toHaveBeenCalled();
  });

  it("moves each history and reports the sources whose history was lost", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    mocks.moveHistory
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([new Error("copy failed")])
      .mockRejectedValueOnce(new Error("list failed"));
    const moves = ["a", "b", "c"].map((name) => ({
      from: `${DRIVE}${name}`,
      to: `${DRIVE}x/${name}`,
    }));
    expect(await carryHistory({ client, driveRoot: DRIVE, webId }, moves)).toEqual([
      `${DRIVE}b`,
      `${DRIVE}c`,
    ]);
    expect(mocks.moveHistory).toHaveBeenCalledWith(client, DRIVE, `${DRIVE}a`, `${DRIVE}x/a`, {
      webId,
    });
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("purges each deleted item's history and reports failures", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    mocks.purgeHistory.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("down"));
    expect(await dropHistory({ client, driveRoot: DRIVE }, [`${DRIVE}a`, `${DRIVE}b`])).toEqual([
      `${DRIVE}b`,
    ]);
    expect(mocks.purgeHistory).toHaveBeenCalledWith(client, DRIVE, `${DRIVE}a`);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
