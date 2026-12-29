// AUTHORED-BY Claude Opus 5.5
/**
 * Review dec16 (PR #897) lows in the Drive UI: the startup purge runs on reconnect (L4),
 * deleting for ever from Trash is gated offline (L5) and an LWS restore refreshes where the
 * server put the item (L7).
 */
import type { TrashClient } from "@jeswr/storage-client/trash";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { PodSession } from "../src/lib/session/pod-session";
import { rdfPod } from "./drive-rdf-pod";
import { act, h, mount } from "./drive-ui-dom";
import { DRIVE, OWNER, PUBLIC, ROOT } from "./drive-wac-pod";

const mocks = vi.hoisted(() => ({
  services: {} as { trash?: TrashClient; trashBatch?: () => TrashClient },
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
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/drive/trash",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  Toaster: () => null,
}));
vi.mock("../src/apps/drive/state/purge-marker", () => ({ claimPurge: () => true }));
vi.mock("../src/apps/drive/state/storage-services", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  discoverStorageServices: async () => mocks.services,
}));

import { DriveApp } from "../src/apps/drive/components/drive-app";
import { TrashView } from "../src/apps/drive/components/views";
import * as operations from "../src/apps/drive/lib/operations/operations";
import { useDrive } from "../src/apps/drive/state/drive-context";
import { useDriveActions } from "../src/apps/drive/state/ui";

let session: PodSession;
let drive: ReturnType<typeof useDrive>;
let actions: ReturnType<typeof useDriveActions>;
function Probe() {
  drive = useDrive();
  actions = useDriveActions();
  return null;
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
  vi.restoreAllMocks();
  localStorage.clear();
});

it("L4: a session that starts offline purges expired trash once it reconnects", async () => {
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  const purge = vi.spyOn(operations, "purgeExpired").mockResolvedValue({ done: [], failed: [] });
  await setup();
  await act(async () => {});
  expect(purge).not.toHaveBeenCalled();
  online.mockReturnValue(true);
  await act(async () => window.dispatchEvent(new Event("online")));
  await vi.waitFor(() => expect(purge).toHaveBeenCalledOnce());
});

it("L5: Delete for ever in Trash is disabled offline, per entry and for a selection", async () => {
  const { view } = await setup(h(TrashView));
  const item = await drive.client.stat(`${PUBLIC}placeholder`);
  await act(async () => actions.trash([item]));
  await vi.waitFor(() =>
    expect(view.host.querySelector('[aria-label="Delete for ever: placeholder"]')).not.toBeNull(),
  );
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  await act(async () => window.dispatchEvent(new Event("offline")));
  const remove = view.host.querySelector(
    '[aria-label="Delete for ever: placeholder"]',
  ) as HTMLButtonElement;
  expect(remove.getAttribute("aria-disabled")).toBe("true");
  const restore = view.host.querySelector(
    '[aria-label="Restore: placeholder"]',
  ) as HTMLButtonElement;
  expect(restore.getAttribute("aria-disabled")).toBeNull();
  await act(async () =>
    (view.host.querySelector('[aria-label="Select placeholder"]') as HTMLInputElement).click(),
  );
  const toolbar = [...view.host.querySelectorAll<HTMLButtonElement>(".drv-toolbar button")].find(
    (button) => button.textContent === "Delete for ever",
  );
  expect(toolbar?.disabled).toBe(true);
  online.mockReturnValue(true);
  await act(async () => window.dispatchEvent(new Event("online")));
  expect(
    view.host
      .querySelector('[aria-label="Delete for ever: placeholder"]')
      ?.getAttribute("aria-disabled"),
  ).toBeNull();
});

it("L7: an LWS restore refreshes the folder where the server put the item", async () => {
  const entry = {
    url: `${ROOT}.server-trash/0`,
    original: `${PUBLIC}gone`,
    name: "gone",
    trashedAt: new Date(),
  };
  const landed = `${DRIVE}lws-restored/gone-1`;
  const trash = {
    restore: vi.fn(async () => ({ url: landed, etag: '"r"' })),
  } as unknown as TrashClient;
  mocks.services = { trash, trashBatch: () => trash };
  await setup();
  const refreshed = vi.fn();
  const unsubscribe = drive.changes.subscribe(`${DRIVE}lws-restored/`, refreshed);
  let result: Awaited<ReturnType<typeof actions.restore>>;
  await act(async () => {
    result = await actions.restore([entry]);
  });
  unsubscribe();
  expect(result?.done).toEqual([{ entry, url: landed, renamed: false }]);
  expect(refreshed).toHaveBeenCalled();
});
