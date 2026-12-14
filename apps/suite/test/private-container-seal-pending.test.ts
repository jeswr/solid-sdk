// AUTHORED-BY Claude Opus 5.5
// @vitest-environment jsdom
// Re-review r2 finding 4: the seal-pending record is kept per account, so one account's checks
// never erase another account's pending seals.
import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ ensure: vi.fn(), open: vi.fn() }));
vi.mock("@jeswr/pod-access/roles", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@jeswr/pod-access/roles")>()),
  ensurePrivateContainerAccess: mocks.ensure,
}));
vi.mock("@jeswr/storage-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@jeswr/storage-client")>()),
  createPodClient: mocks.open,
}));

beforeEach(() => {
  localStorage.clear();
  mocks.ensure.mockReset();
  mocks.open.mockReset();
  mocks.open.mockResolvedValue({ storage: {} });
});

/** A fresh copy of the module: a reload forgets the in-memory pending set. */
async function reload() {
  vi.resetModules();
  return import("../src/lib/private-container");
}
/** An owner whose containers always list empty. */
function owner(webId: string) {
  return {
    storageUrl: new URL("/", webId).href,
    webId,
    mode: "solid" as const,
    fetch: (async () =>
      new Response("", {
        status: 200,
        headers: { "content-type": "text/turtle" },
      })) as typeof globalThis.fetch,
  };
}
const created = () => mocks.ensure.mock.calls.map(([, url, opts]) => [String(url), opts.created]);

it("keeps one account's pending seal while another account checks and seals", async () => {
  const alice = owner("https://alice.test/profile#me");
  const bob = owner("https://bob.test/profile#me");
  const folder = "https://alice.test/money/";
  let module = await reload();
  mocks.ensure.mockRejectedValueOnce(new Error("ACL write failed"));
  await expect(module.privateContainerCheck(alice, "Money")(folder, true)).rejects.toBeInstanceOf(
    module.PrivateContainerError,
  );
  // Another account in the same browser: a failed seal of its own, then a proven check.
  module = await reload();
  mocks.ensure.mockRejectedValueOnce(new Error("ACL write failed"));
  const bobCheck = module.privateContainerCheck(bob, "Money");
  await expect(bobCheck("https://bob.test/money/", true)).rejects.toBeInstanceOf(
    module.PrivateContainerError,
  );
  mocks.ensure.mockResolvedValue({ private: true });
  await bobCheck("https://bob.test/notes/", false);
  await bobCheck("https://bob.test/money/", false);
  // After a reload, Alice's folder is sealed again, not only verified (which would refuse).
  module = await reload();
  mocks.ensure.mockClear();
  await module.privateContainerCheck(alice, "Money")(folder, false);
  expect(created()).toEqual([[folder, true]]);
});
