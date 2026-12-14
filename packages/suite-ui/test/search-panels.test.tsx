// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type MouseEvent, useState } from "react";
import { expect, it, vi } from "vitest";
import {
  CommandPalette,
  GlobalSearch,
  type GlobalSearchProps,
  type PaletteGroup,
} from "../src/index.js";

vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);

const groups = [
  {
    id: "docs",
    label: "Documents",
    results: [
      {
        id: "a",
        title: "Plan",
        href: "/one",
        source: "local" as const,
        parent: "Team",
        modified: "Today",
      },
    ],
  },
  { id: "files", label: "Files", results: [{ id: "b", title: "Meeting", href: "/two" }] },
];
const prevent = (event: MouseEvent<HTMLAnchorElement>) => event.preventDefault();
function Search(props: Partial<GlobalSearchProps>) {
  const [open, onOpenChange] = useState(false);
  const [query, onQueryChange] = useState("plan");
  return (
    <>
      <GlobalSearch {...{ open, onOpenChange, query, onQueryChange, groups }} {...props} />
      <button type="button">After</button>
    </>
  );
}
function active() {
  const id = screen.getByRole("combobox").getAttribute("aria-activedescendant");
  return id ? document.getElementById(id) : null;
}
it("navigates the grouped list with a single input focus, honors IME, and clears stale choices", async () => {
  const user = userEvent.setup();
  const onSelect = vi.fn((_item, event) => event.preventDefault());
  const onSeeAll = vi.fn((_query, event) => event.preventDefault());
  const props = { onSelect, onSeeAll, seeAllHref: "/all" };
  const view = render(<Search {...props} />);
  const input = screen.getByRole("combobox", { name: "Search" });
  await user.tab();
  expect(document.activeElement).toBe(input);
  expect(input.getAttribute("aria-controls")).toBe(
    screen.getByRole("listbox", { name: "Search results" }).id,
  );
  expect(screen.getAllByRole("group")).toHaveLength(2);
  expect(screen.getByText("Searching your saved copies")).toBeTruthy();
  await user.keyboard("{ArrowUp}");
  expect(active()?.textContent).toBe("See all results");
  await user.keyboard("{ArrowDown}");
  expect(active()?.getAttribute("href")).toBe("/one");
  expect(active()?.getAttribute("aria-selected")).toBe("true");
  fireEvent.keyDown(input, { key: "Enter", isComposing: true });
  expect(onSelect).not.toHaveBeenCalled();
  await user.keyboard("{ArrowDown}{Enter}");
  expect(onSelect).toHaveBeenCalledExactlyOnceWith(groups[1]?.results[0], expect.anything());
  expect(input.getAttribute("aria-expanded")).toBe("false");
  expect(input.hasAttribute("aria-activedescendant")).toBe(false);
  expect(document.activeElement).toBe(input);
  await user.keyboard("{ArrowDown}");
  expect(active()?.getAttribute("href")).toBe("/one");
  view.rerender(<Search {...props} groups={groups.slice(1)} />);
  expect(active()).toBeNull();
  await user.keyboard("{Enter}");
  expect(onSeeAll).toHaveBeenCalledExactlyOnceWith("plan", expect.anything());
});
it("only consumes Enter when it can activate an option", () => {
  const onSelect = vi.fn((_item, event) => event.preventDefault());
  const onOpenChange = vi.fn();
  render(<Search open onOpenChange={onOpenChange} onSelect={onSelect} />);
  const input = screen.getByRole("combobox");
  expect(input.getAttribute("aria-expanded")).toBe("true");
  expect(fireEvent.keyDown(input, { key: "Enter" })).toBe(true);
  expect(onOpenChange).not.toHaveBeenCalled();
  expect(onSelect).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: "ArrowDown" });
  expect(fireEvent.keyDown(input, { key: "Enter" })).toBe(false);
  expect(onSelect).toHaveBeenCalledExactlyOnceWith(groups[0]?.results[0], expect.anything());
  expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
});

it("keeps the referrer on local search links and suppresses it for external destinations", () => {
  const results = [
    { id: "a", title: "Local", href: "/one" },
    { id: "b", title: "Absolute", href: new URL("/two", location.href).href },
    { id: "c", title: "External", href: "https://elsewhere.example/three" },
  ];
  const props = { open: true, groups: [{ id: "g", label: "Files", results }] };
  const view = render(<Search {...props} seeAllHref="/all" />);
  const rel = (name: string) => screen.getByRole("option", { name }).getAttribute("rel");
  expect(rel("Local")).toBeNull();
  expect(rel("Absolute")).toBeNull();
  expect(rel("External")).toBe("noopener noreferrer");
  expect(rel("See all results")).toBeNull();
  view.rerender(<Search {...props} seeAllHref="https://elsewhere.example/all" />);
  expect(rel("See all results")).toBe("noopener noreferrer");
});

it("exposes scope as a toggle with a stable visible and accessible name", async () => {
  const user = userEvent.setup();
  const scope = { app: "Drive", active: false, onToggle: vi.fn() };
  const view = render(<Search scope={scope} />);
  const button = screen.getByRole("button", { name: "In Drive", pressed: false });
  expect(button.textContent).toBe("In Drive");
  await user.click(button);
  expect(scope.onToggle).toHaveBeenCalledOnce();
  view.rerender(<Search scope={{ ...scope, active: true }} />);
  expect(screen.getByRole("button", { name: "In Drive", pressed: true })).toBe(button);
  expect(button.textContent).toBe("In Drive");
});

it("preserves controlled input, only shows the first five safe links per type, and closes on blur", async () => {
  const onQueryChange = vi.fn();
  const onOpenChange = vi.fn();
  const results = Array.from({ length: 9 }, (_, i) => ({
    id: String(i),
    title: `Result ${i}`,
    href: i === 0 ? "javascript:alert(1)" : `/${i}`,
  }));
  render(
    <Search
      query="x"
      onQueryChange={onQueryChange}
      open
      onOpenChange={onOpenChange}
      groups={[{ id: "files", label: "Files", results }]}
    />,
  );
  const input = screen.getByRole("combobox") as HTMLInputElement;
  fireEvent.change(input, { target: { value: "xx" } });
  expect(onQueryChange).toHaveBeenCalledWith("xx");
  expect(input.value).toBe("x");
  expect(screen.getAllByRole("option").map((option) => option.getAttribute("href"))).toEqual([
    "/1",
    "/2",
    "/3",
    "/4",
    "/5",
  ]);
  fireEvent.blur(input, { relatedTarget: screen.getByText("After") });
  expect(onOpenChange).toHaveBeenCalledWith(false);
});
it("uses recent queries, clears history, toggles scope and dismisses the local hint via callbacks", async () => {
  const user = userEvent.setup();
  const onToggle = vi.fn();
  const onClearRecent = vi.fn();
  const onDismissLocalHint = vi.fn();
  render(
    <Search
      recent={Array.from({ length: 10 }, (_, i) => String(i))}
      scope={{ app: "Drive", active: true, onToggle }}
      {...{ onClearRecent, onDismissLocalHint }}
    />,
  );
  await user.click(screen.getByRole("button", { name: /In Drive/ }));
  expect(onToggle).toHaveBeenCalledOnce();
  const input = screen.getByRole("combobox") as HTMLInputElement;
  expect(document.activeElement).toBe(input);
  await user.keyboard("{Control>}{Shift>}f{/Shift}{/Control}");
  expect(onToggle).toHaveBeenCalledTimes(2);
  await user.click(screen.getByRole("button", { name: "Dismiss search hint" }));
  expect(onDismissLocalHint).toHaveBeenCalledOnce();
  await user.click(screen.getByRole("button", { name: "Clear search" }));
  expect(screen.getAllByRole("option")).toHaveLength(8);
  await user.click(screen.getByRole("button", { name: "Clear recent searches" }));
  expect(onClearRecent).toHaveBeenCalledOnce();
  await user.keyboard("{ArrowUp}{Enter}");
  expect(input.value).toBe("7");
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("listbox")).toBeNull();
});
it("opens compact search in a dialog and restores its trigger on Escape", async () => {
  const user = userEvent.setup();
  render(<Search compact scope={{ app: "Drive", active: true, onToggle: vi.fn() }} />);
  const trigger = screen.getByRole("button", { name: "Search" });
  await user.click(trigger);
  expect(screen.getByRole("dialog", { name: "Search" })).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByRole("combobox"));
  await user.keyboard("{Escape}");
  await waitFor(() => expect(document.activeElement).toBe(trigger));
});

function Palette({
  groups,
  readOnly = false,
}: {
  groups: readonly PaletteGroup[];
  readOnly?: boolean;
}) {
  const [open, onOpenChange] = useState(false);
  const [query, onQueryChange] = useState("");
  return (
    <>
      <button type="button" onClick={() => onOpenChange(true)}>
        Launch
      </button>
      <CommandPalette {...{ groups, readOnly, open, onOpenChange, query, onQueryChange }} />
    </>
  );
}
it("filters commands by keywords, distinguishes duplicate names, and returns focus after selection", async () => {
  const user = userEvent.setup();
  const first = vi.fn();
  const second = vi.fn();
  render(
    <Palette
      groups={[
        {
          id: "a",
          label: "Actions",
          items: [
            { id: "1", label: "New", onSelect: first },
            { id: "2", label: "New", onSelect: second, keywords: ["folder"], shortcut: "g f" },
          ],
        },
      ]}
    />,
  );
  const trigger = screen.getByRole("button", { name: "Launch" });
  await user.click(trigger);
  expect(document.activeElement).toBe(screen.getByRole("combobox", { name: "Find an action" }));
  expect(screen.getAllByRole("option")).toHaveLength(2);
  await user.keyboard("zzz");
  expect(
    screen.getByRole("option", { name: "No matching actions" }).getAttribute("aria-disabled"),
  ).toBe("true");
  await user.clear(screen.getByRole("combobox"));
  await user.keyboard("folder");
  expect(screen.getAllByRole("option")).toHaveLength(1);
  expect(screen.getByText("g f")).toBeTruthy();
  await user.keyboard("{Enter}");
  expect(first).not.toHaveBeenCalled();
  expect(second).toHaveBeenCalledOnce();
  await waitFor(() => expect(document.activeElement).toBe(trigger));
});
it("preserves modified link clicks, excludes disabled actions and supports Enter on native links", async () => {
  const user = userEvent.setup();
  const navigate = vi.fn(prevent);
  const run = vi.fn();
  render(
    <Palette
      readOnly
      groups={[
        {
          id: "a",
          label: "Go to",
          items: [
            { id: "1", label: "Create", onSelect: run },
            { id: "2", label: "Invalid", href: "//elsewhere.example" },
            { id: "3", label: "Drive", href: "/drive", onSelect: navigate },
          ],
        },
      ]}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Launch" }));
  expect(screen.getByRole("option", { name: "Create" }).getAttribute("aria-disabled")).toBe("true");
  expect(screen.getByRole("option", { name: "Invalid" }).hasAttribute("href")).toBe(false);
  const link = screen.getByRole("option", { name: "Drive" });
  expect(link.getAttribute("href")).toBe("/drive");
  link.addEventListener("click", (event) => event.preventDefault(), { once: true });
  fireEvent.click(link, { ctrlKey: true });
  expect(navigate).not.toHaveBeenCalled();
  await user.keyboard("{Enter}");
  expect(navigate).toHaveBeenCalledOnce();
  expect(run).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("distinguishes identical IDs under different search groups", async () => {
  const user = userEvent.setup();
  const onSelect = vi.fn((_item, event) => event.preventDefault());
  render(
    <Search
      onSelect={onSelect}
      groups={["docs", "files"].map((id) => ({
        id,
        label: id,
        results: [{ id: "123", title: id, href: `/${id}/123` }],
      }))}
    />,
  );
  await user.tab();
  await user.keyboard("{ArrowDown}{ArrowDown}");
  expect(active()?.getAttribute("href")).toBe("/files/123");
  await user.keyboard("{Enter}");
  expect(onSelect.mock.calls[0]?.[0].title).toBe("files");
});

it("refilters same-ID palette items when their host-supplied label changes", async () => {
  const user = userEvent.setup();
  const onSelect = vi.fn();
  function palette(label: string) {
    return (
      <Palette groups={[{ id: "g", label: "Go", items: [{ id: "single", label, onSelect }] }]} />
    );
  }
  const view = render(palette("Apple"));
  await user.click(screen.getByRole("button", { name: "Launch" }));
  await user.keyboard("pear");
  expect(screen.getByText("No matching actions")).toBeTruthy();
  view.rerender(palette("Pear"));
  expect(await screen.findByRole("option", { name: "Pear" })).toBeTruthy();
  await user.keyboard("{Enter}");
  expect(onSelect).toHaveBeenCalledOnce();
});
