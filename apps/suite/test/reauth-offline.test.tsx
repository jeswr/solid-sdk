// AUTHORED-BY Claude Opus 5.6
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, h, mount } from "./drive-ui-dom";

const alice = {
  id: "solid:alice",
  name: "Alice",
  kind: "solid",
  storageUrl: "https://pod.example/alice/",
};
const bob = { ...alice, id: "solid:bob", name: "Bob" };
const fixture = vi.hoisted(() => ({
  state: "offline" as "online" | "offline" | "reconnecting",
  listeners: new Set<() => void>(),
  accounts: {} as Record<string, unknown>,
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/home",
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../src/shell/session/accounts-provider", () => ({ useAccounts: () => fixture.accounts }));

import { SessionGuard } from "../src/shell/session/session-guard";
import { ConnectionContext } from "../src/shell/sync/connection-state";

const reauth = vi.fn(async () => {});
const reload = vi.fn();
const fetched = vi.fn<typeof fetch>();
const connection = {
  subscribe: (listener: () => void) => {
    fixture.listeners.add(listener);
    return () => fixture.listeners.delete(listener);
  },
  getSnapshot: () => fixture.state,
};
const tree = () =>
  h(ConnectionContext.Provider, { value: connection }, h(SessionGuard, null, h("p", null, "Page")));
const connect = (state: typeof fixture.state) =>
  act(() => {
    fixture.state = state;
    for (const listener of fixture.listeners) listener();
  });
const session = (status: string, active = alice) => {
  fixture.accounts = { status, active, accounts: [active], reauth, signOut: vi.fn() };
};
const title = () => document.querySelector("h2")?.textContent;
const press = (name: string) =>
  act(() =>
    [...document.querySelectorAll("button")].find((item) => item.textContent === name)?.click(),
  );

beforeEach(() => {
  fixture.state = "offline";
  vi.stubGlobal("location", { reload, origin: "https://localhost" });
  fetched.mockResolvedValue(new Response());
  vi.stubGlobal("fetch", fetched);
  window.fetch = fetched;
});
afterEach(() => {
  vi.clearAllMocks();
});

it("opens the account again once the storage answers, not as soon as there is a network", async () => {
  session("expired");
  const view = await mount(tree());
  expect(title()).toBe("You're offline");
  await connect("reconnecting");
  expect(title()).toBe("You're offline");
  expect(reload).not.toHaveBeenCalled();
  await connect("online");
  expect(reload).toHaveBeenCalledOnce();
  await view.unmount();
});

it("never reloads a page that was in use: its work is still there", async () => {
  session("ready");
  const view = await mount(tree());
  session("expired");
  await view.render(tree());
  expect(title()).toBe("You're offline");
  await press("Try again");
  expect(reauth).toHaveBeenCalledOnce();
  await connect("online");
  expect(title()).toMatch(/^Your session ended/);
  expect(reload).not.toHaveBeenCalled();
  // Another account, never usable on this page, may load it afresh.
  await connect("offline");
  session("expired", bob);
  await view.render(tree());
  await press("Try again");
  expect(reload).toHaveBeenCalledOnce();
  await view.unmount();
});

it("asks for a new sign-in when the session really ended", async () => {
  fixture.state = "online";
  session("expired");
  const view = await mount(tree());
  expect(title()).toMatch(/^Your session ended/);
  await press("Sign in again");
  expect(reauth).toHaveBeenCalledOnce();
  expect(reload).not.toHaveBeenCalled();
  await view.unmount();
});

it("waits for a storage that does not answer, although there is a network", async () => {
  fixture.state = "online";
  session("expired");
  fetched.mockRejectedValue(new TypeError("Failed to fetch"));
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  window.setTimeout = setTimeout as unknown as typeof window.setTimeout;
  window.clearTimeout = clearTimeout as unknown as typeof window.clearTimeout;
  const view = await mount(tree());
  expect(title()).toBe("Can't reach your storage");
  expect(fetched).toHaveBeenLastCalledWith(
    alice.storageUrl,
    expect.objectContaining({ credentials: "omit" }),
  );
  await act(() => vi.advanceTimersByTimeAsync(15_000));
  expect(reload).not.toHaveBeenCalled();
  fetched.mockResolvedValue(new Response());
  await act(() => vi.advanceTimersByTimeAsync(15_000));
  expect(reload).toHaveBeenCalledOnce();
  await view.unmount();
  vi.useRealTimers();
});
