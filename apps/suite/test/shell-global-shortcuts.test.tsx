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

vi.mock("next/navigation", () => ({
  usePathname: () => "/home",
  useRouter: () => ({ push: vi.fn() }),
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
