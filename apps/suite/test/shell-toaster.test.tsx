// AUTHORED-BY Claude Opus 5.5
// @vitest-environment jsdom
import { Toaster } from "@jeswr/suite-ui";
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { AppearanceEffect, PreferencesProvider } from "../src/shell/settings/preferences";

vi.mock("next-themes", () => ({ useTheme: () => ({ theme: "light", setTheme: vi.fn() }) }));
vi.mock("next/navigation", () => ({ usePathname: () => "/calendar" }));
vi.mock("../src/shell/session/accounts-provider", () => ({
  useAccounts: () => ({ active: null }),
}));

beforeAll(() => {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  }));
});
afterEach(cleanup);

const regions = () => document.querySelectorAll('section[aria-label^="Notifications"]');

// sst-46o4: the shell's region used to be suppressed by a route allow-list, which missed
// Calendar and other apps, so their pages had two toast regions and showed every toast twice.
it("mounts the shell's toast region only where the app mounts none", () => {
  const shell = (app: boolean) => (
    <PreferencesProvider>
      <AppearanceEffect />
      {app && <Toaster position="bottom-center" />}
    </PreferencesProvider>
  );
  const view = render(shell(false));
  expect(regions()).toHaveLength(1);
  view.rerender(shell(true));
  expect(regions()).toHaveLength(1);
  view.rerender(shell(false));
  expect(regions()).toHaveLength(1);
});

// AUTHORED-BY Claude Opus 5.6
it("leaves the place of messages to the shared default", async () => {
  const { readFileSync } = await import("node:fs");
  expect(readFileSync("src/shell/app-session.tsx", "utf8")).not.toMatch(/<Toaster[^>]*position=/);
});
