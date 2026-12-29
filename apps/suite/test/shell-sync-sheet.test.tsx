// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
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

import { EditContext, type EditSession } from "../src/shell/sync/edit-context";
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

it("does not carry a confirmation to the same unreadable record number in another outbox", () => {
  const view = render(<ShellSyncSheet open onOpenChange={vi.fn()} />);
  act(() => fixture.sheet.onDiscard?.("invalid:1"));
  expect(screen.getByText("Discard this unreadable change?")).toBeTruthy();
  const first = fixture.schedule;
  // The provider binds schedule to the currently open outbox. IDs such as
  // invalid:1 are local IndexedDB record numbers and can repeat.
  fixture.schedule = vi.fn();
  view.rerender(<ShellSyncSheet open onOpenChange={vi.fn()} />);
  const discard = screen.queryByRole("button", { name: "Discard" });
  if (discard) fireEvent.click(discard);
  expect(fixture.schedule).not.toHaveBeenCalled();
  expect(first).not.toHaveBeenCalled();
  expect(discard).toBeNull();
});

it("closes an unreadable confirmation if the selected record has gone", () => {
  const view = render(<ShellSyncSheet open onOpenChange={vi.fn()} />);
  act(() => fixture.sheet.onDiscard?.("invalid:1"));
  expect(screen.getByRole("alertdialog")).toBeTruthy();
  fixture.snapshot = base;
  view.rerender(<ShellSyncSheet open onOpenChange={vi.fn()} />);
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

it("does not resolve another outbox's conflict with the same id", () => {
  const view = render(<ShellSyncSheet open onOpenChange={vi.fn()} />);
  act(() => fixture.sheet.onResolve("c1"));
  expect(fixture.dialog.open).toBe(true);
  fixture.snapshot = { ...base, conflicts: [{ ...conflict, name: "Another document" }] };
  fixture.schedule = vi.fn();
  view.rerender(<ShellSyncSheet open onOpenChange={vi.fn()} />);
  if (fixture.dialog.open) act(() => fixture.dialog.onChoose("mine"));
  expect(fixture.outbox.resolve).not.toHaveBeenCalled();
  expect(fixture.dialog.open).toBe(false);
  expect(fixture.dialog.conflict).toBeNull();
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

function stalled(blocked = false) {
  const discard = vi.fn(async (_id: string) => {});
  const retry = vi.fn(async (_id: string) => {});
  const review = vi.fn(async () => ({ mine: "A private draft" }));
  const row = {
    id: "first",
    label: "Journal entry",
    where: "/journal/",
    queuedAt: new Date(0),
    state: "failed" as const,
  };
  const item = { id: row.id, status: blocked ? "waiting" : "failed", blocked };
  const edits = {
    signal: new AbortController().signal,
    outbox: { pending: () => [item], conflicts: () => [], discard },
    adapter: { retry },
    review,
  } as unknown as EditSession;
  fixture.snapshot = {
    ...base,
    pending: [
      { ...row, label: "Document", id: "legacy" },
      { ...row, id: "edit:first", state: blocked ? "pending" : "failed" },
    ],
  };
  render(
    <EditContext value={edits}>
      <ShellSyncSheet open onOpenChange={vi.fn()} />
    </EditContext>,
  );
  expect(fixture.sheet.snapshot.pending.map((record) => record.id)).toEqual(["legacy"]);
  expect(fixture.sheet.snapshot.conflicts.map((record) => record.id)).toEqual(["edit:first"]);
  expect(review).not.toHaveBeenCalled();
  act(() => fixture.sheet.onResolve("edit:first"));
  return { discard, retry, item, review };
}

it("shows an unsent change only on request and retries just that edit", async () => {
  const { retry, discard } = stalled();
  await settle();
  expect(screen.getByText("A private draft")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await settle();
  expect(retry).toHaveBeenCalledExactlyOnceWith("first");
  expect(discard).not.toHaveBeenCalled();
});

it.each([
  "blocked",
  "failed",
  "sending",
  "unavailable",
])("confirms discard of one %s edit and keeps a failed discard available", async (state) => {
  const { discard, retry, item } = stalled(state === "blocked");
  await settle();
  fireEvent.click(screen.getByRole("button", { name: "Discard my change" }));
  fireEvent.click(screen.getByRole("button", { name: "Keep my change" }));
  expect(discard).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Discard my change" }));
  if (state === "sending") item.status = "replaying";
  if (state === "unavailable") discard.mockRejectedValueOnce(new Error("Device storage failed"));
  fireEvent.click(screen.getByRole("button", { name: "Discard change" }));
  await settle();
  expect(retry).not.toHaveBeenCalled();
  if (state === "sending") expect(discard).not.toHaveBeenCalled();
  else expect(discard).toHaveBeenCalledExactlyOnceWith("first");
  if (state === "sending" || state === "unavailable")
    expect(screen.getByText(/Couldn't discard/)).toBeTruthy();
  else expect(screen.queryByRole("dialog")).toBeNull();
});
