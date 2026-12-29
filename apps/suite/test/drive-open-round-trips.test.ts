// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from "vitest";
import type { DemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, h, mount } from "./drive-ui-dom";
import { openSession, repeatedReads, settled } from "./open-session";

const mocks = vi.hoisted(() => ({
  state: { status: "ready", session: undefined as PodSession | undefined },
  router: { push: vi.fn(), replace: vi.fn() },
  params: new URLSearchParams(),
  /** Holds up the check for deletions left over from an earlier visit. */
  leftovers: undefined as Promise<void> | undefined,
  pod: undefined as DemoPod | undefined,
}));
// In the browser a demo session's pod is open already. Without this Drive made a second one here
// to tell the sample files apart, took seconds over it, and only then measured the first.
vi.mock("@/lib/demo-pod/open", async (original) => ({
  ...(await original<object>()),
  getDemoPod: async () => mocks.pod,
}));
vi.mock("../src/apps/drive/lib/client/protection-ledger", async (original) => {
  const actual = await original<typeof import("../src/apps/drive/lib/client/protection-ledger")>();
  return {
    ...actual,
    deletionLedger: (...args: Parameters<typeof actual.deletionLedger>) => {
      const ledger = actual.deletionLedger(...args);
      return {
        ...ledger,
        records: async () => {
          await mocks.leftovers;
          return ledger.records();
        },
      };
    },
  };
});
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

async function openDemo() {
  const opened = await openSession();
  mocks.pod = opened.pod;
  return opened;
}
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
  const { visit } = await openDemo();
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

// It used to list every folder again when this local check answered after the folder had loaded.
it("reads nothing again when a slow check finds no unfinished deletions", async () => {
  const { visit } = await openDemo();
  const first = visit();
  const setup = await open(first.session);
  await act(() => settled(first.counted));
  await setup.unmount();

  let finish = () => {};
  mocks.leftovers = new Promise((resolve) => {
    finish = resolve;
  });
  const { session, counted } = visit();
  const view = await open(session);
  await act(() => settled(counted));
  await act(async () => {
    finish();
    await settled(counted);
  });
  mocks.leftovers = undefined;
  expect(repeatedReads(counted.trips)).toEqual([]);
  await view.unmount();
});
