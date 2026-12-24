// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import {
  SheetNotFound,
  SheetsAccessNotice,
  SheetsEmpty,
  SheetsLoadError,
  workbookLoadCategory,
} from "../src/apps/sheets/components/sheets-states";
import {
  PrivateWorkbookError,
  WorkbookLinkError,
  WorkbookNotFoundError,
} from "../src/apps/sheets/lib/contract";

afterEach(cleanup);

it("offers a native create link for a first spreadsheet", () => {
  render(<SheetsEmpty query="" onClear={vi.fn()} />);
  expect(screen.getByRole("heading").textContent).toBe("No spreadsheets yet");
  expect(screen.getByRole("link", { name: "New spreadsheet" }).getAttribute("href")).toBe(
    "/sheets/new",
  );
  expect(screen.getByRole("status").getAttribute("data-variant")).toBe("first-use");
});

it("describes a search miss and clears the query", () => {
  const clear = vi.fn();
  render(<SheetsEmpty query="Budget" onClear={clear} />);
  expect(screen.getByRole("heading").textContent).toBe("No results for 'Budget'");
  fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
  expect(clear).toHaveBeenCalledOnce();
  expect(screen.queryByRole("link")).toBeNull();
});

it.each([
  false,
  true,
])("offers Retry and a way back after a load failure (offline=%s)", (offline) => {
  const retry = vi.fn();
  render(<SheetsLoadError offline={offline} onRetry={retry} message="Couldn't open your data." />);
  expect(screen.getByRole("alert").getAttribute("data-category")).toBe(
    offline ? "offline" : "unreachable",
  );
  expect(screen.getByText("Couldn't open your data.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(retry).toHaveBeenCalledOnce();
  expect(screen.getByRole("link", { name: "Back to spreadsheets" }).getAttribute("href")).toBe(
    "/sheets",
  );
});

it("explains a missing workbook and links back to the list", () => {
  render(<SheetNotFound />);
  expect(screen.getByRole("alert").getAttribute("data-category")).toBe("not-found");
  expect(screen.getByText(/spreadsheet may have been moved or deleted/)).toBeTruthy();
  expect(screen.getByRole("link", { name: "Back to spreadsheets" }).getAttribute("href")).toBe(
    "/sheets",
  );
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
});

it.each([
  [false, false],
  [false, true],
  [true, false],
  [true, true],
])("explains offline and view-only access independently (offline=%s, readOnly=%s)", (offline, readOnly) => {
  const view = render(<SheetsAccessNotice offline={offline} readOnly={readOnly} />);
  expect(!!screen.queryByText(/You're offline/)).toBe(offline);
  expect(!!screen.queryByText(/View only/)).toBe(readOnly);
  if (!offline && !readOnly) expect(view.container.childElementCount).toBe(0);
  else expect(screen.getByRole("status")).toBeTruthy();
});

// AUTHORED-BY Claude Fable 5.2
it("names an offline copy and when it was saved instead of asking to reconnect to load", () => {
  const saved = new Date("2026-11-20T09:30:00Z");
  render(<SheetsAccessNotice offline readOnly offlineCopy={saved} />);
  const notice = screen.getByRole("status");
  expect(notice.textContent).toMatch(
    /^Offline copy\. You're viewing the version saved on this device on /,
  );
  expect(notice.textContent).toMatch(/Reconnect to edit or to see newer changes\.$/);
  expect(notice.querySelector("time")?.getAttribute("datetime")).toBe("2026-11-20T09:30:00.000Z");
  expect(notice.querySelector("time")?.textContent).toBe(
    saved.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }),
  );
  expect(screen.queryByText(/Reconnect to load/)).toBeNull();
  expect(screen.queryByText(/View only/)).toBeNull();
  cleanup();
  // The browser can report a connection while the pod is still unreachable.
  render(<SheetsAccessNotice offline={false} readOnly={false} offlineCopy={saved} />);
  expect(screen.getByRole("status").textContent).toContain("Offline copy");
});

it("keeps the first-use state and its create action when the pod is empty but the search box is not", () => {
  render(<SheetsEmpty query="Budget" hasRows={false} onClear={vi.fn()} />);
  expect(screen.getByRole("heading").textContent).toBe("No spreadsheets yet");
  expect(screen.getByRole("link", { name: "New spreadsheet" })).toBeTruthy();
});

it("omits the back link on the list itself", () => {
  render(
    <SheetsLoadError offline={false} backLink={false} onRetry={vi.fn()} message="Couldn't load." />,
  );
  expect(screen.queryByRole("link", { name: "Back to spreadsheets" })).toBeNull();
});

it("shows a refused workbook as an access problem that can be retried once access changes", () => {
  const retry = vi.fn();
  render(
    <SheetsLoadError offline={false} category="forbidden" onRetry={retry} message="No access." />,
  );
  expect(screen.getByRole("alert").getAttribute("data-category")).toBe("forbidden");
  expect(screen.getByRole("heading").textContent).toBe("You don't have access to this");
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(retry).toHaveBeenCalledOnce();
});

it("shows an unusable link as a link problem with no Retry", () => {
  render(<SheetsLoadError offline category="unsupported" onRetry={vi.fn()} message="Bad link." />);
  expect(screen.getByRole("alert").getAttribute("data-category")).toBe("unsupported");
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
});

it.each([
  [new WorkbookNotFoundError("https://pod.example/sheets/a/", "forbidden"), false, "forbidden"],
  [new PrivateWorkbookError("denied"), false, "forbidden"],
  [new PrivateWorkbookError("private"), true, "forbidden"],
  [new WorkbookLinkError(), false, "unsupported"],
  [new Error("network"), true, "offline"],
  [new Error("network"), false, "unreachable"],
  [new WorkbookNotFoundError("https://pod.example/sheets/a/"), false, "unreachable"],
] as const)("classifies %o (offline=%s) as %s", (error, offline, category) => {
  expect(workbookLoadCategory(error, offline)).toBe(category);
});

// AUTHORED-BY Claude Opus 5.6
it("says why a shared spreadsheet can't be edited, and what to do about it", () => {
  const notice = (reason: "viewer" | "maybe-editor" | "unsent" | "lost", offline = false) => (
    <SheetsAccessNotice offline={offline} readOnly reason={reason}>
      <button type="button">Do it</button>
    </SheetsAccessNotice>
  );
  const view = render(notice("viewer"));
  expect(screen.getByRole("status").textContent).toContain("Ask its owner if you need to edit");
  expect(screen.getByRole("button", { name: "Do it" })).toBeTruthy();
  view.rerender(notice("maybe-editor"));
  expect(screen.getByRole("status").textContent).toContain("open it with your account to edit");
  // Work at risk interrupts: it is announced at once.
  view.rerender(notice("unsent"));
  expect(view.getByRole("alert").textContent).toContain("never received");
  view.rerender(notice("lost"));
  expect(screen.getByRole("alert").textContent).toContain("your latest changes aren't saved");
});

it("says whose spreadsheet it is, with the host beside a name the pod chose", () => {
  const notice = (props: Partial<Parameters<typeof SheetsAccessNotice>[0]>) => {
    cleanup();
    render(<SheetsAccessNotice offline={false} readOnly={false} {...props} />);
    return screen.getByRole("status").textContent;
  };
  const host = "maya.example";
  expect(notice({ from: { host }, readOnly: true, reason: "viewer" })).toMatch(
    /^From maya\.example\.View only\. /,
  );
  expect(notice({ from: { host, owner: "Maya" }, readOnly: true, reason: "viewer" })).toMatch(
    /^From Maya \(maya\.example\)\.View only\. /,
  );
  expect(notice({ from: { host, owner: "Maya" } })).toBe(
    "From Maya (maya.example). Your changes go to their copy.",
  );
});
