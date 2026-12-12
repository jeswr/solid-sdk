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
  },
  schedule: vi.fn((_id: string, _conflict: boolean) => {}),
  toast: Object.assign(
    vi.fn((_message: string, _options?: unknown) => "toast"),
    {
      error: vi.fn(),
      dismiss: vi.fn(),
    },
  ),
}));
vi.mock("../src/shell/sync/offline-provider", () => ({
  useOutbox: () => fixture.outbox,
  useDeferredDiscard: () => ({ hidden: new Set(), schedule: fixture.schedule }),
}));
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
  fixture.schedule.mockClear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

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
  expect(fixture.schedule).not.toHaveBeenCalled();
});

it("hands a confirmed discard to the provider, which owns the Undo window", () => {
  render(<ShellSyncSheet open onOpenChange={vi.fn()} />);
  act(() => fixture.sheet.onDiscard?.("invalid:2"));
  fireEvent.click(screen.getByRole("button", { name: "Discard" }));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(fixture.schedule).toHaveBeenCalledWith("invalid:2", true);
  // The sheet lists the provider-filtered snapshot as it is.
  expect(fixture.sheet.snapshot).toBe(fixture.snapshot);
});
