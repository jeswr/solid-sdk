// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
// Reuse suite-ui's installed DOM tools, as the existing Drive UI tests do.
import { createRequire } from "node:module";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, h } from "./drive-ui-dom";

const requireUi = createRequire(
  new URL("../../../packages/suite-ui/package.json", import.meta.url),
);
const { cleanup, fireEvent, render, screen, waitFor, within } = requireUi(
  "@testing-library/react",
) as typeof import("../../../packages/suite-ui/node_modules/@testing-library/react");
const axe = requireUi(
  "axe-core",
) as typeof import("../../../packages/suite-ui/node_modules/axe-core");
const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
const shell = vi.hoisted(() => ({ source: null as unknown }));
vi.mock("../src/shell/search/search-context", async (original) => ({
  ...(await original<object>()),
  useOptionalShellSearchSource: () => shell.source,
}));

import { ShellSearchFixture } from "../src/app/dev/components/global-search/fixture";
import {
  type SearchResponse,
  type SearchResult,
  type SearchSource,
  searchPageHref,
} from "../src/shell/lib/search-results";
import { AppSearch } from "../src/shell/search/app-search";
import { CommandPalette } from "../src/shell/search/command-palette";
import { GlobalSearch } from "../src/shell/search/global-search";
import { paletteCreateActions } from "../src/shell/search/palette-sources";
import { SearchResultsView } from "../src/shell/search/results-view";
import { ShortcutHelpSheet } from "../src/shell/shortcuts/help-sheet";
import { ShortcutsProvider, useShortcut } from "../src/shell/shortcuts/provider";

beforeEach(() => {
  localStorage.clear();
  push.mockClear();
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: false, addEventListener() {}, removeEventListener() {} })),
  );
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  window.HTMLElement.prototype.scrollTo = vi.fn();
});
afterEach(() => {
  cleanup();
  shell.source = null;
});

const items: SearchResult[] = [
  ...Array.from(
    { length: 8 },
    (_, index): SearchResult => ({
      id: `file-${index}`,
      title: `Project file ${index}`,
      type: "file",
      app: "drive",
      href: `/drive/${index}`,
    }),
  ),
  { id: "document", title: "Project plan", type: "document", app: "docs", href: "/docs" },
  { id: "task", title: "Project checklist", type: "task", app: "tasks", href: "/tasks" },
  { id: "person", title: "Project person", type: "person", app: "contacts", href: "/contacts" },
  { id: "data", title: "Project data", type: "data", app: "home", href: "/home" },
];
const source: SearchSource = {
  async search(query, { scope }) {
    return {
      results: items.filter(
        (item) => (!scope || item.app === scope) && item.title.toLowerCase().includes(query),
      ),
      source: "local",
      serverSearch: false,
    };
  },
};
async function accessible() {
  // Pixel contrast and viewport layout are checked by the six Playwright projects.
  const result = await axe.run(document.body, { rules: { "color-contrast": { enabled: false } } });
  expect(
    result.violations.filter(
      (violation) => violation.impact === "serious" || violation.impact === "critical",
    ),
  ).toEqual([]);
}
function key(value: string, modifiers: KeyboardEventInit = {}) {
  fireEvent.keyDown(document.activeElement ?? document.body, { key: value, ...modifiers });
}

it("groups and caps local suggestions, changes scope while editing, and saves and clears recents", async () => {
  const onOpen = vi.fn();
  render(
    h(ShortcutsProvider, {
      platform: "Linux",
      children: h(GlobalSearch, {
        source,
        scope: { app: "drive", label: "Drive" },
        onOpen,
        onSeeAll: vi.fn(),
      }),
    }),
  );
  const input = screen.getByRole("combobox");
  await act(() => input.focus());
  fireEvent.change(input, { target: { value: "project" } });
  await waitFor(() => expect(screen.getByRole("group", { name: "Files" })).toBeTruthy());
  expect(within(screen.getByRole("group", { name: "Files" })).getAllByRole("option")).toHaveLength(
    5,
  );
  // This app's matches come first; the rest of the suite follows in one short group.
  expect(screen.queryByRole("group", { name: "Documents" })).toBeNull();
  const elsewhere = screen.getByRole("group", { name: "In other apps" });
  expect(within(elsewhere).getAllByRole("option")).toHaveLength(4);
  key("F", { ctrlKey: true, shiftKey: true });
  await waitFor(() => expect(screen.getByRole("group", { name: "Documents" })).toBeTruthy());
  expect(screen.queryByRole("group", { name: "In other apps" })).toBeNull();
  await accessible();
  key("ArrowDown");
  key("Enter");
  expect(onOpen).toHaveBeenCalledWith(items[0]);
  expect(JSON.parse(localStorage.getItem("suite.recentSearches.v1") as string)).toEqual([
    "project",
  ]);
  fireEvent.change(input, { target: { value: "" } });
  fireEvent.focus(input);
  expect(screen.getByRole("listbox", { name: "Recent searches" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Clear recent searches" }));
  expect(localStorage.getItem("suite.recentSearches.v1")).toBeNull();
});

it("aborts stale queries and ignores late completions even when a source ignores its signal", async () => {
  const pending: { signal: AbortSignal; resolve: (response: SearchResponse) => void }[] = [];
  const slow: SearchSource = {
    search(_query, { signal }) {
      return new Promise((resolve) => pending.push({ signal, resolve }));
    },
  };
  render(h(GlobalSearch, { source: slow, onOpen: vi.fn(), onSeeAll: vi.fn() }));
  const input = screen.getByRole("combobox");
  await act(() => input.focus());
  fireEvent.change(input, { target: { value: "older" } });
  await waitFor(() => expect(pending).toHaveLength(1));
  fireEvent.change(input, { target: { value: "newer" } });
  await waitFor(() => expect(pending).toHaveLength(2));
  expect(pending[0]?.signal.aborted).toBe(true);
  await act(() =>
    pending[1]?.resolve({
      results: [items[8] as SearchResult],
      source: "local",
      serverSearch: false,
    }),
  );
  expect(screen.getByRole("option", { name: /^Project plan/ })).toBeTruthy();
  await act(() =>
    pending[0]?.resolve({
      results: [items[0] as SearchResult],
      source: "local",
      serverSearch: false,
    }),
  );
  expect(screen.queryByRole("option", { name: /^Project file 0/ })).toBeNull();
  await accessible();
});

it("goes back to where the person was when Escape leaves the header search", async () => {
  // Escape used to drop focus on the page body, so the next Tab began at the top again.
  render(
    h(
      "div",
      null,
      h("button", { type: "button" }, "A task"),
      h(GlobalSearch, { source, onOpen: vi.fn(), onSeeAll: vi.fn() }),
    ),
  );
  const task = screen.getByRole("button", { name: "A task" });
  const input = screen.getByRole("combobox");
  task.focus();
  input.focus();
  key("Escape");
  expect(document.activeElement).toBe(task);
  // Coming back from one of its own suggestions does not count as somewhere new.
  input.focus();
  fireEvent.focus(input, { relatedTarget: input });
  key("Escape");
  expect(document.activeElement).toBe(task);
  input.focus();
  task.remove();
  key("Escape");
  expect(document.activeElement).toBe(document.body);
});

it("opens the mobile sheet and returns focus to its Search trigger on Escape", async () => {
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: true, addEventListener() {}, removeEventListener() {} })),
  );
  render(h(GlobalSearch, { source, onOpen: vi.fn(), onSeeAll: vi.fn() }));
  const trigger = screen.getByRole("button", { name: "Search" });
  await act(() => trigger.focus());
  fireEvent.click(trigger);
  const input = screen.getByRole("combobox");
  await waitFor(() => expect(document.activeElement).toBe(input));
  fireEvent.change(input, { target: { value: "project" } });
  await waitFor(() => expect(screen.getByRole("group", { name: "Files" })).toBeTruthy());
  await accessible();
  key("Escape");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(document.activeElement).toBe(trigger);
});

it("returns from the mobile sheet to where the person was when a key opened it", async () => {
  // The search key presses the button without moving there first.
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: true, addEventListener() {}, removeEventListener() {} })),
  );
  render(
    h(
      "div",
      null,
      h("button", { type: "button" }, "A task"),
      h(GlobalSearch, { source, onOpen: vi.fn(), onSeeAll: vi.fn() }),
    ),
  );
  const task = screen.getByRole("button", { name: "A task" });
  const trigger = screen.getByRole("button", { name: "Search" });
  const openAndClose = async () => {
    fireEvent.click(trigger);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("combobox")));
    key("Escape");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  };
  await act(() => task.focus());
  await openAndClose();
  expect(document.activeElement).toBe(task);
  // From nowhere in particular, the button is the place to go on from.
  await act(() => task.blur());
  await openAndClose();
  expect(document.activeElement).toBe(trigger);
});

it("shows Calendar by default and gates an explicit backlog fixture", async () => {
  render(h(ShellSearchFixture, { component: "command-palette" }));
  const state = screen.getByLabelText("Fixture state");
  const trigger = screen.getByRole("button", { name: "Open command palette" });
  fireEvent.click(trigger);
  expect(screen.getByRole("option", { name: /^Calendar/ }).getAttribute("href")).toBe("/calendar");
  key("Escape");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  fireEvent.change(state, { target: { value: "backlog" } });
  fireEvent.click(trigger);
  expect(screen.queryByRole("option", { name: /^Calendar/ })).toBeNull();
  expect(screen.getByRole("option", { name: /^Drive/ })).toBeTruthy();
  key("Escape");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  fireEvent.change(state, { target: { value: "backlog-visible" } });
  fireEvent.click(trigger);
  expect(screen.getByRole("option", { name: /^Calendar/ })).toBeTruthy();
});

it("filters palette actions, navigates on Enter and returns focus", async () => {
  function Harness() {
    const [open, setOpen] = useState(false);
    return h(
      "main",
      null,
      h("button", { onClick: () => setOpen(true) }, "Open palette"),
      h(CommandPalette, {
        open,
        onOpenChange: setOpen,
        onSearch: vi.fn(),
        createActions: [{ id: "create", label: "New document", run: vi.fn() }],
        recent: [{ id: "recent", title: "Planning notes", href: "/docs", app: "docs" }],
      }),
    );
  }
  render(h(Harness));
  const trigger = screen.getByRole("button", { name: "Open palette" });
  await act(() => trigger.focus());
  fireEvent.click(trigger);
  const dialog = screen.getByRole("dialog");
  await accessible();
  const input = within(dialog).getByRole("combobox");
  fireEvent.change(input, { target: { value: "Drive" } });
  await waitFor(() => expect(within(dialog).getAllByRole("option")).toHaveLength(2));
  const link = within(dialog).getByRole("option", { name: /^Drive/ });
  link.setAttribute("href", "#native-navigation");
  expect(fireEvent.click(link, { ctrlKey: true })).toBe(true);
  expect(push).not.toHaveBeenCalled();
  expect(screen.getByRole("dialog")).toBeTruthy();
  link.setAttribute("href", "/drive");
  fireEvent.keyDown(input, { key: "Enter" });
  expect(push).toHaveBeenCalledWith("/drive");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(document.activeElement).toBe(trigger);
});

// AUTHORED-BY Claude Opus 5.5
it("a combobox trigger suppresses single-key shortcuts but not Cmd/Ctrl ones (PR 620 F11)", () => {
  const single = vi.fn();
  const primary = vi.fn();
  function Harness() {
    useShortcut({ id: "single", keys: "x", label: "Single", group: "Drive", run: single });
    useShortcut({
      id: "primary",
      keys: "Cmd/Ctrl+J",
      label: "Primary",
      group: "Drive",
      run: primary,
    });
    return h("button", { role: "combobox", "aria-expanded": false, "aria-label": "Mail account" });
  }
  render(h(ShortcutsProvider, { platform: "Linux x86_64", children: h(Harness) }));
  const trigger = screen.getByRole("combobox", { name: "Mail account" });
  trigger.focus();
  fireEvent.keyDown(trigger, { key: "x" });
  expect(single).not.toHaveBeenCalled();
  fireEvent.keyDown(trigger, { key: "j", ctrlKey: true });
  expect(primary).toHaveBeenCalledTimes(1);
});

it("resolves scopes, evaluates guards, unregisters, suppresses editable targets and filters help", async () => {
  const global = vi.fn();
  const app = vi.fn();
  const editor = vi.fn();
  function Editor() {
    useShortcut({
      id: "editor",
      keys: "x",
      label: "Editor",
      group: "Drive",
      scope: "editor",
      run: editor,
    });
    return null;
  }
  function Harness() {
    const [enabled, setEnabled] = useState(true);
    const [mounted, setMounted] = useState(true);
    const [help, setHelp] = useState(false);
    useShortcut({ id: "global", keys: "x", label: "Global action", group: "Global", run: global });
    useShortcut({
      id: "app",
      keys: "x",
      label: "App action",
      group: "Drive",
      when: () => enabled,
      run: app,
    });
    return h(
      "main",
      null,
      h("button", { onClick: () => setMounted(false) }, "Remove editor"),
      h("button", { onClick: () => setEnabled(false) }, "Disable app"),
      h("button", { onClick: () => setHelp(true) }, "Help"),
      mounted && h(Editor),
      h("input", { "aria-label": "Input" }),
      h("textarea", { "aria-label": "Text area" }),
      h("select", { "aria-label": "Select" }, h("option", null, "Option")),
      h("div", { contentEditable: true, "aria-label": "Editor" }),
      h("div", { role: "textbox", tabIndex: 0, "aria-label": "Textbox" }),
      h("div", { "data-shortcuts": "off" }, h("button", null, "Off")),
      h(ShortcutHelpSheet, { open: help, onOpenChange: setHelp }),
    );
  }
  render(h(ShortcutsProvider, { children: h(Harness) }));
  key("x");
  expect(editor).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText("Remove editor"));
  key("x");
  expect(app).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText("Disable app"));
  key("x");
  expect(global).toHaveBeenCalledTimes(1);
  for (const target of [
    screen.getByLabelText("Input"),
    screen.getByLabelText("Text area"),
    screen.getByLabelText("Select"),
    screen.getByLabelText("Editor"),
    screen.getByLabelText("Textbox"),
    screen.getByRole("button", { name: "Off" }),
  ])
    fireEvent.keyDown(target, { key: "x" });
  expect(global).toHaveBeenCalledTimes(1);
  const trigger = screen.getByRole("button", { name: "Help" });
  await act(() => trigger.focus());
  fireEvent.click(trigger);
  const dialog = screen.getByRole("dialog");
  await accessible();
  fireEvent.change(within(dialog).getByLabelText("Find a shortcut"), {
    target: { value: "sidebar" },
  });
  expect(within(dialog).getByText("Toggle sidebar")).toBeTruthy();
  fireEvent.keyDown(within(dialog).getByLabelText("Find a shortcut"), { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(document.activeElement).toBe(trigger);
});

it("lists only the app binding when it shadows a global key (PR 620 F8)", () => {
  function Bindings() {
    useShortcut({
      id: "search",
      keys: "/",
      label: "Focus global search",
      group: "Global",
      run: vi.fn(),
    });
    useShortcut({
      id: "chat.search",
      keys: "/",
      label: "Focus chat search",
      group: "Chat",
      run: vi.fn(),
    });
    useShortcut({ id: "help", keys: "?", label: "Show shortcuts", group: "Global", run: vi.fn() });
    return null;
  }
  render(
    h(ShortcutsProvider, {
      children: [
        h(Bindings, { key: "b" }),
        h(ShortcutHelpSheet, { key: "s", open: true, onOpenChange: vi.fn() }),
      ],
    }),
  );
  const dialog = screen.getByRole("dialog", { name: "Keyboard shortcuts" });
  expect(within(dialog).queryByText("Focus global search")).toBeNull();
  expect(within(dialog).getByText("Focus chat search")).toBeTruthy();
  expect(within(dialog).getByText("Show shortcuts")).toBeTruthy();
});

it("omits the sidebar shortcut from help on a page without a sidebar", () => {
  render(
    h(ShortcutsProvider, {
      children: h(ShortcutHelpSheet, { open: true, onOpenChange: vi.fn(), hasSidebar: false }),
    }),
  );
  const dialog = screen.getByRole("dialog", { name: "Keyboard shortcuts" });
  expect(within(dialog).queryByText("Toggle sidebar")).toBeNull();
  expect(within(dialog).getByText("Toggle details pane")).toBeTruthy();
});

it("virtualizes large result sets and filters them without losing relevance order", async () => {
  const many = Array.from(
    { length: 200 },
    (_, index): SearchResult => ({
      id: `item-${index}`,
      title: `Item ${index}`,
      type: index % 2 ? "document" : "file",
      app: index % 2 ? "docs" : "drive",
      href: `/drive/${index}`,
    }),
  );
  render(h(SearchResultsView, { query: "item", results: many }));
  expect(screen.getAllByRole("listitem")).toHaveLength(22);
  const viewport = screen.getByRole("region", { name: "Scrollable search results" });
  fireEvent.scroll(viewport, { target: { scrollTop: 8000 } });
  expect(screen.getAllByRole("listitem")[0]?.getAttribute("aria-posinset")).toBe("123");
  fireEvent.change(screen.getByLabelText("Type"), { target: { value: "document" } });
  expect(screen.getByRole("status").textContent).toBe("100 results");
  expect(screen.getAllByRole("link")[0]?.textContent).toContain("Item 1");
  await accessible();
});

it("keeps the place in the list while fuller answers arrive", async () => {
  const many = (prefix: string, length: number) =>
    Array.from(
      { length },
      (_, index): SearchResult => ({
        id: `${prefix}-${index}`,
        title: `${prefix} ${index}`,
        type: "file",
        app: "drive",
        href: `/drive/${prefix}/${index}`,
      }),
    );
  const items = many("item", 200);
  const view = render(h(SearchResultsView, { query: "item", results: items }));
  const viewport = screen.getByRole("region", { name: "Scrollable search results" });
  const first = () => screen.getAllByRole("listitem")[0];
  fireEvent.scroll(viewport, { target: { scrollTop: 6410 } });
  vi.mocked(viewport.scrollTo).mockClear();
  // The same answer again.
  view.rerender(h(SearchResultsView, { query: "item", results: [...items] }));
  expect(viewport.scrollTop).toBe(6410);
  expect(first()?.getAttribute("aria-posinset")).toBe("98");
  // Three better matches above: the same rows stay in view, at the same height.
  view.rerender(h(SearchResultsView, { query: "item", results: [...many("new", 3), ...items] }));
  expect(viewport.scrollTop).toBe(6410 + 3 * 64);
  expect(first()?.textContent).toContain("item 97");
  expect(viewport.scrollTo).not.toHaveBeenCalled();
  view.rerender(h(SearchResultsView, { query: "other", results: items }));
  expect(viewport.scrollTo).toHaveBeenCalledWith(0, 0);
});

it("keeps the same item highlighted while more results arrive above it", async () => {
  const onOpen = vi.fn();
  const onSeeAll = vi.fn();
  const [late, picked, last] = items as [SearchResult, SearchResult, SearchResult];
  const answers = [
    [picked, last],
    [late, picked, last],
    [late, last],
  ];
  let step = 0;
  const growing: SearchSource = {
    search: async () => ({
      results: answers[Math.min(step, 2)] as SearchResult[],
      source: "local",
      serverSearch: false,
      indexing: true,
    }),
  };
  const view = render(h(GlobalSearch, { source: growing, onOpen, onSeeAll }));
  const input = screen.getByRole("combobox");
  await act(() => input.focus());
  fireEvent.change(input, { target: { value: "project" } });
  await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(3));
  key("ArrowDown");
  const selected = () =>
    screen
      .queryAllByRole("option")
      .find((option) => option.getAttribute("aria-selected") === "true");
  expect(selected()?.textContent).toContain(picked.title);
  step = 1;
  await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(4), { timeout: 3000 });
  expect(selected()?.textContent).toContain(picked.title);
  expect(input.getAttribute("aria-activedescendant")).toBe(selected()?.id);
  key("ArrowDown");
  expect(selected()?.textContent).toContain(last.title);
  key("ArrowUp");
  // Gone from the answer: nothing else takes its place.
  step = 2;
  await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(3), { timeout: 3000 });
  expect(selected()).toBeUndefined();
  step = 1;
  await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(4), { timeout: 3000 });
  key("Enter");
  expect(onOpen).toHaveBeenCalledExactlyOnceWith(picked);
  view.unmount();
});

it("announces errors and empty results, and lets ArrowUp select See all results", async () => {
  const onSeeAll = vi.fn();
  const failed: SearchSource = {
    async search() {
      throw new Error("Synthetic failure");
    },
  };
  const empty: SearchSource = {
    async search() {
      return { results: [], source: "local", serverSearch: false };
    },
  };
  const view = render(h(GlobalSearch, { source: failed, onOpen: vi.fn(), onSeeAll }));
  const input = screen.getByRole("combobox");
  await act(() => input.focus());
  fireEvent.change(input, { target: { value: "missing" } });
  expect(screen.getByText("Searching…").getAttribute("role")).toBe("status");
  await waitFor(() =>
    expect(screen.getByText("Search couldn't finish. Try another search.")).toBeTruthy(),
  );
  await accessible();
  view.rerender(h(GlobalSearch, { source: empty, onOpen: vi.fn(), onSeeAll }));
  await waitFor(() => expect(screen.getByText("No results for “missing”")).toBeTruthy());
  key("ArrowUp");
  expect(
    screen.getByRole("option", { name: "See all results" }).getAttribute("aria-selected"),
  ).toBe("true");
  key("Enter");
  expect(onSeeAll).toHaveBeenCalledWith("missing", undefined);
  expect(screen.queryByRole("listbox")).toBeNull();
});

const answer = (results: SearchResult[], extra: Partial<SearchResponse> = {}): SearchSource => ({
  search: async () => ({ results, source: "local", serverSearch: false, ...extra }),
});

it("says when nothing in this app matches, and when the answer may be incomplete", async () => {
  const props = {
    scope: { app: "drive", label: "Drive" } as const,
    onOpen: vi.fn(),
    onSeeAll: vi.fn(),
  };
  const plan = items[8] as SearchResult;
  const view = render(h(GlobalSearch, { ...props, source: answer([plan], { partial: true }) }));
  const input = screen.getByRole("combobox");
  await act(() => input.focus());
  fireEvent.change(input, { target: { value: "plan" } });
  await waitFor(() => expect(screen.getByText("Nothing in Drive matches.")).toBeTruthy());
  expect(screen.getByRole("group", { name: "In other apps" })).toBeTruthy();
  expect(screen.getByText(/^Only part of your storage/)).toBeTruthy();
  view.rerender(h(GlobalSearch, { ...props, source: answer([], { indexing: true }) }));
  await waitFor(() =>
    expect(screen.getByText(/yet. Your storage is still being indexed/)).toBeTruthy(),
  );
  expect(screen.queryByText("Nothing in Drive matches.")).toBeNull();
});

it("shows no scope chip without a scope, and keeps the page's query in the box", async () => {
  const search = vi.fn(source.search);
  render(
    h(GlobalSearch, { source: { search }, query: "project", onOpen: vi.fn(), onSeeAll: vi.fn() }),
  );
  expect(screen.queryByRole("button")).toBeNull();
  const input = screen.getByRole("combobox") as HTMLInputElement;
  expect(input.value).toBe("project");
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(search).not.toHaveBeenCalled();
  await act(() => input.focus());
  await waitFor(() => expect(search).toHaveBeenCalled());
});

it("offers the whole suite under an app's own search box", async () => {
  const onSubmit = vi.fn();
  render(
    h(AppSearch, {
      app: "drive",
      search: {
        placeholder: "Search in Drive",
        action: "/drive/search",
        scopeLabel: "in Drive",
        onSubmit,
      },
    }),
  );
  const input = screen.getByRole("combobox", { name: "Search in Drive" }) as HTMLInputElement;
  await act(() => input.focus());
  expect(input.getAttribute("aria-expanded")).toBe("false");
  fireEvent.change(input, { target: { value: " tea & cake " } });
  expect(input.getAttribute("aria-expanded")).toBe("true");
  const link = screen.getByRole("option", { name: "Search all of Solid Suite for “tea & cake”" });
  expect(link.getAttribute("href")).toBe("/search?q=tea+%26+cake");
  await accessible();
  // Opened in a new tab, the search here stays as it was.
  link.addEventListener("click", (event) => event.preventDefault(), { once: true });
  fireEvent.click(link, { ctrlKey: true });
  expect(link.isConnected).toBe(true);
  // The box keeps the focus and names the option the arrows are on.
  key("ArrowDown");
  expect(document.activeElement).toBe(input);
  expect(input.getAttribute("aria-activedescendant")).toBe(link.id);
  key("Escape");
  expect(screen.queryByRole("option")).toBeNull();
  expect(input.hasAttribute("aria-activedescendant")).toBe(false);
  key("ArrowDown");
  expect(screen.getAllByRole("option")).toHaveLength(1);
  fireEvent.change(input, { target: { value: "tea" } });
  fireEvent.submit(input);
  expect(onSubmit).toHaveBeenCalledWith("tea");
  expect(screen.queryByRole("option")).toBeNull();
  expect(input.value).toBe("tea");
});

it("shows the address's app filter and clears every filter, and the address, at once", async () => {
  const onAppChange = vi.fn();
  const props = { query: "project", results: items, onAppChange };
  const view = render(h(SearchResultsView, { ...props, app: "drive" }));
  const app = screen.getByLabelText("App") as HTMLSelectElement;
  expect(app.value).toBe("drive");
  expect(screen.getByRole("status").textContent).toBe("8 results");
  const toggle = screen.getByRole("button", { name: "Filters (1)" });
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(toggle);
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  fireEvent.change(screen.getByLabelText("Type"), { target: { value: "document" } });
  fireEvent.click(screen.getAllByRole("button", { name: "Clear filters" })[0] as HTMLElement);
  expect(onAppChange).toHaveBeenLastCalledWith(undefined);
  view.rerender(h(SearchResultsView, props));
  expect(app.value).toBe("any");
  expect(screen.getByRole("status").textContent).toBe("12 results");
  fireEvent.change(app, { target: { value: "docs" } });
  expect(onAppChange).toHaveBeenLastCalledWith("docs");
  expect(screen.getByRole("status").textContent).toBe("1 result");
});

it("words an empty results page by how much was searched", () => {
  const view = render(h(SearchResultsView, { query: "tea", results: [], indexing: true }));
  expect(screen.getByRole("status").textContent).toContain("still being indexed");
  view.rerender(h(SearchResultsView, { query: "tea", results: [], partial: true }));
  expect(screen.getByRole("status").textContent).toContain("in the part of your storage");
  view.rerender(h(SearchResultsView, { query: "tea", results: [] }));
  expect(screen.getByRole("status").textContent).toBe("No results for “tea”");
});

it("describes a row by its app, its folder or matching text, and a short date", () => {
  const year = new Date().getFullYear();
  const rows: SearchResult[] = [
    { ...(items[0] as SearchResult), parent: "My Drive / Work", modified: new Date(year, 1, 3) },
    { ...(items[8] as SearchResult), detail: "Launch in May", modified: new Date(year - 1, 1, 3) },
  ];
  render(h(SearchResultsView, { query: "project", results: rows }));
  const [file, document] = screen.getAllByRole("link").map((link) => link.textContent);
  expect(file).toContain("Drive · My Drive / Work");
  expect(file).not.toContain(String(year));
  expect(document).toContain("Docs · Launch in May");
  expect(document).toContain(String(year - 1));
});

it("shows matching items in the palette, after its actions and with Recent and Create first", async () => {
  const drive = {
    ...(items[0] as SearchResult),
    id: "drive-item",
    title: "Drive times",
    href: "/drive/x",
  };
  render(
    h(CommandPalette, {
      open: true,
      onOpenChange: vi.fn(),
      onSearch: vi.fn(),
      source: answer([drive], { partial: true }),
      createActions: [{ id: "create", label: "New document", run: vi.fn() }],
      recent: [{ id: "recent", title: "Planning notes", href: "/docs", app: "docs" }],
    }),
  );
  const input = screen.getByRole("combobox");
  const groups = screen.getAllByRole("group").map((group) => group.getAttribute("aria-labelledby"));
  expect(
    groups.map((id) => document.getElementById(id as string)?.textContent).slice(0, 3),
  ).toEqual(["Recent", "Create", "Go to"]);
  fireEvent.change(input, { target: { value: "drive" } });
  const item = await waitFor(() => screen.getByRole("option", { name: /^Drive times/ }));
  await accessible();
  expect(screen.getByText(/^Only part of your storage/)).toBeTruthy();
  const app = screen.getByRole("option", { name: /^Drive/, selected: true });
  expect(app).not.toBe(item);
  fireEvent.click(item);
  expect(push).toHaveBeenCalledWith("/drive/x");
});

it("finds a create action by the words people use for it", async () => {
  const createActions = paletteCreateActions(push);
  render(
    h(CommandPalette, { open: true, onOpenChange: vi.fn(), onSearch: vi.fn(), createActions }),
  );
  const input = screen.getByRole("combobox");
  for (const [typed, label] of [
    ["new event", "New event"],
    ["compose", "New email"],
    ["new sheet", "New spreadsheet"],
    ["new deck", "New presentation"],
  ] as const) {
    fireEvent.change(input, { target: { value: typed } });
    await waitFor(() =>
      expect(screen.getByRole("option", { selected: true }).textContent).toBe(label),
    );
  }
});

it("offers what the words can make in a phone's search, and leaves it to the palette elsewhere", async () => {
  const phone = (matches: boolean) => {
    const media = vi.fn(() => ({ matches, addEventListener() {}, removeEventListener() {} }));
    vi.stubGlobal("matchMedia", media);
    vi.spyOn(window, "matchMedia").mockImplementation(media as unknown as typeof matchMedia);
  };
  const type = async (value: string) => {
    const input = await screen.findByRole("combobox");
    await act(() => input.focus());
    fireEvent.change(input, { target: { value } });
  };
  const made = (name: string) =>
    within(screen.getByRole("group", { name: "Create" })).getByRole("option", { name });
  const global = { source: answer([]), onOpen: vi.fn(), onSeeAll: vi.fn() };
  phone(true);
  const shared = render(h(GlobalSearch, global));
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
  await type("new presentation");
  fireEvent.click(made("New presentation"));
  expect(global.onOpen).toHaveBeenCalledWith(
    expect.objectContaining({ href: "/slides?create=presentation" }),
  );
  shared.unmount();

  shell.source = answer([]);
  const search = { placeholder: "Search in Mail", action: "/mail", scopeLabel: "in Mail" };
  const app = render(h(AppSearch, { app: "mail", search }));
  fireEvent.click(screen.getByRole("button", { name: "Search in Mail" }));
  await type("compose");
  expect(made("New email").getAttribute("href")).toBe("/mail/compose");
  await accessible();
  app.unmount();

  phone(false);
  render(h(GlobalSearch, global));
  await type("new presentation");
  expect(screen.queryByRole("group", { name: "Create" })).toBeNull();
  vi.mocked(window.matchMedia).mockRestore();
});

it("tells recent items with one name apart, and says which app each is in", async () => {
  render(
    h(CommandPalette, {
      open: true,
      onOpenChange: vi.fn(),
      onSearch: vi.fn(),
      recent: [
        { id: "/slides?deck=a", title: "Launch", href: "/slides?deck=a", app: "slides" },
        { id: "/slides?deck=b", title: "Launch", href: "/slides?deck=b", app: "slides" },
        { id: "/docs/d/c", title: "Launch", href: "/docs/d/c", app: "docs" },
      ],
    }),
  );
  const rows = () => screen.getAllByRole("option", { name: /Launch/ });
  expect(rows().map((row) => row.textContent)).toEqual([
    "LaunchSlides",
    "LaunchSlides",
    "LaunchDocs",
  ]);
  expect(rows().filter((row) => row.getAttribute("aria-selected") === "true")).toHaveLength(1);
  const input = screen.getByRole("combobox");
  // An address isn't something to find a row by.
  fireEvent.change(input, { target: { value: "deck" } });
  await waitFor(() => expect(screen.queryByRole("option", { name: /Launch/ })).toBeNull());
  fireEvent.change(input, { target: { value: "launch docs" } });
  await waitFor(() => expect(rows()).toHaveLength(1));
});

it("lists what an app finds itself at once, without asking the shared search", async () => {
  const search = vi.fn(source.search);
  shell.source = { search };
  const suggest = vi.fn((query: string) =>
    items.filter(({ title }) => title.toLowerCase().includes(query)),
  );
  render(
    h(AppSearch, {
      app: "money",
      search: { placeholder: "Search in Money", action: "/money", scopeLabel: "in Money", suggest },
    }),
  );
  const input = screen.getByRole("combobox", { name: "Search in Money" });
  await act(() => input.focus());
  expect(suggest).not.toHaveBeenCalled();
  fireEvent.input(input, { target: { value: "project " } });
  // No wait: it is there with the key that was pressed.
  const own = within(screen.getByRole("group", { name: "Matches in Money" })).getAllByRole(
    "option",
  );
  expect(own).toHaveLength(6);
  expect(suggest).toHaveBeenLastCalledWith("project");
  key("ArrowDown");
  expect(input.getAttribute("aria-activedescendant")).toBe(own[0]?.id);
  fireEvent.input(input, { target: { value: "nothing like it" } });
  expect(screen.queryByRole("group", { name: "Matches in Money" })).toBeNull();
  expect(screen.getByRole("option", { name: /^Search all of Solid Suite/ })).toBeTruthy();
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(search).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "in Money, remove scope" }));
  fireEvent.input(screen.getByRole("combobox"), { target: { value: "project" } });
  expect(screen.queryByRole("group", { name: "Matches in Money" })).toBeNull();
  // The whole suite is the shared search's to look through.
  await waitFor(() => expect(search).toHaveBeenCalledOnce());
});

it("lists the app's own matches while typing, and its chip widens the search", async () => {
  const search = vi.fn(source.search);
  const onSubmit = vi.fn();
  const box = { placeholder: "Search bookmarks", action: "/bookmarks", scopeLabel: "in Bookmarks" };
  shell.source = { search };
  render(h(AppSearch, { app: "docs", search: { ...box, onSubmit } }));
  const input = screen.getByRole("combobox", { name: "Search bookmarks" });
  await act(() => input.focus());
  fireEvent.change(input, { target: { value: "project" } });
  const matches = await screen.findByRole("group", { name: "Matches in Bookmarks" });
  expect(search.mock.lastCall?.[1].scope).toBe("docs");
  const own = within(matches).getAllByRole("option");
  expect(own.length).toBeGreaterThan(0);
  expect(screen.getByRole("status").textContent).toBe(`${own.length} result`);
  await accessible();
  key("ArrowDown");
  expect(own[0]?.getAttribute("aria-selected")).toBe("true");
  const opened = vi.fn((event: Event) => event.preventDefault());
  own[0]?.addEventListener("click", opened);
  key("Enter");
  expect(opened).toHaveBeenCalledOnce();
  expect(onSubmit).not.toHaveBeenCalled();
  expect(screen.queryByRole("listbox")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "in Bookmarks, remove scope" }));
  const everywhere = screen.getByRole("combobox", { name: "Search everywhere" });
  fireEvent.change(everywhere, { target: { value: "project" } });
  await screen.findByRole("group", { name: "Matches everywhere" });
  expect(search.mock.lastCall?.[1].scope).toBeUndefined();
  fireEvent.submit(everywhere);
  expect(onSubmit).not.toHaveBeenCalled();
  expect(push).toHaveBeenCalledWith("/search?q=project");
  fireEvent.click(screen.getByRole("button", { name: "Everywhere, search only in Bookmarks" }));
  expect(screen.getByRole("combobox", { name: "Search bookmarks" })).toBeTruthy();
});

it("tells a page that filters itself what is typed, and lists no second copy of its matches", async () => {
  const search = vi.fn(source.search);
  const onChange = vi.fn();
  shell.source = { search };
  const box = { placeholder: "Search", action: "/contacts", scopeLabel: "in Contacts", onChange };
  render(h(AppSearch, { app: "contacts", search: box }));
  const input = screen.getByRole("combobox");
  await act(() => input.focus());
  fireEvent.change(input, { target: { value: "project" } });
  expect(onChange).toHaveBeenLastCalledWith("project");
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(search).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "in Contacts, remove scope" }));
  fireEvent.change(input, { target: { value: "projec" } });
  await screen.findByRole("group", { name: "Matches everywhere" });
  expect(onChange).not.toHaveBeenCalledWith("projec");
});

it("stops filtering the page while the search is for everything, and filters it again after", async () => {
  shell.source = answer([]);
  const filtered = vi.fn();
  function Page() {
    const [query, setQuery] = useState("");
    filtered(query);
    const box = { placeholder: "Search", action: "/contacts", scopeLabel: "in Contacts", query };
    return h(AppSearch, { app: "contacts", search: { ...box, onChange: setQuery } });
  }
  render(h(Page));
  const input = screen.getByRole("combobox") as HTMLInputElement;
  await act(() => input.focus());
  fireEvent.change(input, { target: { value: "project" } });
  expect(filtered).toHaveBeenLastCalledWith("project");
  fireEvent.click(screen.getByRole("button", { name: "in Contacts, remove scope" }));
  expect(filtered).toHaveBeenLastCalledWith("");
  // The words stay for the wider search.
  expect(input.value).toBe("project");
  fireEvent.click(screen.getByRole("button", { name: "Everywhere, search only in Contacts" }));
  expect(filtered).toHaveBeenLastCalledWith("project");
});

it("follows an app's own search address, and an app can leave out its matches", async () => {
  const search = vi.fn(source.search);
  shell.source = { search };
  const box = { placeholder: "Search", action: "/drive/search", scopeLabel: "in Drive" };
  render(h(AppSearch, { app: "drive", search: { ...box, query: "project", suggest: false } }));
  const input = screen.getByRole("combobox") as HTMLInputElement;
  expect(input.value).toBe("project");
  await act(() => input.focus());
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(search).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: "a b" } });
  fireEvent.submit(input);
  expect(push).toHaveBeenLastCalledWith("/drive/search?q=a%20b");
  fireEvent.change(input, { target: { value: "" } });
  fireEvent.submit(input);
  expect(push).toHaveBeenLastCalledWith("/drive/search");
});

it("finds apps and settings by name or by what they do, in every search", async () => {
  shell.source = answer([]);
  const onOpen = vi.fn();
  const global = render(h(GlobalSearch, { source: answer([]), onOpen, onSeeAll: vi.fn() }));
  let input = screen.getByRole("combobox");
  await act(() => input.focus());
  fireEvent.change(input, { target: { value: "dark mode" } });
  const group = () => screen.getByRole("group", { name: "Apps and settings" });
  expect(within(group()).getByRole("option", { name: "AppearanceSettings" })).toBeTruthy();
  await waitFor(() =>
    expect(screen.getByText("Nothing in your storage matches “dark mode”")).toBeTruthy(),
  );
  await accessible();
  key("ArrowDown");
  key("Enter");
  expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ href: "/settings/appearance" }));
  global.unmount();

  const box = { placeholder: "Search in Drive", action: "/drive/search", scopeLabel: "in Drive" };
  const app = render(h(AppSearch, { app: "drive", search: box }));
  input = screen.getByRole("combobox");
  await act(() => input.focus());
  fireEvent.change(input, { target: { value: "money" } });
  expect(within(group()).getByRole("option").getAttribute("href")).toBe("/money");
  app.unmount();

  render(h(SearchResultsView, { query: "export", results: [] }));
  const places = screen.getByRole("region", { name: "Apps and settings" });
  expect(within(places).getByRole("link").getAttribute("href")).toBe("/settings/export");
  expect(screen.getByRole("status").textContent).toBe("Nothing in your storage matches “export”");
});

it("lists settings in the palette once something is typed", async () => {
  render(h(CommandPalette, { open: true, onOpenChange: vi.fn(), onSearch: vi.fn(), source: null }));
  expect(screen.queryByRole("option", { name: "Settings: Export" })).toBeNull();
  const input = screen.getByRole("combobox");
  fireEvent.change(input, { target: { value: "export" } });
  await waitFor(() =>
    expect(screen.getByRole("option", { selected: true }).textContent).toBe("Settings: Export"),
  );
  fireEvent.change(input, { target: { value: "takeout" } });
  const place = await screen.findByRole("option", { name: "ExportSettings" });
  await waitFor(() => expect(place.getAttribute("aria-selected")).toBe("true"));
  await accessible();
  fireEvent.click(place);
  expect(push).toHaveBeenCalledWith("/settings/export");
});

it("chooses the first match once the palette's items arrive, unless the person has chosen", async () => {
  const found = [
    { ...(items[8] as SearchResult), id: "one", title: "Lisbon trip", href: "/docs/one" },
    { ...(items[8] as SearchResult), id: "two", title: "Lisbon budget", href: "/docs/two" },
  ];
  render(
    h(CommandPalette, {
      open: true,
      onOpenChange: vi.fn(),
      onSearch: vi.fn(),
      source: answer(found),
    }),
  );
  const input = screen.getByRole("combobox");
  const chosen = () => screen.getByRole("option", { selected: true }).textContent;
  fireEvent.change(input, { target: { value: "lisbon" } });
  await waitFor(() => expect(chosen()).toContain("Search for"));
  await waitFor(() => expect(chosen()).toContain("Lisbon trip"));
  expect(
    document.getElementById(input.getAttribute("aria-activedescendant") as string)?.textContent,
  ).toContain("Lisbon trip");
  expect(screen.getByRole("status").textContent).toBe("2 results");
  // Another search, where the person moves before the items arrive.
  fireEvent.change(input, { target: { value: "lisbo" } });
  await waitFor(() => expect(screen.queryByRole("option", { name: /^Lisbon/ })).toBeNull());
  fireEvent.keyDown(input, { key: "End" });
  await screen.findByRole("option", { name: /^Lisbon trip/ });
  await new Promise((resolve) => setTimeout(resolve, 60));
  expect(chosen()).toContain("Search for");
  fireEvent.keyDown(input, { key: "Home" });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(push).toHaveBeenCalledWith("/docs/one");
});

it("says what a task's date is", () => {
  const year = new Date().getFullYear();
  const task = items.find(({ type }) => type === "task") as SearchResult;
  const rows: SearchResult[] = [
    { ...task, due: new Date(year, 1, 3), modified: new Date(year, 1, 1) },
    { ...task, id: "changed", modified: new Date(year, 1, 1) },
  ];
  render(h(SearchResultsView, { query: "project", results: rows }));
  const [due, changed] = screen.getAllByRole("link").map((link) => link.textContent);
  expect(due).toMatch(/Due 3 Feb|Due Feb 3/);
  expect(changed).toMatch(/Changed 1 Feb|Changed Feb 1/);
});

it("keeps a search from Tasks in Tasks", () => {
  expect(searchPageHref("tea & cake", "tasks")).toBe("/tasks/search?q=tea+%26+cake");
  expect(searchPageHref("tea", "chat")).toBe("/search?q=tea&scope=chat");
});
