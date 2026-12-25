// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// @vitest-environment jsdom
// Wallet as it opens at a till with no signal: the real page, provider and repository, over a pod
// in memory that can be cut off.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { type ReactNode, useSyncExternalStore } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WalletHome } from "@/apps/wallet/components/wallet-home";
import { ensureWalletSample } from "@/apps/wallet/demo/sample";
import { walletCacheKey } from "@/apps/wallet/state/offline-cache-key";
import { SILENCE_MS, WalletProvider } from "@/apps/wallet/state/wallet-context";
import { createDemoPod } from "@/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_NAME, DEMO_ROOT, DEMO_WEBID } from "@/lib/demo-pod/seed";
import { closeOpenCopies, hasOpenCopies } from "@/lib/session/open-copies";
import type { PodSession } from "@/lib/session/pod-session";
import { AccountsContext } from "@/shell/session/accounts-context";
import type { AccountsContextValue } from "@/shell/session/accounts-provider";

const settings = vi.hoisted(() => ({
  value: null as { ready: boolean; preferences: { offline: boolean } } | null,
  pause: 60_000,
}));
vi.mock("@/shell/sync/opening", async (original) => ({
  ...(await original<typeof import("@/shell/sync/opening")>()),
  reopenDelay: () => settings.pause,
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
let cut: { error?: Error; status?: number; only?: RegExp; hang?: boolean };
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
  settings.pause = 60_000;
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
      if (cut.only && !cut.only.test(request.url)) return pod.fetch(input, init);
      if (cut.hang) return new Promise(() => {});
      if (cut.error) throw cut.error;
      if (cut.status) return new Response(null, { status: cut.status });
      return pod.fetch(input, init);
    },
  };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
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
  const add = () =>
    screen
      .getAllByRole<HTMLButtonElement>("button", { name: "New card", hidden: true })
      .map(({ disabled }) => disabled);
  // The heading's, and the round one of a phone.
  expect(add()).toEqual([true, true]);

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
  expect(screen.getByRole("alert").textContent).toContain("You don't have access");
  expect(screen.getByRole("button", { name: "Try again" })).toBeDefined();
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

it("cannot replace the copy after sign-out catches a load or a delayed preference", async () => {
  const gate = Promise.withResolvers<void>();
  const send = session.fetch;
  session = {
    ...session,
    fetch: async (input, init) => {
      await gate.promise;
      return send(input, init);
    },
  };
  const view = open();
  await act(async () => {
    await closeOpenCopies(DEMO_WEBID);
    localStorage.removeItem(KEY);
    gate.resolve();
  });
  await card();
  expect(localStorage.getItem(KEY)).toBeNull();
  settings.value = { ready: true, preferences: { offline: false } };
  view.use(null);
  settings.value = { ready: true, preferences: { offline: true } };
  view.use(null);
  const first = sent.length;
  await act(async () =>
    pod.fetch(`${DEMO_ROOT}wallet/check.txt`, { method: "PUT", body: "updated" }),
  );
  await waitFor(() => expect(sent.length).toBeGreaterThan(first));
  await card();
  expect(localStorage.getItem(KEY)).toBeNull();
  view.unmount();
  expect(hasOpenCopies(DEMO_WEBID)).toBe(false);
});

/** Opens Wallet once, so that this device has a copy, and leaves it. */
async function keepCopy() {
  const first = open();
  await card();
  await waitFor(() => expect(localStorage.getItem(KEY)).not.toBeNull());
  first.unmount();
}
const unreachable = () => ({ error: new TypeError("Failed to fetch") });

// On a weak signal the device still says it is online. This used to blame the pod's permissions.
it("shows the copy, to look at, when nothing gets an answer, and keeps trying", async () => {
  await keepCopy();
  cut = unreachable();
  settings.pause = 20;
  open();
  await card();
  expect(notice()?.textContent).toMatch(/^Couldn't reach your pod\./);
  const adding = () =>
    screen.getAllByRole<HTMLButtonElement>("button", { name: "New card" })[0]?.disabled;
  expect(adding()).toBe(true);
  expect(screen.queryByRole("alert")).toBeNull();
  const tried = sent.length;
  await waitFor(() => expect(sent.length).toBeGreaterThan(tried));
  await card();
  // It opens by itself once the pod answers.
  cut = {};
  await waitFor(() => expect(notice()).toBeNull());
  expect(adding()).toBe(false);
});

it("shows the copy after a few seconds of silence, until the pod answers", async () => {
  await keepCopy();
  vi.useFakeTimers({ shouldAdvanceTime: true });
  cut = { hang: true };
  open();
  await act(async () => vi.advanceTimersByTimeAsync(SILENCE_MS - 1000));
  expect(screen.queryByRole("button", { name: "Alice's passport" })).toBeNull();
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  await card();
  expect(notice()?.textContent).toMatch(/^Couldn't reach your pod\./);
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await act(async () => vi.advanceTimersByTimeAsync(SILENCE_MS));
  await card();
  // Asked again, the pod refuses: that ends it, whatever is on the screen.
  cut = { status: 403 };
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect((await screen.findByRole("alert")).textContent).toContain("private storage");
  expect(localStorage.getItem(KEY)).toBeNull();
});

it("doesn't offer the copy when part of the pod answered, and doesn't blame permissions", async () => {
  await keepCopy();
  // What did answer may have been that the folder is shared.
  cut = { ...unreachable(), only: /files\// };
  open();
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("Couldn't reach your pod");
  expect(alert.textContent).not.toContain("private storage");
  expect(screen.queryByRole("button", { name: "Alice's passport" })).toBeNull();
  expect(localStorage.getItem(KEY)).not.toBeNull();
  // The device notices a little later that it has no connection.
  await connection(false);
  await card();
});

// A server in trouble used to take the cards off the screen and blame the pod's permissions.
it("keeps the cards on the screen while the pod only has errors", async () => {
  await keepCopy();
  await connection(false);
  open();
  await card();
  await act(async () => {
    onLine = true;
    cut = { status: 503 };
    window.dispatchEvent(new Event("online"));
  });
  await waitFor(() => expect(notice()?.textContent).toMatch(/^Couldn't reach your pod\./));
  await card();
  expect(screen.queryByRole("alert")).toBeNull();
  cut = {};
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(notice()).toBeNull());
  // The same for a reload of cards that came from the pod, which is then tried again.
  settings.pause = 20;
  cut = { status: 503 };
  await act(async () => pod.fetch(`${DEMO_ROOT}wallet/other.txt`, { method: "PUT", body: "x" }));
  await waitFor(() => expect(notice()).not.toBeNull());
  await card();
  cut = {};
  await waitFor(() => expect(notice()).toBeNull());
  // An answer that they may not be read still ends it.
  cut = { status: 403 };
  await act(async () => pod.fetch(`${DEMO_ROOT}wallet/other.txt`, { method: "PUT", body: "y" }));
  await screen.findByRole("alert");
  expect(screen.getByRole("alert").textContent).toContain("You don't have access");
  expect(screen.queryByRole("button", { name: "Alice's passport" })).toBeNull();
  expect(localStorage.getItem(KEY)).toBeNull();
});

it("opens the copy when the connection goes after a load that failed", async () => {
  await keepCopy();
  const { items } = JSON.parse(localStorage.getItem(KEY) as string);
  // Every folder checks out, and one card can't be read.
  cut = { status: 503, only: new RegExp(items[0].url) };
  open();
  await screen.findByRole("alert");
  await connection(false);
  await card();
  expect(notice()?.textContent).toMatch(/^You're offline\./);
});

// The shell throws this for a sign-in that has ended, also one a 401 told it about.
it("keeps the copy when the sign-in has ended", async () => {
  await keepCopy();
  // The privacy check says no more than "not proven" about it.
  cut = { error: new Error("Sign in to continue"), only: /\/wallet\// };
  open();
  await screen.findByRole("alert");
  expect(screen.queryByRole("button", { name: "Alice's passport" })).toBeNull();
  expect(localStorage.getItem(KEY)).not.toBeNull();
});

// It used to come back, in the list and in the copy, when Wallet was reopened before the delete landed.
it("leaves out a card whose delete is still on its way, and shows it again if that fails", async () => {
  const send = session.fetch;
  let finish = (_: Response) => {};
  session = {
    ...session,
    fetch: (input, init) =>
      new Request(input, init).method === "DELETE"
        ? new Promise((resolve) => (finish = resolve))
        : send(input, init),
  };
  const first = open();
  fireEvent.click(await card());
  fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
  first.unmount();
  localStorage.clear();
  open();
  await card("Travel insurance");
  expect(screen.queryByRole("button", { name: "Alice's passport" })).toBeNull();
  await waitFor(() => expect(localStorage.getItem(KEY)).not.toBeNull());
  expect(localStorage.getItem(KEY)).not.toContain("Alice's passport");
  await act(async () => finish(new Response(null, { status: 500 })));
  await card();
  await waitFor(() => expect(localStorage.getItem(KEY)).toContain("Alice's passport"));
});

it("calls cards in memory available only while open when the device copy has gone", async () => {
  const page = open();
  await card();
  await waitFor(() => expect(localStorage.getItem(KEY)).not.toBeNull());
  settings.value = { ready: true, preferences: { offline: false } };
  page.use(null);
  await waitFor(() => expect(localStorage.getItem(KEY)).toBeNull());
  await connection(false);
  await card();
  expect(notice()).toBeNull();
  expect(screen.getByText(/Keep Wallet open to see these cards/)).toBeTruthy();
  // Enabling copies again while offline can't have saved the displayed list.
  settings.value = { ready: true, preferences: { offline: true } };
  page.use(null);
  expect(notice()).toBeNull();
  expect(screen.getByText(/Keep Wallet open to see these cards/)).toBeTruthy();
  await connection(true);
  await waitFor(() => expect(localStorage.getItem(KEY)).not.toBeNull());
  await connection(false);
  expect(notice()).not.toBeNull();
});

it("says so when the cards can't be saved on this device", async () => {
  const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation((key) => {
    if (key === KEY) throw new DOMException("Full", "QuotaExceededError");
  });
  open();
  await card();
  await screen.findByText(/couldn't be saved on this device/);
  setItem.mockRestore();
  await act(async () => pod.fetch(`${DEMO_ROOT}wallet/other.txt`, { method: "PUT", body: "x" }));
  await waitFor(() => expect(screen.queryByText(/couldn't be saved on this device/)).toBeNull());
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

it("keeps a copy for the demo too, whose pod can't be reached offline either", async () => {
  session = { ...session, mode: "demo", reset: async () => {} } as PodSession;
  const first = open();
  await card();
  await waitFor(() => expect(localStorage.getItem(KEY)).not.toBeNull());
  first.unmount();
  await connection(false);
  open();
  await card();
  expect(notice()).not.toBeNull();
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

it("still opens the card when the browser blocks access to IndexedDB itself", async () => {
  const first = open();
  await card();
  await waitFor(() => expect(localStorage.getItem(KEY)).not.toBeNull());
  first.unmount();
  const copy = JSON.parse(localStorage.getItem(KEY) as string);
  const withFile = copy.items.find((item: { credential?: string }) => !item.credential);
  withFile.file = `${DEMO_ROOT}wallet/files/front`;
  localStorage.setItem(KEY, JSON.stringify(copy));
  await connection(false);
  sent = [];
  open();
  const target = await card(withFile.name);
  vi.stubGlobal("indexedDB", undefined);
  try {
    Object.defineProperty(globalThis, "indexedDB", {
      configurable: true,
      get() {
        throw new DOMException("Storage is blocked", "SecurityError");
      },
    });
    fireEvent.click(target);
    expect((await screen.findByRole("region", { name: "Attached file" })).textContent).toContain(
      "Opening it needs a connection",
    );
    expect(sent).toEqual([]);
  } finally {
    vi.unstubAllGlobals();
  }
});
