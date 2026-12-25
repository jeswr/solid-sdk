// AUTHORED-BY Claude Opus 5.6
/** Offline, Drive opens on the folders as they were, and says so (sst-9qcn). */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DRIVE_ROOT_CLASS } from "../src/apps/drive/lib/constants";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, h, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  discovery: vi.fn(),
  search: "",
}));
vi.mock("../src/apps/docs/lib/model/type-index", () => ({
  discoverProfileRegistrations: mocks.discovery,
  ensureTypeRegistrations: vi.fn(),
}));
vi.mock("../src/apps/drive/lib/client/client", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  createSolidDriveClient: () => ({
    recheckDeletions: async () => [],
    list: mocks.list,
    stat: vi.fn(),
    read: vi.fn(),
  }),
}));
vi.mock("@/lib/refs", async () => import("../src/lib/refs"));
vi.mock("next/navigation", () => ({
  useParams: () => ({ ref: "" }),
  usePathname: () => "/drive/my",
  useSearchParams: () => new URLSearchParams(mocks.search),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

import { FolderView, RecentView, TrashView } from "../src/apps/drive/components/views";
import { DriveProvider } from "../src/apps/drive/state/drive-context";
import { DriveUiProvider } from "../src/apps/drive/state/ui";

const POD = "https://pod.example/";
const ROOT = `${POD}drive/`;
const session: PodSession = {
  mode: "solid",
  webId: `${POD}profile#me`,
  storageUrl: POD,
  displayName: "Alice",
  fetch: vi.fn(async () => {
    throw new TypeError("offline");
  }),
  publicFetch: vi.fn(),
  subscribe: () => () => {},
};
const page = (child: ReturnType<typeof h>) =>
  mount(h(DriveProvider, { session, children: h(DriveUiProvider, null, child) }));
const connection = async (online: boolean) => {
  vi.stubGlobal("navigator", { ...window.navigator, onLine: online, userAgent: "test" });
  await act(async () => {
    window.dispatchEvent(new window.Event(online ? "online" : "offline"));
  });
};
const unreachable = () => {
  mocks.list.mockRejectedValue(new TypeError("Failed to fetch"));
  mocks.discovery.mockRejectedValue(new TypeError("Failed to fetch"));
};
const reachable = () => {
  mocks.discovery.mockResolvedValue([{ forClass: DRIVE_ROOT_CLASS, container: ROOT }]);
  mocks.list.mockImplementation(async (url: string) =>
    url === ROOT
      ? [
          {
            url: `${ROOT}plan.bin`,
            name: "plan.bin",
            kind: "file",
            contentType: "application/octet-stream",
            size: 5,
            etag: '"v1"',
            modified: new Date(),
          },
        ]
      : [],
  );
};

beforeEach(async () => {
  localStorage.clear();
  reachable();
  await connection(true);
});
afterEach(async () => {
  vi.clearAllMocks();
  await connection(true);
});

// A folder that had been open a minute ago was an error page.
it("shows a folder as it was, says from when, and reads it again once connected", async () => {
  const online = await page(h(FolderView, { url: ROOT }));
  expect(online.host.textContent).toContain("plan.bin");
  expect(online.host.textContent).not.toContain("You're offline");
  await online.unmount();

  unreachable();
  await connection(false);
  const offline = await page(h(FolderView, { url: ROOT }));
  expect(offline.host.textContent).toContain("plan.bin");
  expect(offline.host.textContent).toContain("You're offline");

  reachable();
  mocks.list.mockResolvedValue([]);
  await connection(true);
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(offline.host.textContent).not.toContain("plan.bin");
  });
  expect(offline.host.textContent).not.toContain("You're offline");
});

it("lists recent files from the copy", async () => {
  const online = await page(h(FolderView, { url: ROOT }));
  await online.unmount();
  unreachable();
  await connection(false);
  const recent = await page(h(RecentView));
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(recent.host.textContent).toContain("plan.bin");
  });
});

it("says when a folder was never opened here, and that the trash needs a connection", async () => {
  const online = await page(h(FolderView, { url: ROOT }));
  await online.unmount();
  unreachable();
  await connection(false);
  const other = await page(h(FolderView, { url: `${ROOT}Never/` }));
  expect(other.host.querySelector("[data-url]")).toBeNull();
  expect(other.host.textContent).toMatch(/offline|connection/i);
  await other.unmount();
  const trash = await page(h(TrashView));
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(trash.host.textContent).toContain("Your trash needs a connection");
  });
  expect(trash.host.textContent).not.toContain("Trash is empty");
});
