// AUTHORED-BY GPT-6.3 Astra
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
import { SheetStorageError } from "../src/apps/sheets/lib/model";
import { shownList } from "../src/apps/sheets/lib/shown-list";

const state = vi.hoisted(() => ({
  webId: undefined as string | undefined,
  list: vi.fn(),
  open: vi.fn(),
  copy: vi.fn(),
  rename: vi.fn(),
  trash: vi.fn(),
  offline: false,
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
const downloads = vi.hoisted(() => ({ downloadAsExcel: vi.fn(), saveFile: vi.fn() }));
vi.mock("../src/apps/sheets/lib/download", () => downloads);
const loadEngine = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("../src/apps/sheets/lib/engine", () => ({ loadEngine }));
const session = vi.hoisted(() => ({
  webId: "https://alice.demo.pod/profile/card#me",
  storageUrl: "https://alice.demo.pod/",
  fetch: async () => new Response(null, { status: 404 }),
}));
vi.mock("@/lib/session/pod-session", async (original) => ({
  ...(await original<typeof import("@/lib/session/pod-session")>()),
  usePodSessionState: () => ({ status: "ready", session }),
}));
const createFromTemplate = vi.hoisted(() => vi.fn());
vi.mock("@/lib/templates/create", () => ({ createFromTemplate }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: state.push }),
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
let accounts = 0;
beforeEach(() => {
  // Each test starts as somebody whose list was never shown.
  state.webId = `https://alice.demo.pod/${accounts++}#me`;
  for (const mock of [state.open, state.copy, state.rename, createFromTemplate]) mock.mockReset();
  state.offline = false;
  state.push.mockReset();
  state.trash.mockReset();
  vi.clearAllMocks();
  state.list.mockReset().mockResolvedValue([row]);
});
afterEach(cleanup);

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

// It said "Can't reach your storage", which had answered.
it("says so when the storage refuses to list them", async () => {
  state.list.mockRejectedValueOnce(new SheetStorageError(403, null));
  render(<SheetsList />);
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("You don't have access");
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await screen.findByRole("link", { name: /^Budget/ });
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

it("copies and downloads from the list without leaving it", async () => {
  const snapshot = { id: "book" };
  state.open.mockResolvedValue({ snapshot });
  state.copy.mockResolvedValue({ container: "https://alice.demo.pod/sheets/budget-copy/" });
  render(<SheetsList />);
  await choose("Download as Excel (.xlsx)");
  await vi.waitFor(() =>
    expect(downloads.downloadAsExcel).toHaveBeenCalledWith("Budget", snapshot),
  );
  // The stored workbook holds a pivot table's first cell only, and so did the file.
  const filled = { sheets: { s: { cellData: { 0: { 0: { f: "=UNIQUE(A1:A9)" } } } } } };
  state.open.mockResolvedValueOnce({ snapshot: filled });
  await choose("Download as Excel (.xlsx)");
  await vi.waitFor(() =>
    expect(notes).toHaveBeenCalledWith(
      expect.stringMatching(/^Open “Budget” to download it\./),
      expect.anything(),
    ),
  );
  expect(downloads.downloadAsExcel).toHaveBeenCalledTimes(1);
  await choose("Make a copy");
  await vi.waitFor(() =>
    expect(notes.success).toHaveBeenCalledWith("Made “Budget (copy)”", expect.anything()),
  );
  expect(state.copy).toHaveBeenCalledWith(row.container, "Budget (copy)");
  await vi.waitFor(() => expect(state.list).toHaveBeenCalledTimes(2));
  // It used to open the copy at once, which took the person away from the list.
  expect(state.push).not.toHaveBeenCalled();
  notes.success.mock.lastCall?.[1].action.onClick();
  expect(state.push).toHaveBeenCalledWith(expect.stringContaining("budget-copy"));
  state.open.mockRejectedValueOnce(new Error("Pod unavailable"));
  await choose("Download as Excel (.xlsx)");
  await vi.waitFor(() =>
    expect(notes.error).toHaveBeenCalledWith("Couldn't download “Budget”. Try again."),
  );
  state.copy.mockRejectedValueOnce(new Error("Pod unavailable"));
  await choose("Make a copy");
  await vi.waitFor(() =>
    expect(notes.error).toHaveBeenCalledWith("Couldn't copy “Budget”. Try again."),
  );
  const { PrivateContainerError } = await import("../src/lib/private-container-error");
  const access = new PrivateContainerError("Sheets");
  state.copy.mockRejectedValueOnce(access);
  await choose("Make a copy");
  await vi.waitFor(() => expect(notes.error).toHaveBeenCalledWith(access.message));
});

it("shows the list at once when coming back to it, without what was deleted meanwhile", async () => {
  const first = render(<SheetsList />);
  await screen.findByRole("link", { name: /^Budget/ });
  first.unmount();
  state.list.mockReturnValue(new Promise(() => {}));
  const second = render(<SheetsList />);
  // It used to start from an empty frame each time.
  expect(screen.getByRole("link", { name: /^Budget/ })).toBeTruthy();
  second.unmount();
  // Its page can say what it is called before it is read.
  expect(shownList.title(row.container)).toBe("Budget");
  shownList.drop(row.container);
  expect(shownList.title(row.container)).toBeUndefined();
  render(<SheetsList />);
  expect(screen.queryByRole("link", { name: /^Budget/ })).toBeNull();
});

it("shows a new name before the list is read again", async () => {
  state.open.mockResolvedValue({ version: "v1" });
  render(<SheetsList />);
  await choose("Rename");
  fireEvent.change(await screen.findByRole("textbox", { name: "Name" }), {
    target: { value: "Household" },
  });
  state.list.mockReturnValue(new Promise(() => {}));
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByRole("link", { name: /^Household/ });
  expect(state.rename).toHaveBeenCalledWith(row.container, "Household", "v1");
});

it("starts from a template, once, and says so when it can't", async () => {
  state.list.mockResolvedValue([]);
  render(<SheetsList />);
  expect(screen.getByRole("link", { name: "Blank spreadsheet" }).getAttribute("href")).toBe(
    "/sheets/new",
  );
  for (const name of ["To-do list", "Invoice", "Weekly schedule", "Project tracker"])
    expect(screen.getByRole("button", { name })).toBeTruthy();
  const budget = screen.getByRole("button", { name: "Monthly budget" });
  createFromTemplate.mockRejectedValueOnce(new Error("Pod unavailable"));
  fireEvent.click(budget);
  await vi.waitFor(() => expect(notes.error).toHaveBeenCalled());
  createFromTemplate.mockResolvedValue("/sheets/s/new");
  loadEngine.mockClear();
  fireEvent.focus(budget);
  expect(loadEngine).toHaveBeenCalled();
  fireEvent.click(budget);
  fireEvent.click(screen.getByRole("button", { name: "Invoice" }));
  await vi.waitFor(() => expect(state.push).toHaveBeenCalledWith("/sheets/s/new"));
  expect(createFromTemplate).toHaveBeenCalledTimes(2);
  expect(createFromTemplate).toHaveBeenLastCalledWith(
    session,
    expect.objectContaining({ id: "sheets-budget" }),
  );
});

it("retires a cached list and its titles when reading is refused", async () => {
  const screenA = render(<SheetsList />);
  await screen.findByRole("table");
  screenA.unmount();
  const account = `${state.webId} undefined`;
  expect(shownList.title(row.container, account)).toBe(row.title);
  expect(shownList.title(row.container, "other")).toBeUndefined();
  state.list.mockRejectedValueOnce(new SheetStorageError(403, null));
  render(<SheetsList />);
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("You don't have access");
  expect(screen.queryByRole("table")).toBeNull();
  expect(shownList.get(account)).toBeUndefined();
  expect(state.list).toHaveBeenCalledTimes(2);
});

it("leaves the previous account's rows behind during a switch", async () => {
  const ui = render(<SheetsList />);
  await screen.findByRole("table");
  state.webId = "https://other.example/profile#me";
  state.list.mockImplementationOnce(() => new Promise(() => {}));
  ui.rerender(<SheetsList />);
  expect(screen.queryByRole("table")).toBeNull();
});
