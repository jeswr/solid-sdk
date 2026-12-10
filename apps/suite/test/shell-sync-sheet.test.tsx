// AUTHORED-BY Claude Opus 5.5
import { createRequire } from "node:module";
import type { SyncSheetProps, SyncSnapshot } from "@jeswr/suite-ui/sync";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "./drive-ui-dom";

const requireUi = createRequire(
  new URL("../../../packages/suite-ui/package.json", import.meta.url),
);
const { cleanup, fireEvent, render, screen } = requireUi(
  "@testing-library/react",
) as typeof import("../../../packages/suite-ui/node_modules/@testing-library/react");

const fixture = vi.hoisted(() => ({
  snapshot: null as unknown as SyncSnapshot,
  sheet: null as unknown as SyncSheetProps,
  dialog: null as unknown as {
    open: boolean;
    conflict: { id: string } | null;
    onChoose(strategy: "mine" | "theirs" | "both"): void;
    onOpenChange(open: boolean): void;
  },
  outbox: {
    retry: vi.fn(async (_id: string) => {}),
    retryAll: vi.fn(async () => {}),
    resolve: vi.fn(async (_id: string, _choice: string) => {}),
    discard: vi.fn(async (_id: string) => {}),
  },
  toast: Object.assign(
    vi.fn((_message: string, _options?: unknown) => "toast"),
    {
      error: vi.fn(),
      dismiss: vi.fn(),
    },
  ),
}));
vi.mock("../src/shell/sync/offline-provider", () => ({ useOutbox: () => fixture.outbox }));
vi.mock("../src/shell/sync/online", () => ({ useSyncSnapshot: () => fixture.snapshot }));
vi.mock("@jeswr/suite-ui/sync", () => ({
  SyncSheet: (props: SyncSheetProps) => {
    fixture.sheet = props;
    return null;
  },
  ConflictDialog: (props: typeof fixture.dialog) => {
    fixture.dialog = props;
    return null;
  },
}));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  toast: fixture.toast,
}));

import { ShellSyncSheet } from "../src/shell/sync/shell-sync-sheet";

const base: SyncSnapshot = { online: true, reconnecting: false, pending: [], conflicts: [] };
const conflict = {
  id: "c1",
  name: "Notes",
  where: "/alice/",
  summary: "Differs",
  changedAt: new Date(0),
};
type ToastOptions = { action: { label: string; onClick(): void } };
const lastToast = () => fixture.toast.mock.lastCall as unknown as [string, ToastOptions];
const settle = () => act(async () => {});

beforeEach(() => {
  vi.useFakeTimers();
  fixture.snapshot = {
    ...base,
    conflicts: [conflict],
    unreadable: [
      { id: "invalid:1", conflict: false },
      { id: "invalid:2", conflict: true },
    ],
  };
  for (const mock of [fixture.toast, fixture.toast.error, fixture.toast.dismiss]) mock.mockClear();
  for (const mock of Object.values(fixture.outbox)) mock.mockClear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function confirm(id: string) {
  act(() => fixture.sheet.onDiscard?.(id));
  fireEvent.click(screen.getByRole("button", { name: "Discard" }));
}

it("wires retries, retry all and conflict resolution, toasting failures", async () => {
  render(<ShellSyncSheet open onOpenChange={vi.fn()} />);
  expect(fixture.sheet.open).toBe(true);
  fixture.outbox.retry.mockRejectedValueOnce(new Error("no"));
  fixture.sheet.onRetry("p1");
  fixture.outbox.retryAll.mockRejectedValueOnce(new Error("no"));
  fixture.sheet.onRetryAll();
  await settle();
  expect(fixture.outbox.retry).toHaveBeenCalledWith("p1");
  expect(fixture.toast).toHaveBeenCalledTimes(2);
  act(() => fixture.sheet.onResolve("missing"));
  expect(fixture.dialog.open).toBe(false);
  act(() => fixture.sheet.onResolve("c1"));
  expect(fixture.dialog.open).toBe(true);
  expect(fixture.dialog.conflict?.id).toBe("c1");
  act(() => fixture.dialog.onChoose("theirs"));
  expect(fixture.dialog.open).toBe(false);
  expect(fixture.outbox.resolve).toHaveBeenCalledWith("c1", "theirs");
  act(() => fixture.dialog.onOpenChange(true));
  expect(fixture.dialog.open).toBe(true);
});

it("ignores a choice made with no conflict selected", () => {
  render(<ShellSyncSheet open onOpenChange={vi.fn()} />);
  act(() => fixture.dialog.onChoose("mine"));
  expect(fixture.outbox.resolve).not.toHaveBeenCalled();
});

it("confirms before discarding, and Keep it discards nothing", () => {
  render(<ShellSyncSheet open onOpenChange={vi.fn()} />);
  act(() => fixture.sheet.onDiscard?.("unknown"));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  act(() => fixture.sheet.onDiscard?.("invalid:1"));
  expect(screen.getByRole("alertdialog")).toBeTruthy();
  expect(screen.getByText("Discard this unreadable change?")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Keep it" }));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  act(() => fixture.sheet.onDiscard?.("invalid:2"));
  expect(screen.getByText("Discard this unreadable conflict?")).toBeTruthy();
  act(() => vi.advanceTimersByTime(60_000));
  expect(fixture.outbox.discard).not.toHaveBeenCalled();
});

it("hides a confirmed record, then discards it once the Undo window closes", async () => {
  render(<ShellSyncSheet open onOpenChange={vi.fn()} />);
  confirm("invalid:2");
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(lastToast()[0]).toBe("Unreadable conflict discarded");
  expect(lastToast()[1].action.label).toBe("Undo");
  expect(fixture.sheet.snapshot.unreadable).toEqual([{ id: "invalid:1", conflict: false }]);
  // A second request for the same record while it waits does nothing more.
  act(() => fixture.sheet.onDiscard?.("invalid:2"));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  confirm("invalid:1");
  expect(lastToast()[0]).toBe("Unreadable change discarded");
  expect(fixture.sheet.snapshot.unreadable).toBeUndefined();
  expect(fixture.outbox.discard).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(8000));
  await settle();
  expect(fixture.outbox.discard.mock.calls).toEqual([["invalid:2"], ["invalid:1"]]);
  expect(fixture.toast.dismiss).toHaveBeenCalledWith("toast");
  // The outbox's next snapshot drops them; until then they show again rather than vanish.
  expect(fixture.sheet.snapshot.unreadable).toHaveLength(2);
});

it("Undo keeps the record and cancels the discard", () => {
  render(<ShellSyncSheet open onOpenChange={vi.fn()} />);
  confirm("invalid:1");
  act(() => lastToast()[1].action.onClick());
  expect(fixture.sheet.snapshot.unreadable).toHaveLength(2);
  act(() => vi.advanceTimersByTime(60_000));
  expect(fixture.outbox.discard).not.toHaveBeenCalled();
});

it("reports a failed discard and shows the record again", async () => {
  fixture.outbox.discard.mockRejectedValueOnce(new Error("gone"));
  render(<ShellSyncSheet open onOpenChange={vi.fn()} />);
  confirm("invalid:1");
  act(() => vi.advanceTimersByTime(8000));
  await settle();
  expect(fixture.toast.error).toHaveBeenCalledWith(
    "Couldn't discard this record. It is still on this device.",
  );
  expect(fixture.sheet.snapshot.unreadable).toHaveLength(2);
});

it("keeps a record whose Undo window is still open when the sheet unmounts", () => {
  const { unmount } = render(<ShellSyncSheet open onOpenChange={vi.fn()} />);
  confirm("invalid:1");
  unmount();
  act(() => vi.advanceTimersByTime(60_000));
  expect(fixture.outbox.discard).not.toHaveBeenCalled();
});

it("passes a snapshot without unreadable records through unchanged", () => {
  fixture.snapshot = base;
  render(<ShellSyncSheet open onOpenChange={vi.fn()} />);
  expect(fixture.sheet.snapshot).toEqual(base);
});
