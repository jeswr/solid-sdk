// AUTHORED-BY Codex GPT-6.1-Sol
import { createRequire } from "node:module";
import { createInboxReader, type InboxNotification } from "@jeswr/pod-access/notify";
import { buildDigest } from "@jeswr/suite-sdk/digest";
import { CapabilityProvider } from "@jeswr/suite-ui/sync";
import { act, useEffect, useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { saveBlocked } from "../src/apps/chat/lib/model";
import { ChatLocalState } from "../src/apps/chat/state/local-state";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { SuiteNotification } from "../src/shell/lib/notifications-model";
import {
  defaultPreferences,
  mergePreferences,
  preferencesKey,
} from "../src/shell/lib/settings-preferences";
import { seedDigestNotifications } from "../src/shell/notifications/demo-digest";
import { storyNotifications } from "../src/shell/notifications/demo-story";
import { showDesktopNotification } from "../src/shell/notifications/desktop";
import { readDigest, saveDigest } from "../src/shell/notifications/digest-store";
import { addLocalNotification } from "../src/shell/notifications/local-store";
import { createPodNotificationSource } from "../src/shell/notifications/pod-source";
import { NotificationsProvider, useNotifications } from "../src/shell/notifications/provider";
import { createAccessRequestSource } from "../src/shell/notifications/request-source";
import type { AccountsContextValue } from "../src/shell/session/accounts-provider";
import type { SessionStatus, SuiteAccount } from "../src/shell/session/types";
import { deferred, h } from "./drive-ui-dom";

const requireUi = createRequire(
  new URL("../../../packages/suite-ui/package.json", import.meta.url),
);
const { cleanup, fireEvent, render, screen, waitFor } = requireUi(
  "@testing-library/react",
) as typeof import("../../../packages/suite-ui/node_modules/@testing-library/react");
const accounts = vi.hoisted(() => ({ current: {} as AccountsContextValue }));
vi.mock("../src/shell/session/accounts-provider", () => ({ useAccounts: () => accounts.current }));
vi.mock("../src/shell/notifications/desktop", async (original) => ({
  ...(await original<typeof import("../src/shell/notifications/desktop")>()),
  showDesktopNotification: vi.fn(async () => {}),
}));
vi.mock("@jeswr/pod-access/notify", async (original) => ({
  ...(await original<typeof import("@jeswr/pod-access/notify")>()),
  createInboxReader: vi.fn(),
}));
vi.mock("../src/shell/notifications/pod-source", async (original) => {
  const actual = await original<typeof import("../src/shell/notifications/pod-source")>();
  return { ...actual, createPodNotificationSource: vi.fn(actual.createPodNotificationSource) };
});

vi.mock("../src/shell/notifications/request-source", async (original) => ({
  ...(await original<typeof import("../src/shell/notifications/request-source")>()),
  createAccessRequestSource: vi.fn(() => ({ id: "requests-fixture", list: async () => [] })),
}));

const live = vi.hoisted(() => ({ watch: vi.fn() }));
vi.mock("../src/lib/live-watch", async (original) => ({
  ...(await original<typeof import("../src/lib/live-watch")>()),
  watchLive: live.watch,
}));

// Agent reader behavior is covered independently; these tests isolate the inbox/session seam.
vi.mock("../src/shell/notifications/agent-source", () => ({
  createAgentNotificationSource: () => ({ id: "agent-fixture", list: async () => [] }),
}));

const alice: SuiteAccount = {
  id: "pod-notifications-alice",
  webId: "https://alice.example/profile#me",
  storageUrl: "https://alice.example/",
  name: "Alice",
  kind: "solid",
};
const bob: SuiteAccount = {
  ...alice,
  id: "pod-notifications-bob",
  webId: "https://bob.example/profile#me",
  name: "Bob",
};
const notification = (owner: string): InboxNotification => ({
  url: `https://inbox.example/${encodeURIComponent(owner)}/one`,
  type: "Announce",
  summary: `Shared with you as ${owner}`,
});
const readers: { list: ReturnType<typeof vi.fn<ReturnType<typeof createInboxReader>["list"]>> }[] =
  [];
const demoItems = [...storyNotifications(), ...seedDigestNotifications(new Date())];
const demoUnread = demoItems.filter((item) => !item.read).length;
let actions: ReturnType<typeof useNotifications>;
let mounts: number;
const renders: string[][] = [];
function Consumer() {
  actions = useNotifications();
  const [draft, setDraft] = useState("");
  useEffect(() => {
    mounts++;
  }, []);
  renders.push(actions.items.map((item) => item.id));
  return h(
    "main",
    null,
    h("p", { "data-testid": "items" }, actions.items.map((item) => item.title).join(", ")),
    h("p", { "data-testid": "error" }, actions.error),
    h("input", {
      "aria-label": "Unsaved draft",
      value: draft,
      onChange: (event) => setDraft(event.currentTarget.value),
    }),
  );
}
const tree = () => h(NotificationsProvider, { children: h(Consumer) });
const created = (index: number) =>
  vi.mocked(createPodNotificationSource).mock.results[index]?.value as ReturnType<
    typeof createPodNotificationSource
  >;
const fencedFetch = (index: number) => {
  const options = vi.mocked(createPodNotificationSource).mock.calls[index]?.[0];
  if (!options) throw new Error("Expected a pod source");
  return options.fetch;
};

beforeEach(() => {
  vi.clearAllMocks();
  live.watch.mockImplementation(() => () => {});
  readers.length = 0;
  renders.length = 0;
  mounts = 0;
  vi.stubGlobal("indexedDB", undefined);
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
  localStorage.clear();
  accounts.current = {
    active: alice,
    status: "ready",
    isActiveAccount: vi.fn(
      (id: string) => accounts.current.active?.id === id && accounts.current.status === "ready",
    ),
    fetch: vi.fn().mockResolvedValue(new Response()),
  } as unknown as AccountsContextValue;
  vi.mocked(createInboxReader).mockImplementation(() => {
    const list = vi
      .fn<ReturnType<typeof createInboxReader>["list"]>()
      .mockImplementation(async (owner, options) => {
        options?.signal?.throwIfAborted();
        return [notification(owner)];
      });
    readers.push({ list });
    return { inbox: async (webId) => webId, list, listPage: vi.fn() };
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("does not advance a digest while expired or before its fresh pod listing, then includes older arrivals", async () => {
  const account = { ...alice, id: "pod-notifications-digest" };
  vi.useFakeTimers({ toFake: ["Date"] });
  const first = new Date("2026-11-11T12:15Z");
  vi.setSystemTime(first);
  const original = saveDigest(account.id, buildDigest([], { since: 0, now: first.getTime() }));
  localStorage.setItem(
    preferencesKey(account.id),
    JSON.stringify(
      mergePreferences(defaultPreferences, { summary: { mode: "hourly" }, desktop: true }),
    ),
  );
  await addLocalNotification(account.id, {
    id: "local-before-pod",
    kind: "task",
    title: "Local item",
    createdAt: first,
    read: false,
  });
  accounts.current = { ...accounts.current, active: account, status: "expired" };
  const view = render(tree());
  await act(async () => {});
  vi.setSystemTime(new Date("2026-11-11T13:00Z"));
  await act(async () => window.dispatchEvent(new Event("focus")));
  expect(readDigest(account.id)).toEqual(original);
  expect(createPodNotificationSource).not.toHaveBeenCalled();
  expect(showDesktopNotification).not.toHaveBeenCalled();
  const pending = deferred<InboxNotification[]>();
  vi.mocked(createInboxReader).mockReturnValue({
    inbox: async (id) => id,
    list: vi.fn(() => pending.promise),
    listPage: vi.fn(),
  });
  accounts.current = { ...accounts.current, status: "ready" };
  view.rerender(tree());
  await act(async () => {});
  expect(createPodNotificationSource).toHaveBeenCalledOnce();
  expect(readDigest(account.id)).toEqual(original);
  await act(async () =>
    pending.resolve([{ ...notification(alice.webId), published: "2026-11-11T12:00:00Z" }]),
  );
  expect(readDigest(account.id)?.digestedIds).toContain(notification(alice.webId).url);
  expect(readDigest(account.id)?.count).toBe(2);
  expect(readDigest(account.id)?.now).toBe(new Date("2026-11-11T13:00Z").getTime());
  expect(showDesktopNotification).toHaveBeenCalledOnce();
});

it("adds a ready real account's inbox using its fenced authenticated fetch and keeps read state local", async () => {
  render(tree());
  await screen.findByText(`Shared with you as ${alice.webId}`);
  expect(createPodNotificationSource).toHaveBeenCalledOnce();
  expect(createPodNotificationSource).toHaveBeenCalledWith({
    webId: alice.webId,
    storageUrl: alice.storageUrl,
    fetch: expect.any(Function),
    blocked: expect.any(Function),
    requestsElsewhere: true,
  });
  const fetch = fencedFetch(0);
  expect(fetch).not.toBe(accounts.current.fetch);
  const request = { method: "GET", signal: new AbortController().signal };
  await fetch(alice.webId, request);
  expect(accounts.current.fetch).toHaveBeenCalledExactlyOnceWith(alice.webId, request);
  const item = actions.items[0];
  if (!item) throw new Error("Expected an inbox notification");
  await act(async () => {
    await actions.markRead(item.id);
    await actions.refresh();
  });
  expect(actions.unread).toBe(0);
  expect(actions.items[0]?.read).toBe(true);
});

it("fences a live session change before React has rerendered", async () => {
  render(tree());
  await screen.findByText(`Shared with you as ${alice.webId}`);
  vi.mocked(accounts.current.isActiveAccount).mockReturnValue(false);
  await expect(fencedFetch(0)(alice.webId)).rejects.toThrow("Sign in to read notifications");
  expect(accounts.current.fetch).not.toHaveBeenCalled();
});

it("disposes on switch/sign-out, drops items synchronously, and ignores late source results", async () => {
  const view = render(tree());
  await screen.findByText(`Shared with you as ${alice.webId}`);
  const old = created(0);
  const dispose = vi.spyOn(old, "dispose");
  const fetch = fencedFetch(0);
  const late = deferred<InboxNotification[]>();
  readers[0]?.list.mockReturnValueOnce(late.promise);
  let refresh!: Promise<boolean>;
  await act(async () => {
    refresh = actions.refresh();
  });
  const oldSignal = readers[0]?.list.mock.calls.at(-1)?.[1]?.signal;
  accounts.current = { ...accounts.current, active: bob };
  const switchStart = renders.length;
  view.rerender(tree());
  expect(
    renders.slice(switchStart).every((ids) => !ids.includes(notification(alice.webId).url)),
  ).toBe(true);
  expect(dispose).toHaveBeenCalledOnce();
  expect(oldSignal?.aborted).toBe(true);
  await expect(fetch(alice.webId)).rejects.toThrow("Sign in to read notifications");
  await act(async () => {
    late.resolve([notification(alice.webId)]);
    await refresh;
  });
  await screen.findByText(`Shared with you as ${bob.webId}`);
  expect(screen.queryByText(`Shared with you as ${alice.webId}`)).toBeNull();
  const bobDispose = vi.spyOn(created(1), "dispose");
  accounts.current = { ...accounts.current, active: null, status: "signed-out" };
  view.rerender(tree());
  expect(screen.getByTestId("items").textContent).toBe("");
  expect(bobDispose).toHaveBeenCalledOnce();
  await expect(fencedFetch(1)(bob.webId)).rejects.toThrow("Sign in to read notifications");
  await expect(old.list(new AbortController().signal)).rejects.toMatchObject({
    name: "AbortError",
  });
});

it("rejects a response from an expired session even if fetch ignores abort, and never revives that fetch", async () => {
  const view = render(tree());
  await screen.findByText(`Shared with you as ${alice.webId}`);
  const oldFetch = fencedFetch(0);
  const late = deferred<Response>();
  vi.mocked(accounts.current.fetch).mockReturnValueOnce(late.promise);
  const pending = oldFetch(alice.webId);
  const rejected = expect(pending).rejects.toThrow("Sign in to read notifications");
  accounts.current = { ...accounts.current, status: "expired" };
  view.rerender(tree());
  expect(screen.getByTestId("items").textContent).toBe("");
  late.resolve(new Response());
  await rejected;
  accounts.current = { ...accounts.current, status: "ready" };
  view.rerender(tree());
  await screen.findByText(`Shared with you as ${alice.webId}`);
  await expect(oldFetch(alice.webId)).rejects.toThrow("Sign in to read notifications");
  expect(createPodNotificationSource).toHaveBeenCalledTimes(2);
});

it("rebuilds for a changed WebID on the same account id", async () => {
  const view = render(tree());
  await screen.findByText(`Shared with you as ${alice.webId}`);
  const dispose = vi.spyOn(created(0), "dispose");
  accounts.current = { ...accounts.current, active: { ...alice, webId: bob.webId } };
  view.rerender(tree());
  expect(screen.queryByText(`Shared with you as ${alice.webId}`)).toBeNull();
  await screen.findByText(`Shared with you as ${bob.webId}`);
  expect(dispose).toHaveBeenCalledOnce();
  expect(createPodNotificationSource).toHaveBeenLastCalledWith({
    webId: bob.webId,
    storageUrl: alice.storageUrl,
    fetch: expect.any(Function),
    blocked: expect.any(Function),
    requestsElsewhere: true,
  });
});

it("keeps children mounted and preserves unsaved state across session status changes", async () => {
  const view = render(tree());
  await screen.findByText(`Shared with you as ${alice.webId}`);
  fireEvent.change(screen.getByRole("textbox", { name: "Unsaved draft" }), {
    target: { value: "Unsaved text" },
  });
  for (const status of ["expired", "loading", "ready"] as const) {
    accounts.current = { ...accounts.current, status };
    view.rerender(tree());
    expect(mounts).toBe(1);
    expect((screen.getByRole("textbox", { name: "Unsaved draft" }) as HTMLInputElement).value).toBe(
      "Unsaved text",
    );
  }
  await screen.findByText(`Shared with you as ${alice.webId}`);
  expect(mounts).toBe(1);
});

it.each([
  "loading",
  "expired",
  "signed-out",
] satisfies SessionStatus[])("doesn't read a real pod while %s", async (status) => {
  accounts.current = { ...accounts.current, status };
  render(tree());
  await act(async () => {});
  expect(createPodNotificationSource).not.toHaveBeenCalled();
  expect(accounts.current.fetch).not.toHaveBeenCalled();
  expect(actions.items).toEqual([]);
});

it("doesn't create a pod source without a WebID", async () => {
  accounts.current = { ...accounts.current, active: { ...alice, webId: "" } };
  render(tree());
  await act(async () => {});
  expect(createPodNotificationSource).not.toHaveBeenCalled();
});

it("keeps demo notifications and agent digest examples without reading a pod", async () => {
  accounts.current = {
    ...accounts.current,
    active: { ...alice, id: "pod-notifications-demo", kind: "demo" },
  };
  render(tree());
  await waitFor(() => expect(actions.items).toHaveLength(demoItems.length));
  expect(actions.unread).toBe(demoUnread);
  // A request is reviewed on its own page, as on a real pod, not in the tray.
  const request = actions.items.find((item) => item.id === "demo-request");
  expect(request?.request).toBeUndefined();
  expect(request?.href).toMatch(/^\/permissions\/requests\?request=/);
  expect(createPodNotificationSource).not.toHaveBeenCalled();
  expect(accounts.current.fetch).not.toHaveBeenCalled();
});

it.each([
  "solid",
  "demo",
] as const)("persists individual and all read flags when a %s notification session is recreated", async (kind) => {
  accounts.current = { ...accounts.current, active: { ...alice, kind } };
  let view = render(tree());
  await waitFor(() => expect(actions.unread).toBe(kind === "demo" ? demoUnread : 1));
  const item = actions.items[0];
  if (!item) throw new Error("Expected a notification");
  const id = item.id;
  await act(async () => {
    await actions.markRead(id);
    // Reconcile the source acknowledgement before recreating the controller.
    await actions.refresh();
  });
  view.unmount();
  view = render(tree());
  await waitFor(() => expect(actions.items.some((item) => item.id === id)).toBe(true));
  expect(actions.items.find((item) => item.id === id)?.read).toBe(true);
  expect(actions.unread).toBe(kind === "demo" ? demoUnread - 1 : 0);
  await act(async () => {
    await actions.markAllRead();
    await actions.refresh();
  });
  view.unmount();
  render(tree());
  await waitFor(() => expect(actions.items).toHaveLength(kind === "demo" ? demoItems.length : 1));
  expect(actions.unread).toBe(0);
  expect(actions.items.every((item) => item.read)).toBe(true);
  expect(accounts.current.fetch).not.toHaveBeenCalled();
});

it("keeps local notifications available when the pod source fails", async () => {
  const local: SuiteNotification = {
    id: "local-pod-failure",
    kind: "storage",
    title: "Local storage update",
    createdAt: new Date(),
    read: false,
  };
  await addLocalNotification(alice.id, local);
  vi.mocked(createInboxReader).mockReturnValue({
    inbox: async () => {
      throw new Error("Pod offline");
    },
    list: vi.fn(),
    listPage: vi.fn(),
  });
  render(tree());
  await screen.findByText(local.title);
  expect(screen.getByTestId("error").textContent).toBe(
    "Couldn't load all notifications. Try again.",
  );
});

it("reads access requests with a credential-free fetch for profiles outside the storage (sst-cfb6)", async () => {
  render(
    h(CapabilityProvider, {
      capabilities: { accessRequests: true },
      children: tree(),
    }),
  );
  await waitFor(() => expect(createAccessRequestSource).toHaveBeenCalled());
  const options = vi.mocked(createAccessRequestSource).mock.calls.at(-1)?.[0];
  expect(options).toMatchObject({ webId: alice.webId, storageUrl: alice.storageUrl });
  const network = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response());
  await options?.publicFetch?.("https://profiles.example/owner", { method: "GET" });
  expect(network).toHaveBeenCalledExactlyOnceWith("https://profiles.example/owner", {
    method: "GET",
    cache: "no-cache",
    credentials: "omit",
  });
  expect(options?.publicFetch).not.toBe(options?.fetch);
});

it("leaves out what a person blocked in Chat sends, as soon as they are blocked or unblocked", async () => {
  const mallory = "https://mallory.example/card#me";
  const pod = createDemoPod({ root: alice.storageUrl });
  const change = (part: { block?: string[]; unblock?: string }) =>
    saveBlocked(pod.fetch, alice.storageUrl, alice.webId, {
      block: [],
      at: new Date(),
      secure: async () => {},
      ...part,
    });
  const active = { ...alice, id: "pod-notifications-blocking" };
  accounts.current = { ...accounts.current, active, fetch: vi.fn(pod.fetch) };
  vi.mocked(createInboxReader).mockImplementation(() => ({
    inbox: async (webId) => webId,
    list: async () => [
      { ...notification("Editor"), url: "https://inbox.example/1", actor: mallory },
      { ...notification("Viewer"), url: "https://inbox.example/2", actor: bob.webId },
    ],
    listPage: vi.fn(),
  }));
  render(tree());
  await screen.findByText("Shared with you as Editor, Shared with you as Viewer");
  expect(actions.unread).toBe(2);
  // Chat keeps the person on this device at once, and the pod's list follows.
  const local = new ChatLocalState(alice.webId);
  act(() => local.setBlockedHere(alice.storageUrl, [mallory]));
  await screen.findByText("Shared with you as Viewer");
  expect(actions.unread).toBe(1);
  await change({ block: [mallory] });
  act(() => local.setBlockedHere(alice.storageUrl, []));
  await act(() => new Promise((resolve) => setTimeout(resolve, 400)));
  expect(screen.getByTestId("items").textContent).toBe("Shared with you as Viewer");
  await change({ unblock: mallory });
  act(() => local.setBlocked(alice.storageUrl, []));
  await screen.findByText("Shared with you as Editor, Shared with you as Viewer");
  // The inbox is only ever read.
  const writes = vi
    .mocked(accounts.current.fetch)
    .mock.calls.filter(([, init]) => init?.method && init.method !== "GET");
  expect(writes).toEqual([]);
});

// AUTHORED-BY Claude Opus 5.6
const withCaps = (capabilities: { liveUpdates?: boolean }) =>
  h(CapabilityProvider, { capabilities, children: tree() });
it("listens to the inbox by default, and to one account at a time (sst-51df)", async () => {
  const stops: ReturnType<typeof vi.fn>[] = [];
  live.watch.mockImplementation(() => {
    const stop = vi.fn();
    stops.push(stop);
    return stop;
  });
  // No capability is set, as in production.
  const view = render(tree());
  await screen.findByText(`Shared with you as ${alice.webId}`);
  expect(live.watch.mock.calls.at(-1)?.[0]).toMatchObject({ storageUrl: alice.storageUrl });
  const listed = readers[0]?.list.mock.calls.length ?? 0;
  // News is read at once, long before the next check.
  await act(async () => live.watch.mock.calls.at(-1)?.[0].onChange());
  expect(readers[0]?.list.mock.calls.length).toBeGreaterThan(listed);
  const watched = live.watch.mock.calls.length;
  accounts.current = {
    ...accounts.current,
    active: { ...bob, storageUrl: "https://bob.example/" },
  };
  view.rerender(tree());
  await screen.findByText(`Shared with you as ${bob.webId}`);
  for (const stop of stops.slice(0, watched)) expect(stop).toHaveBeenCalledOnce();
  expect(live.watch.mock.calls.at(-1)?.[0]).toMatchObject({ storageUrl: "https://bob.example/" });
  const before = live.watch.mock.calls.length;
  accounts.current = { ...accounts.current, active: null, status: "signed-out" as never };
  view.rerender(tree());
  await act(async () => {});
  for (const stop of stops) expect(stop).toHaveBeenCalledOnce();
  expect(live.watch.mock.calls).toHaveLength(before);
});
it("doesn't listen when live updates are turned off, and still reads the inbox", async () => {
  render(withCaps({ liveUpdates: false }));
  await screen.findByText(`Shared with you as ${alice.webId}`);
  expect(live.watch).not.toHaveBeenCalled();
});
