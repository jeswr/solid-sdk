// AUTHORED-BY Claude Opus 5.5
// sst-xthy: Money and Music provision() must prove every container owner-only before data lands.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const mocks = vi.hoisted(() => ({
  ensure: vi.fn(),
  open: vi.fn(),
}));
vi.mock("@jeswr/pod-access/roles", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@jeswr/pod-access/roles")>()),
  ensurePrivateContainerAccess: mocks.ensure,
}));
vi.mock("@jeswr/storage-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@jeswr/storage-client")>()),
  createPodClient: mocks.open,
}));
const { provision: provisionMoney } = await import("../src/apps/money/lib/data/container");
const { provision: provisionMusic } = await import("../src/apps/music/lib/data/library");
const { PrivateContainerError } = await import("../src/lib/private-container");

const root = "https://provision.test/alice/";
const webId = `${root}profile#me`;
const storage = { protocol: "solid", root };

beforeEach(() => {
  mocks.ensure.mockReset();
  mocks.open.mockReset();
  mocks.open.mockResolvedValue({ storage });
});

/** A real demo pod behind a fetch that records writes and can hide the demo marker. */
function pod(options: { hideDemoMarker?: boolean } = {}) {
  const demo = createDemoPod({ root, latency: 0 });
  const writes: string[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "PUT") writes.push(request.url);
    const response = await demo.fetch(input, init);
    if (!options.hideDemoMarker) return response;
    const headers = new Headers(response.headers);
    headers.delete("x-solid-demo-access-control");
    return new Response(response.body, { status: response.status, headers });
  };
  return { fetch, writes };
}

describe("Money provision (sst-xthy)", () => {
  it("seals each container it creates and verifies each one that already exists", async () => {
    const { fetch } = pod();
    mocks.ensure.mockResolvedValue({ private: true });
    const client = { fetch, storageUrl: root, webId, mode: "solid" as const };
    await provisionMoney(client);
    const created = mocks.ensure.mock.calls.map(([, url, { created }]) => [url, created]);
    expect(created).toEqual(
      ["", "accounts/", "transactions/", "statements/"].map((path) => [
        `${root}money/${path}`,
        true,
      ]),
    );
    expect(mocks.ensure.mock.calls[0]?.[0]).toMatchObject({ webId, mode: "solid" });
    expect(mocks.ensure.mock.calls[0]?.[2]).toMatchObject({ storage });
    mocks.ensure.mockClear();
    await provisionMoney(client);
    expect(mocks.ensure.mock.calls.map(([, , options]) => options.created)).toEqual([
      false,
      false,
      false,
      false,
    ]);
    // One storage client per session, shared by its provisioning runs and its writes.
    expect(mocks.open).toHaveBeenCalledTimes(1);
  });

  it("refuses before creating any child of a container that is not owner-only", async () => {
    const { fetch, writes } = pod();
    mocks.ensure.mockResolvedValue({ private: false, reasons: [] });
    await expect(
      provisionMoney({ fetch, storageUrl: root, webId, mode: "solid" }),
    ).rejects.toBeInstanceOf(PrivateContainerError);
    expect(writes).toEqual([`${root}money/`]);
  });

  it("refuses when one folder is not owner-only, once the ones made beside it have settled", async () => {
    const { fetch, writes } = pod();
    const checked: string[] = [];
    mocks.ensure.mockImplementation(async (_session, url: string) => {
      if (url.endsWith("/statements/")) await new Promise((resolve) => setTimeout(resolve, 20));
      checked.push(url);
      return url.endsWith("/accounts/") ? { private: false, reasons: [] } : { private: true };
    });
    await expect(
      provisionMoney({ fetch, storageUrl: root, webId, mode: "solid" }),
    ).rejects.toMatchObject({ name: "PrivateContainerError" });
    // Nothing is still being sealed after the refusal, and the parent came first.
    expect(checked[0]).toBe(`${root}money/`);
    expect(checked.at(-1)).toBe(`${root}money/statements/`);
    expect(writes[0]).toBe(`${root}money/`);
    expect(writes).toHaveLength(4);
  });

  it("treats an unreadable policy or an unavailable storage client as a refusal", async () => {
    const { fetch } = pod();
    mocks.ensure.mockRejectedValue(new Error("policy unreadable"));
    const client = { fetch, storageUrl: root, webId, mode: "solid" as const };
    await expect(provisionMoney(client)).rejects.toBeInstanceOf(PrivateContainerError);
    mocks.open.mockRejectedValue(new Error("no storage description"));
    await expect(provisionMoney(client)).rejects.toBeInstanceOf(PrivateContainerError);
  });

  it("uses the demo marker only for a demo session, and refuses without it", async () => {
    await expect(
      provisionMoney({ ...pod(), storageUrl: root, webId, mode: "demo" }),
    ).resolves.toBeUndefined();
    expect(mocks.ensure).not.toHaveBeenCalled();
    const hidden = pod({ hideDemoMarker: true });
    await expect(
      provisionMoney({ fetch: hidden.fetch, storageUrl: root, webId, mode: "demo" }),
    ).rejects.toBeInstanceOf(PrivateContainerError);
    expect(hidden.writes).toEqual([`${root}money/`]);
  });
});

describe("Music provision (sst-xthy)", () => {
  it("seals created containers, verifies existing ones and refuses a shared one", async () => {
    const { fetch, writes } = pod();
    mocks.ensure.mockResolvedValue({ private: true });
    await provisionMusic(fetch, root, { webId, mode: "solid" });
    expect(mocks.ensure.mock.calls.map(([, url, { created }]) => [url, created])).toEqual(
      ["", "tracks/", "albums/", "artists/", "playlists/", "history/", "files/"].map((path) => [
        `${root}music/${path}`,
        true,
      ]),
    );
    mocks.ensure.mockReset();
    mocks.ensure.mockResolvedValueOnce({ private: true });
    mocks.ensure.mockResolvedValueOnce({ private: false, reasons: [] });
    writes.length = 0;
    await expect(provisionMusic(fetch, root, { webId, mode: "solid" })).rejects.toBeInstanceOf(
      PrivateContainerError,
    );
    expect(mocks.ensure.mock.calls.map(([, url, { created }]) => [url, created])).toEqual([
      [`${root}music/`, false],
      [`${root}music/tracks/`, false],
    ]);
    expect(writes).toEqual([`${root}music/`, `${root}music/tracks/`]);
  });

  it("refuses a demo session whose pod does not report the demo backend", async () => {
    const { fetch } = pod({ hideDemoMarker: true });
    await expect(provisionMusic(fetch, root, { webId, mode: "demo" })).rejects.toBeInstanceOf(
      PrivateContainerError,
    );
  });
});
