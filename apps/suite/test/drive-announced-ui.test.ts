// AUTHORED-BY Claude Sonnet 5.5
// AUTHORED-BY Claude Opus 5.5
// An item that arrived as an inbox announcement stays preview-only once opened, and Drive's
// Shared view never requests an announced URL on its own.
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { encodeRef } from "../src/lib/refs";
import type { PodSession } from "../src/lib/session/pod-session";
import { h, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({
  client: { list: vi.fn(), stat: vi.fn(), createFolder: vi.fn() },
  inbox: { items: [] as unknown[] },
  push: vi.fn(),
}));
vi.mock("../src/apps/drive/state/shared-inbox", () => ({ useSharedInbox: () => mocks.inbox }));
vi.mock("../src/apps/drive/lib/client/client", async (original) => ({
  ...(await original<typeof import("../src/apps/drive/lib/client/client")>()),
  createSolidDriveClient: () => mocks.client,
}));
vi.mock("../src/apps/docs/lib/model/type-index", () => ({
  discoverProfileRegistrations: vi.fn(async () => []),
  ensureTypeRegistrations: vi.fn(),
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

import { FolderView, SharedView } from "../src/apps/drive/components/views";
import { DriveProvider } from "../src/apps/drive/state/drive-context";
import { DriveUiProvider } from "../src/apps/drive/state/ui";

const ROOT = "https://pod.example/alice/";
const SENDER = "https://bob.example/pod/";
const session: PodSession = {
  mode: "demo",
  webId: `${ROOT}profile/card#me`,
  storageUrl: ROOT,
  displayName: "Alice",
  fetch: vi.fn(),
  subscribe: () => () => {},
  reset: vi.fn(),
};
const prefsKey = `suite.drive.prefs.${session.webId}`;
const wrap = (child: ReturnType<typeof h>) =>
  h(DriveProvider, { session, children: h(DriveUiProvider, null, child) });
const stored = (): { url: string; announced?: boolean }[] =>
  JSON.parse(localStorage.getItem(prefsKey) ?? '{"openedShared":[]}').openedShared;

beforeEach(() => {
  localStorage.clear();
  mocks.client.list.mockResolvedValue([]);
  mocks.client.stat.mockImplementation(async (url: string) => ({
    url,
    name: "x",
    kind: url.endsWith("/") ? "folder" : "file",
  }));
});
afterEach(() => {
  vi.stubGlobal("location", undefined);
  vi.clearAllMocks();
});

async function open(url: string, search: string) {
  vi.stubGlobal("location", { search });
  const view = await mount(wrap(h(FolderView, { url })));
  await view.unmount();
}

it("records the announcement on the opened entry when the preview came from an announced row", async () => {
  await open(`${SENDER}shared/`, "?from=announced");
  expect(stored()).toEqual([expect.objectContaining({ url: `${SENDER}shared/`, announced: true })]);
});

it("does not mark an open that did not come from an announcement", async () => {
  await open(`${SENDER}shared/`, "");
  expect(stored()[0]).not.toHaveProperty("announced");
});

it("keeps the announcement when the same URL is opened again without the marker", async () => {
  await open(`${SENDER}shared/`, "?from=announced");
  await open(`${SENDER}shared/`, "");
  expect(stored()).toHaveLength(1);
  expect(stored()[0]).toMatchObject({ announced: true });
});

it("the Shared view requests an opened URL on its own only if it was not announced", async () => {
  localStorage.setItem(
    prefsKey,
    JSON.stringify({
      openedShared: [
        { url: `${SENDER}announced.txt`, openedAt: "2026-10-28T10:00:00Z", announced: true },
        { url: `${SENDER}announced-old.txt`, openedAt: "2026-10-27T10:00:00Z", announced: true },
        { url: `${SENDER}announced-old.txt`, openedAt: "2026-10-28T10:00:00Z" },
        { url: `${SENDER}pasted.txt`, openedAt: "2026-10-26T10:00:00Z" },
      ],
    }),
  );
  const view = await mount(wrap(h(SharedView)));
  const requested = mocks.client.stat.mock.calls.map(([url]) => url);
  expect(requested).toEqual([`${SENDER}pasted.txt`]);
  // The announced rows are still listed, from the stored metadata.
  expect(view.host.querySelectorAll("[data-url]")).toHaveLength(3);
  await view.unmount();
});

it.each([
  true,
  false,
])("opens another person's presentation through Drive's page (announced: %s)", async (announced) => {
  const url = `${SENDER}slides/plan.ttl`;
  localStorage.setItem(
    prefsKey,
    JSON.stringify({
      openedShared: [
        {
          url,
          name: "Plan",
          openedAt: "2026-10-28T10:00:00Z",
          ...(announced ? { announced } : {}),
        },
      ],
    }),
  );
  const view = await mount(wrap(h(SharedView)));
  const row = view.host.querySelector<HTMLElement>(`[data-url="${url}"]`);
  // It keeps the name it was opened under, with the icon of Slides.
  expect(row?.textContent).toContain("Plan");
  expect(row?.querySelector(".drv-app-icon")).not.toBeNull();
  await act(async () => row?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
  expect(mocks.push).toHaveBeenCalledExactlyOnceWith(
    `/drive/p/${encodeRef(url)}${announced ? "?from=announced" : ""}`,
  );
  await view.unmount();
});

it("an announced row never opened shows the sender's host without owner discovery (sst-a2d0)", async () => {
  // A pod no other test in this file touches: on a loaded CI shard an earlier test's settling
  // capability probe can still reach its own sender's root after that test has unmounted.
  const sender = "https://carol.example/pod/";
  mocks.inbox = {
    items: [
      {
        url: `${sender}launch.ttl`,
        name: "Launch plan",
        app: "docs",
        kind: "document",
        sharedBy: `${sender}profile#me`,
        role: "Editor",
        source: "inbox",
        announced: true,
      },
    ],
  };
  const fetch = vi.spyOn(globalThis, "fetch");
  try {
    const view = await mount(wrap(h(SharedView)));
    const row = view.host.querySelector(`[data-url="${sender}launch.ttl"]`);
    expect(row?.textContent).toContain("carol.example");
    expect(row?.textContent).toContain("Editor");
    // Nothing reaches the sender's pod (the item, or its folder for owner lookup).
    expect(
      fetch.mock.calls.map(([url]) => String(url)).filter((url) => url.startsWith(sender)),
    ).toEqual([]);
    expect(mocks.client.stat).not.toHaveBeenCalled();
    await view.unmount();
  } finally {
    fetch.mockRestore();
    mocks.inbox = { items: [] };
  }
});

it("an announced row opened before still shows the sender's host without owner discovery (security L4)", async () => {
  // Its own pod, as above: earlier tests open Bob's, and their requests can arrive late.
  const sender = "https://dave.example/pod/";
  localStorage.setItem(
    prefsKey,
    JSON.stringify({
      openedShared: [
        { url: `${sender}opened.txt`, openedAt: "2026-10-28T10:00:00Z", announced: true },
      ],
    }),
  );
  const fetch = vi.spyOn(globalThis, "fetch");
  try {
    const view = await mount(wrap(h(SharedView)));
    const row = view.host.querySelector(`[data-url="${sender}opened.txt"]`);
    expect(row?.textContent).toContain("dave.example");
    // Nothing reaches the sender's pod (the item, or its folder for owner lookup).
    expect(
      fetch.mock.calls.map(([url]) => String(url)).filter((url) => url.startsWith(sender)),
    ).toEqual([]);
    expect(mocks.client.stat).not.toHaveBeenCalled();
    await view.unmount();
  } finally {
    fetch.mockRestore();
  }
});

// The rows could be there before My Drive was known. The trail then came in above them and pushed
// them down, so a press meant for one item landed on another.
it("keeps room above a folder's items for the trail until My Drive is known", async () => {
  mocks.client.list.mockResolvedValue([
    { url: `${ROOT}drive/Trip/a.txt`, name: "a.txt", kind: "file" },
  ]);
  let found = () => {};
  const root = new Promise<undefined>((resolve) => {
    found = () => resolve(undefined);
  });
  mocks.client.stat.mockImplementation(async (url: string) => {
    await root;
    return { url, name: "x", kind: "folder" };
  });
  mocks.client.createFolder.mockImplementation(() => root);
  const view = await mount(wrap(h(FolderView, { url: `${ROOT}drive/Trip/` })));
  const trail = () => view.host.querySelector(".drv-crumbs");
  await vi.waitFor(() => expect(view.host.querySelector("[data-url]")).not.toBeNull());
  expect(trail()?.getAttribute("aria-hidden")).toBe("true");
  expect(trail()?.querySelector("a")).toBeNull();
  await act(async () => found());
  await vi.waitFor(() => expect(trail()?.querySelector("a")).not.toBeNull());
  expect(view.host.querySelectorAll(".drv-crumbs")).toHaveLength(1);
  await view.unmount();
});
