// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from "vitest";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, h, mount } from "./drive-ui-dom";
import { openSession, repeatedReads, settled } from "./open-session";

const mocks = vi.hoisted(() => ({
  state: { status: "ready", session: undefined as PodSession | undefined },
  router: { push: vi.fn(), replace: vi.fn() },
  params: new URLSearchParams(),
}));
vi.mock("@/lib/session/pod-session", async (original) => ({
  ...(await original<object>()),
  usePodSessionState: () => mocks.state,
  usePodSession: () => mocks.state.session,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => mocks.router,
  usePathname: () => "/drive/my",
  useSearchParams: () => mocks.params,
}));

import { DriveApp } from "../src/apps/drive/components/drive-app";
import { FolderView } from "../src/apps/drive/components/views";
import { DEMO_ROOT } from "../src/lib/demo-pod/constants";

async function open(session: PodSession) {
  mocks.state = { status: "ready", session };
  const view = await mount(h(DriveApp, null, h(FolderView)));
  await vi.waitFor(
    async () => {
      await act(async () => {});
      expect(view.host.querySelectorAll("tbody .drv-name")).toHaveLength(5);
    },
    { timeout: 5_000 },
  );
  return view;
}

it("lists My Drive on the third round trip of reopening it, reading nothing twice", async () => {
  const { visit } = await openSession();
  // The first open registers the Drive folder in the Type Index.
  const first = visit();
  const setup = await open(first.session);
  await act(() => settled(first.counted));
  await setup.unmount();

  const { session, counted } = visit();
  const view = await open(session);
  await act(() => settled(counted));
  // Profile, Type Index, then the folder, which is all the listing waits for.
  expect(counted.trips.findIndex((trip) => trip.includes(`GET ${DEMO_ROOT}drive/`))).toBe(2);
  // The rest fills in the rows' "Shared" column.
  expect(counted.trips.length).toBeLessThanOrEqual(10);
  expect(repeatedReads(counted.trips)).toEqual([]);
  await view.unmount();
});
