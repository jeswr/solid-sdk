// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
// PR #810 review: Settings › Storage must not resolve the account fetch during render (it throws
// once the session ends) and keeps a walk on the account it started for; onboarding must not
// re-read the profile on every provider render, but must re-read after signing in again.
import { beforeEach, expect, it, vi } from "vitest";
import { act, h, mount } from "./drive-ui-dom";

const alice = {
  id: "alice",
  kind: "solid",
  name: "Alice",
  webId: "https://alice.example/profile/card#me",
  storageUrl: "https://alice.example/",
};
const ended = (): typeof fetch => {
  throw new Error("Sign in to continue");
};
const fixture = vi.hoisted(() => ({
  status: "expired" as string,
  sessionVersion: 1,
  active: {
    id: "alice",
    kind: "solid",
    name: "Alice",
    webId: "https://alice.example/profile/card#me",
    storageUrl: "https://alice.example/",
  },
  fetch: vi.fn(async () => new Response(null)),
  fetchFor: vi.fn((): typeof fetch => {
    throw new Error("Sign in to continue");
  }),
}));
const podClient = vi.hoisted(() => ({
  create: vi.fn(async (options: { fetch: typeof fetch }) => {
    await options.fetch("https://alice.example/");
    throw new Error("unreachable");
  }),
}));
const profile = vi.hoisted(() => ({ load: vi.fn(() => new Promise(() => {})) }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/settings/storage",
}));
vi.mock("../src/shell/session/accounts-provider", () => ({
  // A fresh `fetchFor` each call mirrors the provider's per-render closure.
  useAccounts: () => ({
    ...fixture,
    accounts: [fixture.active],
    fetchFor: (...args: Parameters<typeof fixture.fetchFor>) => fixture.fetchFor(...args),
  }),
}));
vi.mock("@jeswr/storage-client", () => ({ createPodClient: podClient.create }));
vi.mock("../src/shell/onboarding/profile", () => ({
  loadProfileEditor: profile.load,
  ProfileWriteError: class extends Error {},
  READ_ONLY_PROFILE: { writable: false },
}));

const { StorageSettings } = await import("../src/shell/settings/storage");
const { useProfileEditor } = await import("../src/shell/onboarding/onboarding");

beforeEach(() => {
  fixture.status = "expired";
  fixture.sessionVersion = 1;
  fixture.active = { ...alice };
  fixture.fetchFor.mockReset();
  fixture.fetchFor.mockImplementation(ended);
  podClient.create.mockClear();
  profile.load.mockClear();
});

it("renders Settings › Storage while the session has ended", async () => {
  const view = await mount(h(StorageSettings));
  expect(view.host.textContent).toContain("Storage usage");
  expect(view.host.textContent).toContain("Sign in again to measure your storage.");
  expect(view.host.textContent).not.toContain("Measure again");
  expect(fixture.fetchFor).not.toHaveBeenCalled();
  expect(podClient.create).not.toHaveBeenCalled();
});

it("resolves the account fetch per request, so an ended session fails the walk only", async () => {
  fixture.status = "ready";
  const view = await mount(h(StorageSettings));
  await act(async () => {});
  expect(podClient.create).toHaveBeenCalledOnce();
  expect(fixture.fetchFor).toHaveBeenCalledOnce();
  expect(view.host.textContent).toContain("We couldn't measure your storage just now.");
});

it("reads the onboarding profile once per account, not once per provider render", async () => {
  fixture.status = "ready";
  fixture.fetchFor.mockImplementation(() => fixture.fetch);
  function Harness({ account }: { account: typeof fixture.active }) {
    useProfileEditor(account as Parameters<typeof useProfileEditor>[0]);
    return null;
  }
  const view = await mount(h(Harness, { account: { ...fixture.active } }));
  await view.render(h(Harness, { account: { ...fixture.active } }));
  await view.render(h(Harness, { account: { ...fixture.active } }));
  expect(profile.load).toHaveBeenCalledOnce();
  await view.render(
    h(Harness, { account: { ...fixture.active, id: "bob", webId: "https://bob.example/#me" } }),
  );
  expect(profile.load).toHaveBeenCalledTimes(2);
});

it("keeps a storage walk on the account it started for after a switch", async () => {
  fixture.status = "ready";
  fixture.fetchFor.mockImplementation(() => fixture.fetch);
  let walkFetch: typeof fetch | undefined;
  podClient.create.mockImplementationOnce(async (options: { fetch: typeof fetch }) => {
    walkFetch = options.fetch;
    return new Promise(() => {});
  });
  const view = await mount(h(StorageSettings));
  fixture.active = {
    ...alice,
    id: "bob",
    webId: "https://bob.example/#me",
    storageUrl: "https://bob.example/",
  };
  await view.render(h(StorageSettings));
  // A request still in flight from Alice's walk must not go out as Bob.
  await walkFetch?.("https://alice.example/");
  expect(fixture.fetchFor).toHaveBeenLastCalledWith(expect.objectContaining({ id: "alice" }));
});

it("does not continue a previous login's storage walk with a replacement login's fetch", async () => {
  fixture.status = "ready";
  const send = vi.fn(async () => new Response(null));
  fixture.fetchFor.mockImplementation(() => send);
  const walks: (typeof fetch)[] = [];
  podClient.create.mockImplementation(async ({ fetch }: { fetch: typeof globalThis.fetch }) => {
    walks.push(fetch);
    return new Promise(() => {});
  });
  try {
    const view = await mount(h(StorageSettings));
    const first = walks[0];
    if (!first) throw new Error("First walk missing");
    fixture.sessionVersion++;
    await view.render(h(StorageSettings));
    await expect(first(alice.storageUrl)).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
    expect(walks).toHaveLength(2);
    await walks[1]?.(alice.storageUrl);
    expect(send).toHaveBeenCalledTimes(1);
  } finally {
    podClient.create.mockReset();
  }
});

it("re-reads the onboarding profile after signing in again", async () => {
  function Harness({ account }: { account: typeof fixture.active }) {
    useProfileEditor(account as Parameters<typeof useProfileEditor>[0]);
    return null;
  }
  const view = await mount(h(Harness, { account: { ...alice } }));
  expect(profile.load).not.toHaveBeenCalled();
  fixture.status = "ready";
  fixture.fetchFor.mockImplementation(() => fixture.fetch);
  await view.render(h(Harness, { account: { ...alice } }));
  expect(profile.load).toHaveBeenCalledOnce();
});
