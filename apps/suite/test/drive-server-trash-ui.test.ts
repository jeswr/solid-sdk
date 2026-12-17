// AUTHORED-BY Claude Opus 5.5
/**
 * DRV-03 server trash in the UI (sst-9e6): with a storage TrashService Drive trashes,
 * restores and deletes for ever through it, lists its entries beside Drive's own and shows the
 * server's retention copy; without one it keeps the app-managed trash.
 */
import type { TrashClient } from "@jeswr/storage-client/trash";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { PodSession } from "../src/lib/session/pod-session";
import { rdfPod } from "./drive-rdf-pod";
import { act, click, h, mount } from "./drive-ui-dom";
import { DRIVE, OWNER, PUBLIC, ROOT } from "./drive-wac-pod";

const mocks = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn() },
  services: {} as { trash?: TrashClient; trashBatch?: () => TrashClient; failed?: true },
}));
vi.mock("../src/apps/docs/lib/model/type-index", () => ({
  discoverProfileRegistrations: vi.fn(async () => []),
  ensureTypeRegistrations: vi.fn(),
}));
vi.mock("@/lib/refs", async () => import("../src/lib/refs"));
vi.mock(
  "@/components/interim-shell/suite-frame",
  async () => import("../src/components/interim-shell/suite-frame"),
);
vi.mock("@/lib/session/pod-session", () => ({
  PodSessionProvider: ({ children }: { children: ReactNode }) => children,
  usePodSessionState: () => ({ status: "ready", session }),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => mocks.router,
  usePathname: () => "/drive/trash",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  Toaster: () => null,
  toast: Object.assign(vi.fn(), {
    loading: vi.fn(),
    dismiss: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
  }),
}));
// The demo session never discovers services; this stands in for a storage that has one.
vi.mock("../src/apps/drive/state/storage-services", async () => {
  const { listServerTrash } = await import("../src/apps/drive/lib/operations/server-trash");
  return {
    discoverStorageServices: async () => mocks.services,
    listAllTrash: async (_: unknown, _root: string, listApp: () => Promise<unknown[]>) => {
      const app = await listApp();
      const { trash, failed } = mocks.services;
      if (failed) return { entries: app, server: false, serverFailed: true };
      return trash
        ? { entries: [...(await listServerTrash(trash)), ...app], server: true }
        : { entries: app, server: false };
    },
  };
});

import { toast } from "@jeswr/suite-ui";
import { DriveApp } from "../src/apps/drive/components/drive-app";
import { TrashView } from "../src/apps/drive/components/views";
import { listTrash } from "../src/apps/drive/lib/operations/operations";
import { useDrive } from "../src/apps/drive/state/drive-context";
import { useDriveActions } from "../src/apps/drive/state/ui";

let actions: ReturnType<typeof useDriveActions>;
let session: PodSession;
let drive: ReturnType<typeof useDrive>;
function Probe() {
  drive = useDrive();
  actions = useDriveActions();
  return null;
}

const SERVER = `${ROOT}.server-trash/`;
function fakeTrash() {
  const entries = new Map<string, { url: string; original: string; trashedAt: Date }>();
  const trash = {
    trash: vi.fn(async (url: string) => {
      const moved = `${SERVER}${entries.size}`;
      entries.set(moved, { url: moved, original: url, trashedAt: new Date("2026-12-01") });
      return { url: moved, etag: '"t"' };
    }),
    listTrash: vi.fn(async () =>
      [...entries.values()].map((entry) => ({ ...entry, size: 4, contentType: "text/plain" })),
    ),
    restore: vi.fn(async (url: string) => {
      const entry = entries.get(url);
      entries.delete(url);
      return { url: entry?.original ?? url, etag: '"r"' };
    }),
    purge: vi.fn(async (url: string) => {
      entries.delete(url);
    }),
  };
  return trash;
}

async function setup(body: ReactNode = null) {
  const f = await rdfPod();
  session = {
    mode: "demo",
    webId: OWNER,
    displayName: "Owner",
    storageUrl: ROOT,
    fetch: f.fetch,
    subscribe: () => () => {},
    reset: vi.fn(),
  };
  const view = await mount(h(DriveApp, null, h(Probe), body));
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(drive.driveRoot).toBe(DRIVE);
  });
  return { f, view };
}

afterEach(() => {
  mocks.services = {};
  vi.clearAllMocks();
  localStorage.clear();
});

it("trashes, lists, restores and deletes for ever through the storage's trash", async () => {
  const trash = fakeTrash();
  mocks.services = {
    trash: trash as unknown as TrashClient,
    trashBatch: () => trash as unknown as TrashClient,
  };
  const { view } = await setup(h(TrashView));
  const item = await drive.client.stat(`${PUBLIC}placeholder`);
  await act(async () => actions.trash([item]));
  expect(trash.trash).toHaveBeenCalledWith(`${PUBLIC}placeholder`);
  expect(toast).toHaveBeenCalledWith("Moved placeholder to trash", expect.anything());
  // Drive's own .trash/ index stays empty on this path.
  expect(await listTrash(drive.client, DRIVE)).toEqual([]);

  await act(async () => drive.invalidate(`${DRIVE}.trash/`));
  await vi.waitFor(() => expect(view.host.querySelector(`[data-url="${SERVER}0"]`)).not.toBeNull());
  expect(view.host.textContent).toContain("Your storage decides how long items stay in the trash.");
  await click(view.host.querySelector('[aria-label="Restore: placeholder"]') as HTMLButtonElement);
  expect(trash.restore).toHaveBeenCalledWith(`${SERVER}0`);
  await vi.waitFor(() => expect(toast.success).toHaveBeenCalledWith("Restored placeholder"));
  // The server sends no change events: the view lists the trash again.
  await vi.waitFor(() => expect(view.host.textContent).toContain("Trash is empty"));

  await act(async () => actions.trash([item]));
  const [entry] = (await trash.listTrash()).map((row) => ({
    ...row,
    name: "placeholder",
  }));
  await act(async () => actions.removeForever([entry as never]));
  expect(trash.purge).toHaveBeenCalledWith(entry?.url);
  expect(toast.success).toHaveBeenCalledWith("Deleted for ever");
});

it("reports server entries it can no longer reach and keeps the app trash without a service", async () => {
  await setup();
  const entry = {
    url: `${SERVER}9`,
    original: `${PUBLIC}gone`,
    name: "gone",
    trashedAt: new Date(),
  };
  await act(async () => actions.restore([entry]));
  expect(toast.error).toHaveBeenCalled();
  await act(async () => actions.removeForever([entry]));
  expect(toast.success).not.toHaveBeenCalledWith("Deleted for ever");

  const item = await drive.client.stat(`${PUBLIC}placeholder`);
  await act(async () => actions.trash([item]));
  const [app] = await listTrash(drive.client, DRIVE);
  expect(app?.original).toBe(`${PUBLIC}placeholder`);
});

it("shows Drive's own entries with a retry line when the storage's trash can't be checked (M2)", async () => {
  mocks.services = { failed: true };
  const { view } = await setup(h(TrashView));
  const item = await drive.client.stat(`${PUBLIC}placeholder`);
  await act(async () => actions.trash([item]));
  await act(async () => drive.invalidate(`${DRIVE}.trash/`));
  await vi.waitFor(() =>
    expect(view.host.textContent).toContain("Couldn't check your storage's trash."),
  );
  expect(view.host.textContent).toContain("placeholder");
  expect(view.host.textContent).not.toContain(
    "Items in the trash are deleted for ever after 30 days.",
  );
  expect(view.host.textContent).toContain(
    "Items Drive moved to the trash are deleted for ever after 30 days.",
  );
  mocks.services = {};
  const retry = [...view.host.querySelectorAll("button")].find(
    (button) => button.textContent === "Retry",
  ) as HTMLButtonElement;
  await click(retry);
  await vi.waitFor(() =>
    expect(view.host.textContent).not.toContain("Couldn't check your storage's trash."),
  );
  expect(view.host.textContent).toContain("Items in the trash are deleted for ever after 30 days.");
});
