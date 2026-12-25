// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { Dialog, DialogContent, DialogTitle } from "@jeswr/suite-ui";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ThemeProvider } from "next-themes";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { parsePreferences, preferencesKey } from "../src/shell/lib/settings-preferences";
import { AppearanceEffect, PreferencesProvider } from "../src/shell/settings/preferences";
import { GlobalShortcuts } from "../src/shell/shortcuts/global-shortcuts";
import { ShortcutsProvider } from "../src/shell/shortcuts/provider";

const pushed = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({
  usePathname: () => "/home",
  useRouter: () => ({ push: pushed }),
}));
vi.mock("../src/shell/session/accounts-provider", () => ({
  useAccounts: () => ({ active: { id: "first" }, status: "ready" }),
}));

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  pushed.mockReset();
});

function Page({ form = false }: { form?: boolean }) {
  return (
    <ThemeProvider attribute="class">
      <PreferencesProvider>
        <AppearanceEffect />
        <ShortcutsProvider>
          <GlobalShortcuts />
          <input data-global-search="" aria-label="Search" />
        </ShortcutsProvider>
        <Dialog open={form}>
          <DialogContent aria-describedby={undefined}>
            <DialogTitle>Edit event</DialogTitle>
          </DialogContent>
        </Dialog>
      </PreferencesProvider>
    </ThemeProvider>
  );
}

it("saves the theme that Shift+D picks, so it stays", async () => {
  render(<Page />);
  const toggle = () =>
    act(async () => void fireEvent.keyDown(document.body, { key: "D", shiftKey: true }));
  const saved = () => parsePreferences(localStorage.getItem(preferencesKey("first"))).theme;
  await toggle();
  expect(document.documentElement.classList.contains("dark")).toBe(true);
  expect(saved()).toBe("dark");
  await toggle();
  expect(document.documentElement.classList.contains("dark")).toBe(false);
  expect(saved()).toBe("light");
});

it("focuses search with /, but never behind an open form", () => {
  const view = render(<Page />);
  const box = screen.getByLabelText("Search");
  fireEvent.keyDown(document.body, { key: "/" });
  expect(document.activeElement).toBe(box);
  view.rerender(<Page form />);
  // After Escape in a field or a click on the backdrop, focus can be on the page body.
  (document.activeElement as HTMLElement).blur();
  expect(document.activeElement).toBe(document.body);
  fireEvent.keyDown(document.body, { key: "/" });
  expect(document.activeElement).not.toBe(box);
});

it("plain letters do nothing while a dialog or menu is open, or in a field; Ctrl+K still works", () => {
  // jsdom lays nothing out, and what has no box is not on the screen.
  vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([{}] as never);
  Element.prototype.scrollIntoView = () => {};
  const view = render(<Page />);
  const press = (key: string, more = {}) => fireEvent.keyDown(document.body, { key, ...more });
  const goHome = () => {
    press("g");
    press("h");
    return pushed.mock.calls.length;
  };
  expect(goHome()).toBe(1);
  view.rerender(<Page form />);
  // Nothing has focus, as on a phone, but the dialog is there.
  (document.activeElement as HTMLElement).blur();
  expect(goHome()).toBe(1);
  press("?");
  expect(screen.queryByText("Keyboard shortcuts")).toBeNull();
  press("k", { ctrlKey: true });
  expect(screen.getByPlaceholderText(/type an app/i)).toBeTruthy();
  view.unmount();

  const fresh = render(<Page />);
  // The sequence may not begin on the page and end in a field.
  press("g");
  const field = screen.getByLabelText("Search");
  field.focus();
  fireEvent.keyDown(field, { key: "h" });
  expect(pushed).toHaveBeenCalledTimes(1);
  fresh.unmount();
});
