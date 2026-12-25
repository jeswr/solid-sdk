// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { I18nProvider } from "@jeswr/suite-i18n/react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { type ReactNode, useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ItemDetails } from "../src/components/item-details.js";
import {
  DetailsPane,
  defaultShellPreferences,
  parseShellPreferences,
  ShellFrame,
  type ShellPreferences,
  SidebarNav,
  shellDocumentTitle,
  TopBar,
} from "../src/shell/index.js";
import { isShellShortcut } from "../src/shell/preferences.js";

let desktop = true;
const listeners = new Set<() => void>();
const sections = [
  {
    id: "files",
    label: "Files",
    items: [{ id: "drive", label: "My Drive", href: "/drive/my", count: 0, current: true }],
  },
  {
    id: "folders",
    label: "Folders",
    collapsible: true,
    items: [{ id: "work", label: "Work", href: "#work" }],
  },
];
const update = vi.fn();
function Frame({
  initial = defaultShellPreferences,
  hasSidebar = true,
  hasDetails = true,
  sidebarContent,
  detailsContent,
  characterShortcuts,
  controlledDetails,
}: {
  initial?: ShellPreferences;
  hasSidebar?: boolean;
  hasDetails?: boolean;
  sidebarContent?: ReactNode;
  detailsContent?: ReactNode;
  characterShortcuts?: boolean;
  controlledDetails?: boolean;
}) {
  const [preferences, setPreferences] = useState(initial);
  const [detailsOpen, setDetailsOpen] = useState(false);
  return (
    <ShellFrame
      pageTitle="My Drive"
      {...(characterShortcuts === undefined ? {} : { characterShortcuts })}
      topBar={{
        appName: "Drive",
        search: <input aria-label="Search" />,
        actions: <button type="button">Upload</button>,
        account: <button type="button">Account</button>,
      }}
      sidebar={
        hasSidebar
          ? {
              label: "Drive sections",
              header: <h2>Drive</h2>,
              footer: sidebarContent,
              sections,
            }
          : null
      }
      {...(hasDetails
        ? {
            details: {
              title: "Budget",
              metadata: [{ label: "Owner", value: "You" }],
              children: detailsContent,
              ...(controlledDetails ? { open: detailsOpen, onOpenChange: setDetailsOpen } : {}),
            },
          }
        : {})}
      rail={
        <nav aria-label="Apps">
          <a href="/home">Home</a>
        </nav>
      }
      tabBar={
        <nav aria-label="Mobile apps">
          <a href="/home">Home</a>
        </nav>
      }
      preferences={preferences}
      onPreferencesChange={(value) => {
        update(value);
        setPreferences(value);
      }}
    >
      {controlledDetails && (
        <button type="button" aria-pressed={detailsOpen} onClick={() => setDetailsOpen(true)}>
          Show app details
        </button>
      )}
      <p>Files saved to your pod</p>
      <textarea aria-label="Editor" />
    </ShellFrame>
  );
}
beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  desktop = true;
  update.mockClear();
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: desktop && query !== "(hover: none)",
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
  }));
});
afterEach(() => {
  cleanup();
  listeners.clear();
  vi.unstubAllGlobals();
});

it.each([true, false])("omits the sidebar and its shortcut with desktop = %s", (wide) => {
  desktop = wide;
  const { container } = render(
    <Frame hasSidebar={false} initial={{ sidebarOpen: true, detailsOpen: false }} />,
  );
  expect(container.querySelector(".suite-sidebar-slot")).toBeNull();
  expect(screen.queryByRole("button", { name: "Toggle sidebar", hidden: true })).toBeNull();
  expect(fireEvent.keyDown(document, { key: "[" })).toBe(true);
  expect(update).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();

  fireEvent.keyDown(document, { key: "]" });
  expect(update).toHaveBeenCalledWith({ sidebarOpen: true, detailsOpen: true });
});
async function accessible() {
  const results = await axe.run(document.body, { rules: { "color-contrast": { enabled: false } } });
  expect(
    results.violations.filter((v) => v.impact === "serious" || v.impact === "critical"),
  ).toEqual([]);
}

describe("shell layout", () => {
  it("gives controlled details priority over a saved sidebar and syncs switching sheets", () => {
    desktop = false;
    render(<Frame controlledDetails initial={{ sidebarOpen: true, detailsOpen: false }} />);
    const show = screen.getByRole("button", { name: "Show app details", hidden: true });
    expect(screen.getByRole("dialog", { name: "Drive sections" })).toBeTruthy();
    // An app can open details programmatically while a saved sidebar sheet is active.
    fireEvent.click(show);
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(screen.getByRole("dialog", { name: "Budget" })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Budget" }), { key: "[" });
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(screen.getByRole("dialog", { name: "Drive sections" })).toBeTruthy();
    expect(show.getAttribute("aria-pressed")).toBe("false");
  });
  it.each([
    false,
    true,
  ])("opens, closes through the shell and reopens controlled details (desktop: %s)", async (wide) => {
    desktop = wide;
    render(<Frame controlledDetails initial={{ sidebarOpen: false, detailsOpen: false }} />);
    const show = screen.getByRole("button", { name: "Show app details" });
    expect(screen.queryByRole("complementary")).toBeNull();
    fireEvent.click(show);
    expect(screen.getByRole("complementary", { name: "Budget" })).toBeTruthy();
    expect(show.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Close details" }));
    await waitFor(() => expect(screen.queryByRole("complementary")).toBeNull());
    expect(show.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(show);
    expect(screen.getByRole("complementary", { name: "Budget" })).toBeTruthy();
    expect(show.getAttribute("aria-pressed")).toBe("true");
    expect(update.mock.calls.every(([value]) => value.detailsOpen === false)).toBe(true);
  });
  it("shows TopBar and DetailsPane tooltips along the keyboard path without toggling regions", async () => {
    render(<Frame />);
    const user = userEvent.setup();
    for (const [label, slot] of [
      ["Toggle sidebar", "top-bar-sidebar-toggle"],
      ["Toggle details pane", "top-bar-details-toggle"],
      ["Close details", "details-pane-close"],
    ] as const) {
      const button = screen.getByRole("button", { name: label });
      for (let i = 0; i < 20 && document.activeElement !== button; i++) await user.tab();
      expect(document.activeElement).toBe(button);
      expect(button.dataset.slot).toBe(slot);
      expect((await screen.findByRole("tooltip")).textContent).toBe(label);
      if (label !== "Close details") expect(button.getAttribute("aria-expanded")).toBe("true");
      expect(update).not.toHaveBeenCalled();
      await accessible();
      await user.keyboard("{Escape}");
      expect(screen.queryByRole("tooltip")).toBeNull();
      expect(update).not.toHaveBeenCalled();
    }
  }, 15000);
  it.each([
    "sidebar",
    "details",
  ])("closes the %s sheet with one Escape and restores toggle focus", async (region) => {
    desktop = false;
    render(<Frame />);
    const user = userEvent.setup();
    const toggle = screen.getByRole("button", {
      name: region === "sidebar" ? "Toggle sidebar" : "Toggle details pane",
    });
    const find = () =>
      screen.getByRole("button", {
        name: region === "sidebar" ? "Close drive sections" : "Close details",
      });
    // Focus starts on the page the person is on, or on Close where the sheet lists no pages.
    const first = () =>
      region === "sidebar" ? screen.getByRole("link", { current: "page" }) : find();
    await user.click(toggle);
    await waitFor(() => expect(document.activeElement).toBe(first()));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole("tooltip")).toBeNull();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(toggle);
    await user.keyboard("{Enter}");
    await waitFor(() => expect(document.activeElement).toBe(first()));
    const close = find();
    expect(close.dataset.slot).toBe("shell-sheet-close");
    // Reached with the keyboard, Close has no tooltip either: it would take the Escape.
    await user.tab();
    close.focus();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole("tooltip")).toBeNull();
    await accessible();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
  });
  // AUTHORED-BY Claude Opus 5.6
  it("titles the phone details sheet after its content, once", async () => {
    desktop = false;
    render(<Frame controlledDetails initial={{ sidebarOpen: false, detailsOpen: false }} />);
    fireEvent.click(screen.getByRole("button", { name: "Show app details" }));
    const sheet = screen.getByRole("dialog", { name: "Budget" });
    expect(within(sheet).getAllByRole("heading", { name: "Budget" })).toHaveLength(1);
    expect(within(sheet).queryByRole("heading", { name: "Details" })).toBeNull();
    expect(within(sheet).getByRole("complementary", { name: "Budget" })).toBeTruthy();
    expect(within(sheet).getAllByRole("button", { name: "Close details" })).toHaveLength(1);
    await accessible();
  });
  it("provides landmarks, one content title and the document title", async () => {
    render(<Frame />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("banner")).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "Apps" })).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "Drive sections" })).toBeTruthy();
    expect(screen.getByRole("main", { name: "My Drive" })).toBeTruthy();
    expect(screen.getByRole("complementary", { name: "Budget" })).toBeTruthy();
    expect(document.title).toBe("My Drive · Drive · Solid Suite");
    expect(screen.getByRole("link", { name: "Skip to main content" }).getAttribute("href")).toBe(
      "#main-content",
    );
    await accessible();
  });
  it.each([
    true,
    false,
  ])("embeds ItemDetails in the responsive details region (desktop=%s)", async (wide) => {
    desktop = wide;
    render(
      <Frame
        initial={{ sidebarOpen: false, detailsOpen: true }}
        detailsContent={<ItemDetails variant="embedded" title="Budget content" />}
      />,
    );
    const pane = await screen.findByRole("complementary", { name: "Budget" });
    const details = within(pane).getByRole("region", { name: "Details" });
    expect(details.getAttribute("data-variant")).toBe("embedded");
    expect(within(details).getByRole("heading", { name: "Budget content" })).toBeTruthy();
    expect(Boolean(pane.closest('[role="dialog"]'))).toBe(!wide);
    await accessible();
  });
  it("toggles both regions with brackets, exposes choices to the preference consumer and remounts them", async () => {
    const view = render(<Frame />);
    fireEvent.keyDown(document.body, { key: "[" });
    expect(screen.queryByRole("navigation", { name: "Drive sections" })).toBeNull();
    fireEvent.keyDown(document.body, { key: "]" });
    expect(screen.queryByRole("complementary")).toBeNull();
    const saved = update.mock.lastCall?.[0] as ShellPreferences;
    expect(saved).toEqual({ sidebarOpen: false, detailsOpen: false });
    view.unmount();
    render(<Frame initial={saved} />);
    expect(
      screen.getByRole("button", { name: "Toggle sidebar" }).getAttribute("aria-expanded"),
    ).toBe("false");
    expect(screen.queryByRole("complementary")).toBeNull();
    await accessible();
  });
  it("ignores brackets and stops advertising them when character shortcuts are off", () => {
    render(<Frame characterShortcuts={false} />);
    fireEvent.keyDown(document.body, { key: "[" });
    fireEvent.keyDown(document.body, { key: "]" });
    expect(screen.getByRole("navigation", { name: "Drive sections" })).toBeTruthy();
    expect(screen.getByRole("complementary", { name: "Budget" })).toBeTruthy();
    for (const name of ["Toggle sidebar", "Toggle details pane"])
      expect(screen.getByRole("button", { name }).hasAttribute("aria-keyshortcuts")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Toggle sidebar" }));
    expect(screen.queryByRole("navigation", { name: "Drive sections" })).toBeNull();
  });
  it("keeps brackets in input, textarea, contenteditable, modified keys and consumed events", () => {
    render(<Frame />);
    for (const name of ["Search", "Editor"])
      fireEvent.keyDown(screen.getByRole("textbox", { name }), { key: "[" });
    const editor = document.createElement("div");
    editor.setAttribute("contenteditable", "true");
    expect(isShellShortcut(new KeyboardEvent("keydown", { key: "[" }), editor)).toBe(false);
    for (const modifier of ["altKey", "ctrlKey", "metaKey", "shiftKey", "isComposing"])
      fireEvent.keyDown(document.body, { key: "]", [modifier]: true });
    expect(update).not.toHaveBeenCalled();
    expect(
      isShellShortcut(new KeyboardEvent("keydown", { key: "[" }), document.createElement("select")),
    ).toBe(false);
    const consumed = new KeyboardEvent("keydown", { key: "[", cancelable: true });
    consumed.preventDefault();
    expect(isShellShortcut(consumed, document.body)).toBe(false);
  });
  it("returns focus from collapsed desktop regions to their toggles", () => {
    render(<Frame />);
    const sidebarLink = screen.getByRole("link", { name: "Work" });
    sidebarLink.focus();
    fireEvent.keyDown(sidebarLink, { key: "[" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Toggle sidebar" }));

    const detailsClose = screen.getByRole("button", { name: "Close details" });
    detailsClose.focus();
    fireEvent.keyDown(detailsClose, { key: "]" });
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Toggle details pane" }),
    );
  });
  // AUTHORED-BY Claude Opus 5.5
  it("closes the desktop details pane with Escape and returns focus to its toggle", () => {
    render(<Frame detailsContent={<textarea aria-label="Note" />} />);
    const note = screen.getByRole("textbox", { name: "Note" });
    note.focus();
    fireEvent.keyDown(note, { key: "Escape" });
    expect(screen.getByRole("complementary")).toBeTruthy();
    const close = screen.getByRole("button", { name: "Close details" });
    close.focus();
    fireEvent.keyDown(close, { key: "Escape", shiftKey: true });
    expect(screen.getByRole("complementary")).toBeTruthy();
    const consumed = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    consumed.preventDefault();
    close.dispatchEvent(consumed);
    expect(screen.getByRole("complementary")).toBeTruthy();
    expect(update).not.toHaveBeenCalled();
    fireEvent.keyDown(close, { key: "Escape" });
    expect(update).toHaveBeenLastCalledWith({ sidebarOpen: null, detailsOpen: false });
    expect(screen.queryByRole("complementary")).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Toggle details pane" }),
    );
  });
  it("preserves main content focus when collapsing desktop regions", () => {
    render(<Frame />);
    const main = screen.getByRole("main");
    main.focus();
    fireEvent.keyDown(main, { key: "[" });
    fireEvent.keyDown(main, { key: "]" });
    expect(document.activeElement).toBe(main);
  });
  it.each([
    "sidebar",
    "details",
    "main",
  ])("handles focused %s content when the breakpoint collapses default regions", (region) => {
    render(<Frame />);
    const target =
      region === "sidebar"
        ? screen.getByRole("link", { name: "Work" })
        : region === "details"
          ? screen.getByRole("button", { name: "Close details" })
          : screen.getByRole("main");
    target.focus();
    act(() => {
      desktop = false;
      for (const listener of listeners) listener();
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(
      region === "main"
        ? target
        : screen.getByRole("button", {
            name: region === "sidebar" ? "Toggle sidebar" : "Toggle details pane",
          }),
    );
    expect(update).not.toHaveBeenCalled();
  });
  it.each([
    "dialog",
    "alertdialog",
    "native",
  ])("does not take shortcuts from another %s", (kind) => {
    const action = <button type="button">Editor action</button>;
    render(
      <>
        <Frame />
        {kind === "native" ? (
          <dialog open aria-label="Editor dialog">
            {action}
          </dialog>
        ) : kind === "dialog" ? (
          <div role="dialog" aria-label="Editor dialog">
            {action}
          </div>
        ) : (
          <div role="alertdialog" aria-label="Editor dialog">
            {action}
          </div>
        )}
      </>,
    );
    const button = screen.getByRole("button", { name: "Editor action" });
    fireEvent.keyDown(button, { key: "[" });
    fireEvent.keyDown(button, { key: "]" });
    expect(update).not.toHaveBeenCalled();
  });
  it.each([
    "sidebar",
    "details",
  ])("mounts one consumer instance in the mobile %s sheet", (region) => {
    desktop = false;
    const mounted = vi.fn();
    const unmounted = vi.fn();
    function Consumer() {
      useEffect(() => {
        mounted();
        return () => {
          unmounted();
        };
      }, []);
      return (
        <>
          <label htmlFor="consumer-input">Consumer input</label>
          <input id="consumer-input" />
        </>
      );
    }
    render(
      <Frame
        {...(region === "sidebar"
          ? { sidebarContent: <Consumer /> }
          : { detailsContent: <Consumer /> })}
      />,
    );
    expect(mounted).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", {
        name: region === "sidebar" ? "Toggle sidebar" : "Toggle details pane",
      }),
    );
    expect(document.querySelectorAll("#consumer-input")).toHaveLength(1);
    const input = screen.getByLabelText("Consumer input");
    expect(screen.getByRole("dialog").contains(input)).toBe(true);
    expect(mounted).toHaveBeenCalledTimes(1);
    expect(unmounted).not.toHaveBeenCalled();
  });
  it.each([
    "sidebar",
    "details",
  ])("moves focus into an explicitly open %s sheet after a breakpoint change", async (region) => {
    render(
      <Frame initial={{ sidebarOpen: region === "sidebar", detailsOpen: region === "details" }} />,
    );
    const target =
      region === "sidebar"
        ? screen.getByRole("link", { name: "Work" })
        : screen.getByRole("button", { name: "Close details" });
    target.focus();
    act(() => {
      desktop = false;
      for (const listener of listeners) listener();
    });
    const sheet = screen.getByRole("dialog", {
      name: region === "sidebar" ? "Drive sections" : "Budget",
    });
    await waitFor(() => expect(sheet.contains(document.activeElement)).toBe(true));
    expect(update).not.toHaveBeenCalled();
  });
  it("has no details control when details are absent", async () => {
    render(<Frame hasDetails={false} />);
    expect(screen.queryByRole("button", { name: "Toggle details pane" })).toBeNull();
    await accessible();
  });
  it("opens responsive dialogs, closes with Escape, restores focus and does not stack drawers", async () => {
    desktop = false;
    render(<Frame />);
    expect(screen.queryByRole("dialog")).toBeNull();
    const toggle = screen.getByRole("button", { name: "Toggle sidebar" });
    toggle.focus();
    fireEvent.click(toggle);
    const drawer = screen.getByRole("dialog", { name: "Drive sections" });
    expect(drawer.contains(document.activeElement)).toBe(true);
    await accessible();
    fireEvent.keyDown(document.activeElement ?? drawer, { key: "]" });
    expect(screen.queryByRole("dialog", { name: "Drive sections" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Budget" })).toBeTruthy();
    await accessible();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Toggle details pane" }),
      ),
    );
  });
  it("sends focus to the page, not the toggle, when navigation closes the drawer (#620 F2)", async () => {
    desktop = false;
    render(<Frame />);
    fireEvent.click(screen.getByRole("button", { name: "Toggle sidebar" }));
    fireEvent.click(screen.getByRole("link", { name: "Work" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement?.id).toBe("main-content"));
    // A drawer the person closes still returns focus to its toggle.
    fireEvent.click(screen.getByRole("button", { name: "Toggle sidebar" }));
    fireEvent.click(screen.getByRole("button", { name: "Close drive sections" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Toggle sidebar" })),
    );
  });
  // AUTHORED-BY Claude Opus 5.5
  it("keeps one effective sheet when saved preferences open both regions on a narrow viewport", async () => {
    desktop = false;
    render(<Frame initial={{ sidebarOpen: true, detailsOpen: true }} />);
    // The open modal sheet hides the page from the accessibility tree.
    const sidebarToggle = screen.getByRole("button", { name: "Toggle sidebar", hidden: true });
    const detailsToggle = screen.getByRole("button", { name: "Toggle details pane", hidden: true });
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(screen.getByRole("dialog", { name: "Drive sections" })).toBeTruthy();
    expect(sidebarToggle.getAttribute("aria-expanded")).toBe("true");
    expect(detailsToggle.getAttribute("aria-expanded")).toBe("false");
    // `]` switches to details instead of closing a hidden details sheet.
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "]" });
    expect(update).toHaveBeenLastCalledWith({ sidebarOpen: false, detailsOpen: true });
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(screen.getByRole("dialog", { name: "Budget" })).toBeTruthy();
    expect(sidebarToggle.getAttribute("aria-expanded")).toBe("false");
    expect(detailsToggle.getAttribute("aria-expanded")).toBe("true");
    await accessible();
  });
  it("closes both saved regions with Escape on a narrow viewport instead of revealing the other sheet", async () => {
    desktop = false;
    render(<Frame initial={{ sidebarOpen: true, detailsOpen: true }} />);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(update).toHaveBeenLastCalledWith({ sidebarOpen: false, detailsOpen: false });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Toggle details pane" }).getAttribute("aria-expanded"),
      ).toBe("false"),
    );
    // `[` reopens only the sidebar.
    fireEvent.keyDown(document.body, { key: "[" });
    expect(update).toHaveBeenLastCalledWith({ sidebarOpen: true, detailsOpen: false });
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
  });
  it("closes a drawer after native link activation and follows breakpoints", async () => {
    desktop = false;
    render(<Frame />);
    fireEvent.click(screen.getByRole("button", { name: "Toggle sidebar" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("link", { name: "Work" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    act(() => {
      desktop = true;
      for (const listener of listeners) listener();
    });
    expect(screen.queryByRole("navigation", { name: "Drive sections" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Toggle sidebar" }));
    expect(screen.getByRole("navigation", { name: "Drive sections" })).toBeTruthy();
  });
});

it("renders section counts, current anchors and keyboard collapsible groups", async () => {
  render(
    <>
      <h1>Navigation fixture</h1>
      <SidebarNav label="Drive sections" header={<h2>Drive</h2>} sections={sections} />
    </>,
  );
  expect(screen.getByRole("link", { name: "My Drive 0" }).getAttribute("aria-current")).toBe(
    "page",
  );
  const group = screen.getByRole("button", { name: "Folders" });
  fireEvent.click(group);
  expect(screen.queryByRole("link", { name: "Work" })).toBeNull();
  expect(group.getAttribute("aria-expanded")).toBe("false");
  await accessible();
  fireEvent.click(group);
  expect(screen.getByRole("link", { name: "Work" }).getAttribute("href")).toBe("#work");
  await accessible();
});
it.each([false, true])("supports all TopBar slots and refresh state %s", async (refreshing) => {
  render(
    <>
      <TopBar
        appName="Drive"
        context={
          <nav aria-label="Current folder">
            <a href="/drive/work">Work</a>
          </nav>
        }
        search={<input aria-label="Search Drive" />}
        actions={<button type="button">Upload</button>}
        offlinePill={<span role="status">Offline — showing saved copies</span>}
        bell={<button type="button">Notifications</button>}
        account={<button type="button">Account</button>}
        refreshing={refreshing}
        back={{ href: "/drive/my", label: "Back to My Drive" }}
      />
      <main>
        <h1>My Drive</h1>
      </main>
    </>,
  );
  expect(screen.getByRole("navigation", { name: "Current folder" })).toBeTruthy();
  expect(screen.queryByRole("status", { name: "Refreshing content" }) !== null).toBe(refreshing);
  expect(screen.getByRole("link", { name: "Back to My Drive" }).getAttribute("href")).toBe(
    "/drive/my",
  );
  await accessible();
});
it("shows the Back link tooltip on keyboard focus and hover", async () => {
  render(<TopBar appName="Drive" back={{ href: "/drive/my", label: "Back to My Drive" }} />);
  const user = userEvent.setup();
  const back = screen.getByRole("link", { name: "Back to My Drive" });
  await user.tab();
  expect(document.activeElement).toBe(back);
  expect(back.getAttribute("href")).toBe("/drive/my");
  expect((await screen.findByRole("tooltip")).textContent).toBe("Back to My Drive");
  await user.keyboard("{Escape}");
  await user.tab();
  await user.hover(back);
  expect((await screen.findByRole("tooltip")).textContent).toBe("Back to My Drive");
});
it.each([
  "ready",
  "loading",
  "first-use",
  "filtered",
  "forbidden",
  "unreachable",
])("composes accessible details state: %s", async (state) => {
  render(
    <>
      <main>
        <h1>My Drive</h1>
      </main>
      <DetailsPane
        title="File details"
        {...(state === "ready"
          ? {
              metadata: [{ label: "Owner", value: "You" }],
              access: <p>Only you</p>,
              actions: <button type="button">Share</button>,
            }
          : {})}
      >
        {state !== "ready" && (
          <div role={state === "forbidden" || state === "unreachable" ? "alert" : "status"}>
            {state}
          </div>
        )}
      </DetailsPane>
    </>,
  );
  await accessible();
});
it("validates saved preferences without accepting malformed fields", () => {
  expect(parseShellPreferences(null)).toEqual(defaultShellPreferences);
  expect(parseShellPreferences({ sidebarOpen: "false", detailsOpen: 1 })).toEqual(
    defaultShellPreferences,
  );
  expect(parseShellPreferences({ sidebarOpen: false, detailsOpen: true, ignored: true })).toEqual({
    sidebarOpen: false,
    detailsOpen: true,
  });
  expect(shellDocumentTitle("Budget", "Docs")).toBe("Budget · Docs · Solid Suite");
});
it("reserves the fixed tab bar's height in the phone tab-bar row (sst-ig5t)", () => {
  // jsdom has no layout; the 375px Playwright check lives in the suite app. The bar is
  // position: fixed (navigation.css), so without a min-height the grid row is only its 1px
  // border and the bar covers the end of main (Chat's Join room button, composers).
  const shell = readFileSync("src/styles/shell.css", "utf8");
  const phone = shell.slice(shell.indexOf("@media (max-width: 767px)"));
  const start = phone.indexOf(".suite-tabbar-slot {");
  const rule = phone.slice(start, phone.indexOf("}", start));
  expect(rule).toMatch(/box-sizing: border-box;/);
  expect(rule).toMatch(/min-height: calc\(56px \+ env\(safe-area-inset-bottom\)\);/);
  const nav = readFileSync("src/styles/navigation.css", "utf8");
  expect(nav).toMatch(
    /\.suite-bottom-tabs \{\n {2}position: fixed;[^}]*height: calc\(56px \+ env\(safe-area-inset-bottom\)\);/,
  );
});

it("names the frame's buttons in the person's language and still returns focus to them", async () => {
  desktop = false;
  render(
    <I18nProvider locale="de">
      <Frame />
    </I18nProvider>,
  );
  expect(screen.getByRole("button", { name: "Seitenleiste ein- oder ausblenden" })).toBeTruthy();
  const toggle = screen.getByRole("button", { name: "Detailbereich ein- oder ausblenden" });
  fireEvent.click(toggle);
  expect(screen.getByRole("button", { name: "Details schließen" })).toBeTruthy();
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
  await waitFor(() => expect(document.activeElement).toBe(toggle));
});

// A question over the details on a phone used to go together with them on a quick Escape.
it("hands an Escape to what has just opened over the sheet", async () => {
  desktop = false;
  render(<Frame />);
  fireEvent.click(screen.getByRole("button", { name: "Toggle details pane" }));
  // Radix knows nothing of this one, as of a real one in its first moment.
  const question = document.createElement("div");
  question.setAttribute("role", "alertdialog");
  question.dataset.state = "open";
  document.body.append(question);
  const heard = vi.fn();
  question.addEventListener("keydown", (event) => heard(event.key));
  const pressEscape = () => fireEvent.keyDown(document.body, { key: "Escape" });
  pressEscape();
  await waitFor(() => expect(heard).toHaveBeenCalledWith("Escape"));
  expect(document.querySelector(".suite-sheet")).toBeTruthy();
  // Gone before its turn comes: the key goes nowhere else.
  heard.mockClear();
  pressEscape();
  question.remove();
  await new Promise((resolve) => requestAnimationFrame(resolve));
  expect(heard).not.toHaveBeenCalled();
  expect(document.querySelector(".suite-sheet")).toBeTruthy();
  pressEscape();
  await waitFor(() => expect(document.querySelector(".suite-sheet")).toBeNull());
});
