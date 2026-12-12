// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
// @vitest-environment jsdom
import { oklchToHex, tokens } from "@jeswr/suite-ui/tokens";
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { applyThemeColor } from "../src/shell/lib/theme-color";
import { AppearanceEffect, PreferencesProvider } from "../src/shell/settings/preferences";

const state = vi.hoisted(() => ({ theme: "system" as string | undefined, pathname: "/home" }));
vi.mock("next-themes", () => ({ useTheme: () => ({ theme: state.theme, setTheme: vi.fn() }) }));
vi.mock("next/navigation", () => ({ usePathname: () => state.pathname }));
vi.mock("../src/shell/session/accounts-provider", () => ({
  useAccounts: () => ({ active: null }),
}));

const background = tokens.find((token) => token.name === "--background");
if (!background) throw new Error("suite-ui tokens lack --background");
const light = oklchToHex(background.light);
const dark = oklchToHex(background.dark);
const colours = () =>
  [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')].map(
    (meta) => meta.content,
  );
function metas() {
  for (const scheme of ["light", "dark"]) {
    const meta = document.head.appendChild(document.createElement("meta"));
    meta.name = "theme-color";
    meta.media = `(prefers-color-scheme: ${scheme})`;
    meta.content = scheme === "light" ? light : dark;
  }
}
beforeEach(() => {
  // The appearance effect also mounts the shell's fallback toast region (sonner).
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  state.theme = "system";
  state.pathname = "/home";
  metas();
});
afterEach(() => {
  cleanup();
  document.head.replaceChildren();
});

it("points every theme-color meta at an explicit theme and restores each scheme for system", () => {
  expect(light).not.toBe(dark);
  applyThemeColor(document, "dark");
  expect(colours()).toEqual([dark, dark]);
  applyThemeColor(document, "light");
  expect(colours()).toEqual([light, light]);
  for (const theme of ["system", undefined, "sepia"]) {
    applyThemeColor(document, "dark");
    applyThemeColor(document, theme);
    expect(colours()).toEqual([light, dark]);
  }
  // A page without the metas is left alone.
  document.head.replaceChildren();
  applyThemeColor(document, "dark");
  expect(colours()).toEqual([]);
});
it("does nothing when the design tokens carry no background", async () => {
  vi.resetModules();
  vi.doMock("@jeswr/suite-ui/tokens", () => ({ oklchToHex, tokens: [] }));
  const isolated = await import("../src/shell/lib/theme-color");
  isolated.applyThemeColor(document, "dark");
  expect(colours()).toEqual([light, dark]);
  vi.doUnmock("@jeswr/suite-ui/tokens");
});
it("follows the in-app theme from the appearance effect, again after a navigation", () => {
  state.theme = "dark";
  const tree = () => (
    <PreferencesProvider>
      <AppearanceEffect />
    </PreferencesProvider>
  );
  const view = render(tree());
  expect(colours()).toEqual([dark, dark]);
  // A navigation that re-creates the metas gets the same treatment.
  document.head.replaceChildren();
  metas();
  state.pathname = "/drive";
  view.rerender(tree());
  expect(colours()).toEqual([dark, dark]);
  state.theme = "system";
  view.rerender(tree());
  expect(colours()).toEqual([light, dark]);
});
