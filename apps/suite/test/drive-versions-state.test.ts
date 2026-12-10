// AUTHORED-BY Claude Opus 5.5
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createPodClient: vi.fn(),
  saveAppVersion: vi.fn(),
}));
vi.mock("@jeswr/storage-client", () => ({ createPodClient: mocks.createPodClient }));
vi.mock("../src/apps/drive/lib/versions", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  saveAppVersion: mocks.saveAppVersion,
}));

const { discoverServerVersions, keepVersionBeforeReplace } = await import(
  "../src/apps/drive/state/versions"
);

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
    await keepVersionBeforeReplace({ client, driveRoot: undefined, session: session() }, `${DRIVE}a`);
    await keepVersionBeforeReplace(
      { client, driveRoot: DRIVE, session: session() },
      "https://elsewhere/a",
    );
    expect(mocks.saveAppVersion).not.toHaveBeenCalled();
  });

  it("leaves versions to a storage that keeps them", async () => {
    mocks.createPodClient.mockResolvedValue(features("available"));
    await keepVersionBeforeReplace({ client, driveRoot: DRIVE, session: session() }, `${DRIVE}a`);
    expect(mocks.saveAppVersion).not.toHaveBeenCalled();
  });

  it("keeps an app-managed copy and never throws", async () => {
    const demo = session("demo");
    await keepVersionBeforeReplace({ client, driveRoot: DRIVE, session: demo }, `${DRIVE}a`);
    expect(mocks.saveAppVersion).toHaveBeenCalledWith(client, DRIVE, `${DRIVE}a`, {
      webId: "https://pod.example/profile#me",
    });
    mocks.saveAppVersion.mockRejectedValueOnce(new Error("forbidden"));
    const debug = vi.spyOn(console, "debug").mockImplementation(() => undefined);
    await expect(
      keepVersionBeforeReplace({ client, driveRoot: DRIVE, session: demo }, `${DRIVE}a`),
    ).resolves.toBeUndefined();
    expect(debug).toHaveBeenCalled();
  });
});
