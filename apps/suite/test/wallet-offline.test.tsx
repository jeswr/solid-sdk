// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
// Wallet as it opens at a till with no signal: the real page, provider and repository, over a pod
// in memory that can be cut off.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { type ReactNode, useSyncExternalStore } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WalletHome } from "@/apps/wallet/components/wallet-home";
import { ensureWalletSample } from "@/apps/wallet/demo/sample";
import { walletCacheKey } from "@/apps/wallet/state/offline-cache-key";
import { WalletProvider } from "@/apps/wallet/state/wallet-context";
import { createDemoPod } from "@/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_NAME, DEMO_ROOT, DEMO_WEBID } from "@/lib/demo-pod/seed";
import type { PodSession } from "@/lib/session/pod-session";
import { AccountsContext } from "@/shell/session/accounts-context";
import type { AccountsContextValue } from "@/shell/session/accounts-provider";

const settings = vi.hoisted(() => ({
  value: null as { ready: boolean; preferences: { offline: boolean } } | null,
}));
vi.mock("@/shell/settings/preferences", async (original) => ({
  ...(await original<typeof import("@/shell/settings/preferences")>()),
  useOptionalPreferences: () => settings.value,
}));
// The demo pod has no storage description, which only its own session is told in advance.
vi.mock("@/lib/session/capabilities-cache", async (original) => {
  const actual = await original<typeof import("@/lib/session/capabilities-cache")>();
  return {
    sessionCapabilitiesCache: (session: PodSession) =>
      actual.sessionCapabilitiesCache({ ...session, mode: "demo" }),
  };
});
vi.mock("next/navigation", () => {
  const subscribe = (listener: () => void) => {
    window.addEventListener("popstate", listener);
    return () => window.removeEventListener("popstate", listener);
  };
  return {
    usePathname: () => "/wallet",
    useRouter: () => ({ push: vi.fn() }),
    useSearchParams: () =>
      new URLSearchParams(useSyncExternalStore(subscribe, () => window.location.search)),
  };
});
vi.mock("@/shell/app-frame", () => ({
  AppHeading: ({ children }: { children: ReactNode }) => <h1>{children}</h1>,
}));

// Next tells its hooks about a changed address; here that is a popstate.
for (const change of ["pushState", "replaceState"] as const) {
  const original = window.history[change].bind(window.history);
  window.history[change] = (...entry) => {
    original(...entry);
    window.dispatchEvent(new PopStateEvent("popstate"));
  };
}
const KEY = walletCacheKey(DEMO_WEBID, DEMO_ROOT);
let pod: ReturnType<typeof createDemoPod>;
let cut: { error?: Error; status?: number };
let sent: string[];
let session: PodSession;
let onLine = true;

const connection = (online: boolean) =>
  act(async () => {
    onLine = online;
    cut = online ? {} : { error: new TypeError("Failed to fetch") };
    window.dispatchEvent(new Event(online ? "online" : "offline"));
  });
const open = (accounts: Partial<AccountsContextValue> | null = null) => {
  const page = (value: Partial<AccountsContextValue> | null) => (
    <AccountsContext value={value as AccountsContextValue | null}>
      <WalletProvider session={session}>
        <WalletHome />
      </WalletProvider>
    </AccountsContext>
  );
  const view = render(page(accounts));
  return { ...view, use: (value: typeof accounts) => view.rerender(page(value)) };
};
const card = (name = "Alice's passport") => screen.findByRole("button", { name });
const notice = () => screen.queryByText(/These are the cards saved on this device/);

beforeEach(async () => {
  vi.spyOn(navigator, "onLine", "get").mockImplementation(() => onLine);
  window.matchMedia ??= ((media: string) => ({
    media,
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia;
  // jsdom has no layout, which the reasons beside disabled buttons are placed by.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  onLine = true;
  cut = {};
  sent = [];
  settings.value = null;
  localStorage.clear();
  const now = Date.now();
  pod = createDemoPod({
    root: DEMO_ROOT,
    seed: await buildDemoSeed(now),
    now: () => now,
    latency: 0,
  });
  const base = {
    webId: DEMO_WEBID,
    storageUrl: DEMO_ROOT,
    displayName: DEMO_NAME,
    fetch: pod.fetch,
    subscribe: pod.subscribe,
  };
  await ensureWalletSample({ ...base, mode: "demo", reset: async () => {} });
  session = {
    ...base,
    mode: "solid",
    publicFetch: pod.fetch,
    fetch: async (input, init) => {
      const request = new Request(input, init);
      sent.push(`${request.method} ${request.url}`);
      if (cut.error) throw cut.error;
      if (cut.status) return new Response(null, { status: cut.status });
      return pod.fetch(input, init);
    },
  };
});
afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/wallet");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("opens with its cards after being closed, with no connection, and looks but never writes", async () => {
  const first = open();
  await card();
  await waitFor(() => expect(localStorage.getItem(KEY)).toContain("Alice's passport"));
  expect(notice()).toBeNull();
  first.unmount();

  await connection(false);
  sent = [];
  open();
  fireEvent.click(await card());
  // Nothing was asked of the pod, so nothing can have been taken as proof that it is private.
  expect(sent).toEqual([]);
  expect(notice()?.textContent).toMatch(
    /^You're offline\. .* on .*\d{4}.*need a connection to add/,
  );
  const dialog = screen.getByRole("dialog", { name: "Alice's passport" });
  for (const name of ["Edit", "Delete"])
    expect(
      (within(dialog).getByRole("button", { name }) as HTMLButtonElement).matches(":disabled"),
    ).toBe(true);
  expect(within(dialog).getByRole("group", { name: "You're offline. This needs a connection." }));
  expect(
    screen.getByRole<HTMLButtonElement>("button", { name: "Add", hidden: true }).disabled,
  ).toBe(true);

  // Back online it reads the pod by itself, and everything can be changed again.
  await connection(true);
  await waitFor(() => expect(notice()).toBeNull());
  expect(sent.length).toBeGreaterThan(0);
  expect(within(dialog).getByRole("button", { name: "Edit" }).matches(":disabled")).toBe(false);
});

it("keeps what is on the screen when the connection goes and a reload of the cards fails", async () => {
  open();
  await card();
  await waitFor(() => expect(localStorage.getItem(KEY)).not.toBeNull());
  await connection(false);
  expect(notice()).not.toBeNull();
  const before = sent.length;
  await act(async () => pod.fetch(`${DEMO_ROOT}wallet/other.txt`, { method: "PUT", body: "x" }));
  await waitFor(() => expect(sent.length).toBeGreaterThan(before));
  await card();
  await connection(true);
  await waitFor(() => expect(notice()).toBeNull());
  await card();
});

it("forgets the cards when the pod says they may not be read", async () => {
  open().unmount();
  const first = open();
  await card();
  await waitFor(() => expect(localStorage.getItem(KEY)).not.toBeNull());
  first.unmount();
  cut = { status: 403 };
  open();
  expect((await screen.findByRole("alert")).textContent).toContain("private storage");
  expect(localStorage.getItem(KEY)).toBeNull();
  // The next time there is no signal, there is nothing to show and it says why.
  cleanup();
  await connection(false);
  open();
  expect((await screen.findByRole("alert")).textContent).toContain("aren't saved on this device");
  // With a connection it opens without being asked.
  await connection(true);
  await card();
});

it("doesn't take a failing request for a lost connection while the device is online", async () => {
  const first = open();
  await card();
  await waitFor(() => expect(localStorage.getItem(KEY)).not.toBeNull());
  first.unmount();
  cut = { error: new TypeError("Failed to fetch") };
  open();
  expect((await screen.findByRole("alert")).textContent).toContain("private storage");
  expect(localStorage.getItem(KEY)).not.toBeNull();
  // The device notices a little later that it has no connection.
  await connection(false);
  await card();
});

it("opens the copy while the sign-in can't be checked, and tries both again when asked", async () => {
  const first = open();
  await card();
  await waitFor(() => expect(localStorage.getItem(KEY)).not.toBeNull());
  first.unmount();
  cut = { error: new TypeError("Your sign-in hasn't been checked yet.") };
  const retry = vi.fn(async () => {});
  const view = open({ unverified: { checking: false, retry } });
  await card();
  expect(notice()?.textContent).toMatch(/^Couldn't reach your pod\./);
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(retry).toHaveBeenCalledOnce();
  await card();
  // The sign-in is fine now, but the pod still doesn't answer: the cards stay.
  await act(async () => view.use({}));
  await waitFor(() => expect(sent.length).toBeGreaterThan(0));
  await act(async () => {});
  await card();
  expect(notice()).not.toBeNull();
  cut = {};
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(notice()).toBeNull());
  await card();
});

it("saves nothing while Settings, Offline is off or still loading", async () => {
  settings.value = { ready: false, preferences: { offline: true } };
  const view = open();
  await card();
  expect(localStorage.getItem(KEY)).toBeNull();
  settings.value = { ready: true, preferences: { offline: true } };
  view.use({});
  await waitFor(() => expect(localStorage.getItem(KEY)).not.toBeNull());
  settings.value = { ready: true, preferences: { offline: false } };
  view.use(null);
  await waitFor(() => expect(localStorage.getItem(KEY)).toBeNull());
});

it("needs no copy for the demo, which works without a connection", async () => {
  session = { ...session, mode: "demo", fetch: pod.fetch, reset: async () => {} } as PodSession;
  await connection(false);
  open();
  await card();
  expect(localStorage.getItem(KEY)).toBeNull();
  expect(notice()).toBeNull();
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Add" }).disabled).toBe(false);
});

it("says that an attached file and a credential's check need a connection", async () => {
  const first = open();
  await card();
  await waitFor(() => expect(localStorage.getItem(KEY)).not.toBeNull());
  first.unmount();
  const copy = JSON.parse(localStorage.getItem(KEY) as string);
  const credential = copy.items.find((item: { credential?: string }) => item.credential);
  const withFile = copy.items.find((item: { credential?: string }) => !item.credential);
  withFile.file = `${DEMO_ROOT}wallet/files/scan`;
  localStorage.setItem(KEY, JSON.stringify(copy));
  await connection(false);
  sent = [];
  open();
  fireEvent.click(await card(withFile.name));
  expect(screen.getByRole("region", { name: "Attached file" }).textContent).toContain(
    "Opening it needs a connection",
  );
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  fireEvent.click(await card(credential.name));
  expect(screen.getByRole("region", { name: "Credential check" }).textContent).toContain(
    "Checking this credential needs a connection",
  );
  expect(sent).toEqual([]);
  // With a connection the check runs by itself.
  await connection(true);
  await waitFor(() =>
    expect(screen.getByRole("region", { name: "Credential check" }).textContent).not.toContain(
      "needs a connection",
    ),
  );
});
