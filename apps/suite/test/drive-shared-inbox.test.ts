// AUTHORED-BY Claude Opus 5.5
// DRV-12: Drive's Shared with me lists share notifications from the inbox, marks the unread
// ones, never requests an announced URL on its own, and opens it only as Drive's preview.
import type { InboxNotification } from "@jeswr/pod-access/notify";
import type { SharedItem } from "@jeswr/suite-sdk/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, deferred, h, key, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({
  client: { list: vi.fn(), stat: vi.fn(), createFolder: vi.fn() },
  push: vi.fn(),
  read: vi.fn(),
}));
vi.mock("../src/apps/drive/lib/client/client", async (original) => ({
  ...(await original<typeof import("../src/apps/drive/lib/client/client")>()),
  createSolidDriveClient: () => mocks.client,
}));
vi.mock("../src/apps/docs/lib/model/type-index", () => ({
  discoverProfileRegistrations: vi.fn(async () => []),
  ensureTypeRegistrations: vi.fn(),
}));
const blocked = vi.hoisted(() => new Set<string>());
vi.mock("../src/shell/notifications/blocked-senders", () => ({
  createBlockedSenders: () => async () => (webId: string) => blocked.has(webId),
}));
vi.mock("@jeswr/suite-sdk/shared", async (original) => ({
  ...(await original<object>()),
  readSharedInbox: (options: unknown) => mocks.read(options),
}));
vi.mock("@/lib/refs", async () => import("../src/lib/refs"));
vi.mock("next/navigation", () => ({
  useParams: () => ({ ref: "" }),
  usePathname: () => "/drive/shared",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: mocks.push, replace: vi.fn() }),
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

import { SharedView } from "../src/apps/drive/components/views";
import { foreignHrefFor, hrefFor } from "../src/apps/drive/lib/files/urls";
import { sharedRowTime, withInboxShares } from "../src/apps/drive/lib/sharing/inbox-rows";
import { DriveProvider } from "../src/apps/drive/state/drive-context";
import { type SharedInbox, useSharedInbox } from "../src/apps/drive/state/shared-inbox";
import { DriveUiProvider } from "../src/apps/drive/state/ui";
import { encodeRef } from "../src/lib/refs";

const ROOT = "https://pod.example/alice/";
const SENDER = "https://bob.example/pod/";
const listeners = new Set<(url: string) => void>();
const makeSession = (patch: Partial<PodSession> = {}): PodSession =>
  ({
    mode: "demo",
    webId: `${ROOT}profile/card#me`,
    storageUrl: ROOT,
    displayName: "Alice",
    fetch: vi.fn(),
    subscribe: (listener: (url: string) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    reset: vi.fn(),
    ...patch,
  }) as PodSession;
const session = makeSession();
const prefsKey = `suite.drive.prefs.${session.webId}`;
const announce = (object: string, published: string, content?: string): InboxNotification => ({
  url: `${ROOT}inbox/${encodeURIComponent(object)}`,
  type: "Announce",
  object,
  actor: "https://bob.example/pod/profile/card#me",
  summary: "Shared with you as Editor",
  published,
  ...(content ? { content } : {}),
});
const ok = (notifications: InboxNotification[]) => ({
  status: "ok",
  notifications,
  truncated: false,
  limit: 100,
});
const share = (url: string, patch: Partial<SharedItem> = {}): SharedItem => ({
  url,
  name: "Plan",
  app: "drive",
  kind: "file",
  source: "inbox",
  announced: true,
  ...patch,
});

beforeEach(() => {
  localStorage.clear();
  listeners.clear();
  mocks.client.list.mockResolvedValue([]);
  mocks.client.stat.mockImplementation(async (url: string) => ({
    url,
    name: "x",
    kind: url.endsWith("/") ? "folder" : "file",
  }));
  mocks.read.mockResolvedValue(ok([]));
});
afterEach(() => {
  vi.clearAllMocks();
});

describe("withInboxShares", () => {
  const opened = new Date("2026-12-01T10:00:00Z");
  it("keeps the name an item was shared under when it is opened", () => {
    // Opening records the file's name, and "Launch plan" used to turn into "launch.ttl".
    const row = (name: string) => ({ url: `${SENDER}launch.ttl`, name, kind: "file" as const });
    const shared = [share(`${SENDER}launch.ttl`, { name: "Launch plan" })];
    expect(withInboxShares([row("launch.ttl")], shared)[0]?.name).toBe("Launch plan");
    expect(withInboxShares([row("Its own title")], shared)[0]?.name).toBe("Its own title");
  });
  it("marks opened rows with their notification and adds the ones never opened", () => {
    const rows = withInboxShares(
      [
        { url: `${SENDER}a.txt`, name: "a.txt", kind: "file" as const, openedAt: opened },
        { url: `${SENDER}b.txt`, name: "b.txt", kind: "file" as const, openedAt: opened },
        { url: `${SENDER}c.txt`, name: "c.txt", kind: "file" as const, openedAt: opened },
      ],
      [
        // Opened after it was shared: read.
        share(`${SENDER}a.txt`, { sharedAt: "2026-11-30T10:00:00Z", role: "Editor" }),
        // Shared again after it was opened: unread.
        share(`${SENDER}b.txt`, { sharedAt: "2026-12-02T10:00:00Z" }),
        // A record that is not an inbox notification changes nothing.
        share(`${SENDER}c.txt`, { source: "opened" }),
        share(`${SENDER}new/`, { name: "Sender's title" }),
      ],
    );
    expect(rows).toEqual([
      expect.objectContaining({ url: `${SENDER}a.txt`, announced: true, role: "Editor" }),
      expect.objectContaining({ url: `${SENDER}b.txt`, announced: true, unread: true }),
      { url: `${SENDER}c.txt`, name: "c.txt", kind: "file", openedAt: opened },
      {
        url: `${SENDER}new/`,
        name: "Sender's title",
        kind: "folder",
        announced: true,
        unread: true,
      },
    ]);
    expect(rows[0]).not.toHaveProperty("unread");
    expect(rows[1]).toMatchObject({ sharedOn: new Date("2026-12-02T10:00:00Z") });
  });
  it("orders by the newest of opened and shared dates", () => {
    expect(sharedRowTime({})).toBe(0);
    expect(sharedRowTime({ openedAt: opened })).toBe(opened.getTime());
    expect(sharedRowTime({ openedAt: opened, sharedOn: new Date(opened.getTime() + 1) })).toBe(
      opened.getTime() + 1,
    );
  });
});

it("marks announced Drive links so the page keeps them preview-only", () => {
  const item = { url: `${SENDER}a.txt`, kind: "file" as const };
  expect(foreignHrefFor(item)).toBe(hrefFor(item));
  expect(foreignHrefFor({ ...item, announced: true })).toBe(`${hrefFor(item)}?from=announced`);
  // Whatever app it may belong to, Drive's page looks at it first.
  const deck = { url: `${SENDER}slides/a.ttl`, kind: "file" as const, app: "slides" as const };
  expect(foreignHrefFor({ ...deck, announced: true })).toBe(
    `${foreignHrefFor({ url: deck.url, kind: "file" })}?from=announced`,
  );
  expect(foreignHrefFor(deck)).toMatch(/^\/drive\/p\//);
});

describe("useSharedInbox", () => {
  let state: SharedInbox = {};
  /** The profile names the inbox, so a change to it has the inbox read again, after a moment. */
  const inboxChanged = () =>
    act(async () => {
      for (const listener of listeners) listener(`${ROOT}profile/card`);
      await vi.waitFor(() => expect(mocks.read).toHaveBeenCalledTimes(2));
    });
  function Probe({ value }: { value: PodSession }) {
    state = useSharedInbox(value);
    return null;
  }
  it("lists share notifications, skipping the user's own storage, and re-reads on change", async () => {
    mocks.read.mockResolvedValue(
      ok([announce(`${SENDER}a.txt`, "2026-12-01T10:00:00Z"), announce(`${ROOT}own.txt`, "")]),
    );
    const view = await mount(h(Probe, { value: makeSession() }));
    expect(state.items?.map((item) => item.url)).toEqual([`${SENDER}a.txt`]);
    expect(state.failure).toBeUndefined();
    expect(mocks.read).toHaveBeenCalledWith(
      expect.objectContaining({ webId: session.webId, storageUrl: ROOT }),
    );
    // Demo sessions never pass a separate public transport.
    expect(mocks.read.mock.calls[0]?.[0]).not.toHaveProperty("publicFetch");
    mocks.read.mockResolvedValue({ status: "none" });
    await inboxChanged();
    expect(state).toEqual({ items: [] });
    await view.unmount();
    expect(listeners.size).toBe(0);
  });
  it("reports a failed or rejected read with no rows", async () => {
    mocks.read.mockResolvedValue({ status: "failed", reason: "forbidden" });
    const view = await mount(h(Probe, { value: makeSession() }));
    expect(state).toEqual({ items: [], failure: "forbidden" });
    mocks.read.mockRejectedValue(new Error("offline"));
    await inboxChanged();
    expect(state).toEqual({ items: [], failure: "network" });
    await view.unmount();
  });
  // It used to read the inbox by itself, and listed them here although Shared with me did not.
  it("leaves out what people blocked in Chat shared", async () => {
    blocked.add("https://eve.example/#me");
    mocks.read.mockResolvedValue(
      ok([
        announce(`${SENDER}a.txt`, ""),
        { ...announce("https://eve.example/bait.txt", ""), actor: "https://eve.example/#me" },
      ]),
    );
    const solid = makeSession({ mode: "solid", publicFetch: vi.fn() } as Partial<PodSession>);
    const view = await mount(h(Probe, { value: solid }));
    expect(state.items?.map((item) => item.url)).toEqual([`${SENDER}a.txt`]);
    await view.unmount();
    blocked.clear();
  });
  it("passes a signed-in session's public transport, and drops a read that settles late", async () => {
    const publicFetch = vi.fn();
    const solid = makeSession({ mode: "solid", publicFetch } as Partial<PodSession>);
    const pending = deferred<unknown>();
    mocks.read.mockReturnValue(pending.promise);
    const view = await mount(h(Probe, { value: solid }));
    const [options] = mocks.read.mock.lastCall as [{ publicFetch: typeof fetch }];
    await options.publicFetch(SENDER);
    expect(publicFetch).toHaveBeenCalledWith(SENDER, expect.anything());
    expect(solid.fetch).not.toHaveBeenCalled();
    expect(state).toEqual({});
    // A new session hides the old session's state at once.
    const other = makeSession({ webId: "https://other.example/#me" });
    mocks.read.mockResolvedValue(ok([]));
    await view.render(h(Probe, { value: other }));
    await act(async () => pending.resolve(ok([announce(`${SENDER}late.txt`, "")])));
    expect(state).toEqual({ items: [] });
    await view.unmount();
  });
});

describe("SharedView", () => {
  const wrap = (child: ReturnType<typeof h>) =>
    h(DriveProvider, { session: makeSession(), children: h(DriveUiProvider, null, child) });
  it("lists inbox shares without requesting them, marks unread ones and opens a preview", async () => {
    localStorage.setItem(
      prefsKey,
      JSON.stringify({
        openedShared: [
          { url: `${SENDER}seen.txt`, openedAt: "2026-12-02T10:00:00Z" },
          { url: `${SENDER}pasted.txt`, openedAt: "2026-12-01T09:00:00Z" },
        ],
      }),
    );
    mocks.read.mockResolvedValue(
      ok([
        announce(`${SENDER}seen.txt`, "2026-12-01T10:00:00Z"),
        announce(`${SENDER}new.txt`, "2026-12-03T10:00:00Z", "Quarterly plan"),
      ]),
    );
    const view = await mount(wrap(h(SharedView)));
    const rows = [...view.host.querySelectorAll("tr[data-url]")];
    expect(rows.map((row) => row.getAttribute("data-url"))).toEqual([
      `${SENDER}new.txt`,
      `${SENDER}seen.txt`,
      `${SENDER}pasted.txt`,
    ]);
    // Only links the user opened themselves are requested on their own; a notification's never.
    expect(mocks.client.stat.mock.calls.map(([url]) => url)).toEqual([
      `${SENDER}seen.txt`,
      `${SENDER}pasted.txt`,
    ]);
    expect(rows[0]?.querySelector(".drv-unread")?.textContent).toBe("New");
    expect(rows[0]?.textContent).toContain("Quarterly plan");
    expect(rows[0]?.textContent).toContain("Editor");
    expect(rows[1]?.querySelector(".drv-unread")).toBeNull();
    expect(view.host.textContent).toContain("Shared on");
    expect(view.host.textContent).not.toContain("inbox couldn't be read");
    await key(rows[0] as Element, "Enter");
    expect(mocks.push).toHaveBeenCalledWith(
      `/drive/p/${encodeRef(`${SENDER}new.txt`)}?from=announced`,
    );
    await view.unmount();
  });
  it("keeps a stored announced item preview-only and says when the inbox can't be read", async () => {
    localStorage.setItem(
      prefsKey,
      JSON.stringify({
        openedShared: [
          { url: `${SENDER}doc.txt`, openedAt: "2026-12-02T10:00:00Z", announced: true },
        ],
      }),
    );
    mocks.read.mockResolvedValue({ status: "failed", reason: "network" });
    const view = await mount(wrap(h(SharedView)));
    expect(view.host.textContent).toContain("inbox couldn't be read");
    const row = view.host.querySelector("tr[data-url]") as Element;
    await key(row, "Enter");
    expect(mocks.push).toHaveBeenCalledWith(
      `/drive/p/${encodeRef(`${SENDER}doc.txt`)}?from=announced`,
    );
    await view.unmount();
  });
});
