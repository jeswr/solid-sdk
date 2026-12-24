// AUTHORED-BY Codex GPT-6.1-Sol
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import { SheetsList } from "../src/apps/sheets/components/sheets-list";
import type { WorkbookSummary } from "../src/apps/sheets/lib/contract";

const state = vi.hoisted(() => ({
  list: vi.fn(),
  trash: vi.fn(),
  offline: false,
  query: "",
  push: vi.fn(),
}));
const notes = vi.hoisted(() =>
  Object.assign(vi.fn(), {
    error: vi.fn(),
    success: vi.fn(),
    loading: vi.fn(() => "note"),
    dismiss: vi.fn(),
  }),
);
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  toast: notes,
}));
vi.mock("../src/apps/sheets/state/service", () => ({
  useWorkbookService: () => state,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: state.push }),
  useSearchParams: () => new URLSearchParams(state.query ? { q: state.query } : {}),
}));
vi.mock("@/components/interim-shell/suite-frame", () => ({
  SuiteFrame: ({ children }: { children: import("react").ReactNode }) => <main>{children}</main>,
}));
vi.mock("../src/apps/sheets/components/sheets-sidebar", () => ({
  SheetsSidebar: () => null,
  workbookHref: (container: string) => `/sheets/s/${encodeURIComponent(container)}`,
}));
vi.mock("../src/apps/sheets/components/share-workbook", () => ({ ShareWorkbook: () => null }));
vi.mock("../src/shell/sync/requires-online", () => ({
  useNeedsConnection: () => ({ disabled: state.offline }),
}));
vi.mock("../src/shell/sync/connection-state", () => ({
  useConnectionState: () => (state.offline ? "offline" : "online"),
}));

const row: WorkbookSummary = {
  title: "Budget",
  container: "https://alice.demo.pod/sheets/budget/",
  created: new Date("2026-11-01T10:00:00Z"),
  modified: new Date("2026-11-01T10:00:00Z"),
  creator: "https://alice.demo.pod/profile/card#me",
  sheetCount: 1,
};
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);
beforeEach(() => {
  state.offline = false;
  state.query = "";
  state.push.mockReset();
  state.trash.mockReset();
  vi.clearAllMocks();
  state.list.mockReset().mockResolvedValue([row]);
});
afterEach(cleanup);

it("finds names from the address, ignoring case and spaces, and clears the search", async () => {
  state.query = " bUdGeT ";
  const { rerender } = render(<SheetsList />);
  await screen.findByRole("link", { name: /^Budget/ });
  expect(document.title).toBe("Spreadsheets · Sheets · Solid Suite");
  state.query = "Missing";
  rerender(<SheetsList />);
  expect(screen.getByRole("heading", { name: "No results for 'Missing'" })).toBeTruthy();
  expect(screen.queryByRole("table")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
  expect(state.push).toHaveBeenCalledWith("/sheets");
  expect(state.list).toHaveBeenCalledOnce();
});

it("shows the newest first, and sorts by name or date from the headings", async () => {
  const day = 86_400_000;
  const at = (title: string, age: number): WorkbookSummary => ({
    ...row,
    title,
    container: `https://alice.demo.pod/sheets/${encodeURIComponent(title)}/`,
    modified: new Date(Date.now() - age),
  });
  state.list.mockResolvedValue([
    at("Week 10", 400 * day),
    at("Week 9", 2 * day),
    at("Accounts", 3 * day),
  ]);
  render(<SheetsList />);
  await screen.findByRole("table");
  const names = () =>
    [...document.querySelectorAll(".sht-name > span")].map((name) => name.firstChild?.textContent);
  expect(names()).toEqual(["Week 9", "Accounts", "Week 10"]);
  // Long ago is a date, not hundreds of days.
  expect(screen.queryByText(/400 days/)).toBeNull();
  expect(screen.getAllByText("You")).toHaveLength(3);
  fireEvent.click(screen.getByRole("button", { name: "Name" }));
  expect(names()).toEqual(["Accounts", "Week 9", "Week 10"]);
  expect(screen.getByRole("columnheader", { name: "Name" }).getAttribute("aria-sort")).toBe(
    "ascending",
  );
  fireEvent.click(screen.getByRole("button", { name: "Name" }));
  expect(names()).toEqual(["Week 10", "Week 9", "Accounts"]);
  fireEvent.click(screen.getByRole("button", { name: "Last modified" }));
  expect(names()).toEqual(["Week 9", "Accounts", "Week 10"]);
});

it("recovers a failed list load with Retry", async () => {
  state.list.mockRejectedValueOnce(new Error("Pod unavailable"));
  render(<SheetsList />);
  await screen.findByRole("alert");
  expect(screen.getByText(/Couldn't load your spreadsheets/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await screen.findByRole("link", { name: /^Budget/ });
  expect(screen.queryByRole("alert")).toBeNull();
  expect(state.list).toHaveBeenCalledTimes(2);
});

it("shows the first-run action for an empty list and explains offline access", async () => {
  state.offline = true;
  state.list.mockResolvedValue([]);
  render(<SheetsList />);
  await screen.findByRole("heading", { name: "No spreadsheets yet" });
  expect(screen.getByRole("link", { name: "New spreadsheet" }).getAttribute("href")).toBe(
    "/sheets/new",
  );
  expect(screen.getByText(/You're offline/)).toBeTruthy();
});

async function choose(item: string) {
  fireEvent.keyDown(await screen.findByRole("button", { name: "Actions for Budget" }), {
    key: "Enter",
  });
  fireEvent.click(await screen.findByRole("menuitem", { name: item }));
}
const undo = () =>
  vi
    .mocked<(text: string, options: { action: { onClick: () => Promise<void> } }) => void>(notes)
    .mock.lastCall?.[1].action.onClick();

it("deletes at once, says so, and brings the spreadsheet back with Undo", async () => {
  const restore = vi.fn().mockResolvedValue(row.container);
  state.trash.mockResolvedValue({ whole: true, restore });
  render(<SheetsList />);
  await choose("Delete");
  await screen.findByRole("heading", { name: "No spreadsheets yet" });
  expect(state.trash).toHaveBeenCalledWith(row.container, "Budget");
  expect(notes).toHaveBeenCalledWith("Deleted “Budget”", expect.anything());
  await undo();
  expect(notes.success).toHaveBeenCalledWith("Restored “Budget”");
  await screen.findByRole("link", { name: /^Budget/ });
  restore.mockResolvedValue(undefined);
  await undo();
  expect(notes.error).toHaveBeenCalledWith(
    "Couldn't restore all of “Budget”. Open Trash to get it back.",
  );
});

it("keeps the spreadsheet listed, and says so, when it could not be deleted", async () => {
  state.trash.mockRejectedValueOnce(new Error("Pod unavailable"));
  render(<SheetsList />);
  await choose("Delete");
  await vi.waitFor(() =>
    expect(notes.error).toHaveBeenCalledWith("Couldn't delete “Budget”. Try again."),
  );
  state.trash.mockResolvedValueOnce({ whole: false });
  await choose("Delete");
  await vi.waitFor(() =>
    expect(notes.error).toHaveBeenCalledWith(
      "Couldn't delete all of “Budget”. Open Trash to see what moved.",
    ),
  );
  expect(notes).not.toHaveBeenCalled();
  expect(screen.getByRole("link", { name: /^Budget/ })).toBeTruthy();
});
