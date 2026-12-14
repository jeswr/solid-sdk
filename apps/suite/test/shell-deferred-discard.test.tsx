// AUTHORED-BY Claude Opus 5.5
// The discard Undo window lives in the OfflineProvider, bound to one account's outbox
// (r4 review b: M1, L1, L2).
import { createRequire } from "node:module";
import type { SyncSheetProps } from "@jeswr/suite-ui/sync";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "./drive-ui-dom";

const requireUi = createRequire(
  new URL("../../../packages/suite-ui/package.json", import.meta.url),
);
const { cleanup, fireEvent, render, screen } = requireUi(
  "@testing-library/react",
) as typeof import("../../../packages/suite-ui/node_modules/@testing-library/react");

const fixture = vi.hoisted(() => {
  let next = 0;
  const { fn } = vi;
  return {
    account: {
      active: { id: "a", kind: "demo", storageUrl: "https://example.org/" } as {
        id: string;
        kind: string;
        storageUrl: string;
      } | null,
      status: "ready",
      isActiveAccount: (id: string): boolean => fixture.account.active?.id === id,
    },
    settings: {
      preferences: { offline: false, offlineHintSeen: true },
      ready: true,
      update: () => {},
    },
    sheets: [] as SyncSheetProps[],
    toast: Object.assign(
      fn((_message: string, _options?: unknown) => {
        next += 1;
        return `toast-${next}`;
      }),
      { error: fn((_message: string) => {}), dismiss: fn((_id?: unknown) => {}) },
    ),
  };
});
vi.mock("../src/shell/session/accounts-provider", () => ({ useAccounts: () => fixture.account }));
vi.mock("../src/shell/settings/preferences", () => ({ useAllPreferences: () => fixture.settings }));
vi.mock("next/navigation", () => ({ usePathname: () => "/notifications" }));
vi.mock("../src/shell/sync/service-worker", () => ({ rememberPage: () => {} }));
vi.mock("../src/shell/lib/connectivity", async (original) => ({
  ...(await original<typeof import("../src/shell/lib/connectivity")>()),
  createConnectivity: () => ({ getState: () => "offline", subscribe: () => () => {} }),
}));
vi.mock("@jeswr/suite-ui/sync", () => ({
  SyncSheet: (props: SyncSheetProps) => {
    fixture.sheets.push(props);
    return null;
  },
  ConflictDialog: () => null,
}));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  toast: fixture.toast,
}));

import { createLocalOutbox, type Outbox } from "../src/shell/lib/outbox";
import {
  OfflineProvider,
  OutboxFactoryContext,
  useDeferredDiscard,
} from "../src/shell/sync/offline-provider";
import { useSyncSnapshot } from "../src/shell/sync/online";
import { ShellSyncSheet } from "../src/shell/sync/shell-sync-sheet";

type Discard = ReturnType<typeof vi.fn<(id: string) => Promise<void>>>;
function outboxWith(discard: Discard | null): Outbox {
  const local = createLocalOutbox({
    storage: null,
    key: "test",
    now: () => new Date(0),
    newId: () => "id",
  });
  // Both accounts hold a quarantined record with the same IndexedDB-order ID.
  const snapshot = {
    ...local.getSnapshot(),
    unreadable: [
      { id: "invalid:1", conflict: true },
      { id: "invalid:2", conflict: false },
    ],
  };
  return {
    ...local,
    getSnapshot: () => snapshot,
    ...(discard ? { discardUnreadable: discard } : {}),
  };
}

let outboxes: Record<string, Outbox>;
let discards: Record<string, Discard>;
let chip: ReturnType<typeof useSyncSnapshot>;
const toastSpy = fixture.toast;
const dismissSpy = fixture.toast.dismiss;
const errorSpy = fixture.toast.error;

function Chip() {
  chip = useSyncSnapshot();
  return null;
}
function Tree({ sheets = 2 }: { sheets?: number }) {
  return (
    <OutboxFactoryContext.Provider value={(id) => outboxes[id] as Outbox}>
      <OfflineProvider>
        <Chip />
        {/* The shell's sheet and the notifications page's sheet. */}
        {sheets > 0 && <ShellSyncSheet open onOpenChange={() => {}} />}
        {sheets > 1 && <ShellSyncSheet open={false} onOpenChange={() => {}} />}
      </OfflineProvider>
    </OutboxFactoryContext.Provider>
  );
}
const listed = (index: number) =>
  (fixture.sheets.at(index - 2) as SyncSheetProps).snapshot.unreadable?.map((r) => r.id);
const settle = () => act(async () => {});
type ToastOptions = { action: { onClick(): void } };
const lastToast = () => toastSpy.mock.lastCall as unknown as [string, ToastOptions];

function confirm(id: string) {
  act(() => fixture.sheets.findLast((sheet) => sheet.open)?.onDiscard?.(id));
  fireEvent.click(screen.getByRole("button", { name: "Discard" }));
}

beforeEach(() => {
  vi.useFakeTimers();
  fixture.sheets = [];
  fixture.account.active = { id: "a", kind: "demo", storageUrl: "https://example.org/" };
  discards = { a: vi.fn(async (_id: string) => {}), b: vi.fn(async (_id: string) => {}) };
  outboxes = { a: outboxWith(discards.a as Discard), b: outboxWith(discards.b as Discard) };
  for (const mock of [toastSpy, dismissSpy, errorSpy]) mock.mockClear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("hides a record from every sheet and the status chip, then deletes it after Undo", async () => {
  render(<Tree />);
  confirm("invalid:1");
  expect(lastToast()[0]).toBe("Unreadable conflict discarded");
  expect(listed(0)).toEqual(["invalid:2"]);
  expect(listed(1)).toEqual(["invalid:2"]);
  expect(chip.unreadable).toEqual([{ id: "invalid:2", conflict: false }]);
  confirm("invalid:2");
  expect(lastToast()[0]).toBe("Unreadable change discarded");
  expect(chip.unreadable).toBeUndefined();
  act(() => vi.advanceTimersByTime(7999));
  expect(discards.a).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(1));
  await settle();
  expect(discards.a?.mock.calls).toEqual([["invalid:1"], ["invalid:2"]]);
  expect(dismissSpy).toHaveBeenCalledTimes(2);
  // The outbox's next snapshot drops them; until then they show again rather than vanish.
  expect(chip.unreadable).toHaveLength(2);
});

it("commits the delete when the sheet closes inside the Undo window", async () => {
  const view = render(<Tree />);
  confirm("invalid:1");
  view.rerender(<Tree sheets={0} />);
  act(() => vi.advanceTimersByTime(8000));
  await settle();
  expect(discards.a).toHaveBeenCalledWith("invalid:1");
});

it("never deletes from another account's outbox when the account changes in the window", async () => {
  const view = render(<Tree />);
  confirm("invalid:1");
  const toastId = toastSpy.mock.results.at(-1)?.value;
  fixture.account.active = { id: "b", kind: "demo", storageUrl: "https://example.org/" };
  view.rerender(<Tree />);
  await settle();
  // Account b's record with the same ID is listed, and the old toast is withdrawn.
  expect(chip.unreadable?.map((record) => record.id)).toEqual(["invalid:1", "invalid:2"]);
  expect(listed(0)).toEqual(["invalid:1", "invalid:2"]);
  expect(dismissSpy).toHaveBeenCalledWith(toastId);
  act(() => vi.advanceTimersByTime(60_000));
  await settle();
  expect(discards.b).not.toHaveBeenCalled();
  expect(discards.a).not.toHaveBeenCalled();
  // Back in account a, the cancelled record is listed again.
  fixture.account.active = { id: "a", kind: "demo", storageUrl: "https://example.org/" };
  view.rerender(<Tree />);
  await settle();
  expect(chip.unreadable).toHaveLength(2);
});

it("binds a discard already running to its own account", async () => {
  let finish!: () => void;
  discards.a?.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const view = render(<Tree />);
  confirm("invalid:1");
  act(() => vi.advanceTimersByTime(8000));
  await settle();
  fixture.account.active = { id: "b", kind: "demo", storageUrl: "https://example.org/" };
  view.rerender(<Tree />);
  await settle();
  confirm("invalid:2");
  finish();
  await settle();
  // Account a's finished discard does not show b's hidden record again.
  expect(chip.unreadable?.map((record) => record.id)).toEqual(["invalid:1"]);
  act(() => vi.advanceTimersByTime(8000));
  await settle();
  expect(discards.a?.mock.calls).toEqual([["invalid:1"]]);
  expect(discards.b?.mock.calls).toEqual([["invalid:2"]]);
});

it("Undo keeps the record and cancels the discard", async () => {
  render(<Tree />);
  confirm("invalid:1");
  act(() => lastToast()[1].action.onClick());
  expect(chip.unreadable).toHaveLength(2);
  act(() => vi.advanceTimersByTime(60_000));
  await settle();
  expect(discards.a).not.toHaveBeenCalled();
});

it("reports a failed discard and shows the record again", async () => {
  discards.a?.mockRejectedValueOnce(new Error("gone"));
  render(<Tree />);
  confirm("invalid:1");
  act(() => vi.advanceTimersByTime(8000));
  await settle();
  expect(errorSpy).toHaveBeenCalledWith(
    "Couldn't discard this record. It is still on this device.",
  );
  expect(chip.unreadable).toHaveLength(2);
});

it("leaving the suite inside the window keeps the record and withdraws the toast", async () => {
  const view = render(<Tree />);
  confirm("invalid:1");
  view.unmount();
  expect(dismissSpy).toHaveBeenCalledWith(toastSpy.mock.results.at(-1)?.value);
  act(() => vi.advanceTimersByTime(60_000));
  await settle();
  expect(discards.a).not.toHaveBeenCalled();
});

it("tolerates an outbox with nothing to discard, no outbox, and no provider", async () => {
  outboxes.a = outboxWith(null);
  const view = render(<Tree sheets={1} />);
  confirm("invalid:1");
  act(() => vi.advanceTimersByTime(8000));
  await settle();
  expect(errorSpy).not.toHaveBeenCalled();
  let scheduled: ReturnType<typeof useDeferredDiscard> | undefined;
  function Probe() {
    scheduled = useDeferredDiscard();
    return null;
  }
  fixture.account.active = null;
  view.rerender(
    <OfflineProvider>
      <Probe />
    </OfflineProvider>,
  );
  act(() => scheduled?.schedule("invalid:1", false));
  expect(scheduled?.hidden.size).toBe(0);
  view.rerender(<Probe />);
  act(() => scheduled?.schedule("invalid:1", false));
  expect(scheduled?.hidden.size).toBe(0);
  expect(toastSpy).toHaveBeenCalledTimes(1);
});
