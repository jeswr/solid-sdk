// AUTHORED-BY Claude Opus 5.6
import { afterEach, expect, it, vi } from "vitest";
import { act, h, mount } from "./drive-ui-dom";

const nav = vi.hoisted(() => {
  const replace = vi.fn();
  return { path: "/settings", replace, router: { push: vi.fn(), replace }, title: "" };
});
vi.mock("next/navigation", () => ({
  useRouter: () => nav.router,
  usePathname: () => nav.path,
  useParams: () => ({}),
}));
vi.mock("../src/shell/session/accounts-provider", () => ({ useAccounts: () => ({}) }));
vi.mock("../src/shell/environment", () => ({ useSuiteEnvironment: () => ({}) }));
vi.mock("../src/shell/legacy/banner", () => ({ LegacyBanner: () => null }));
vi.mock("../src/shell/settings/preferences", () => ({ AutosaveStatus: () => null }));
vi.mock("../src/shell/suite-shell", () => ({
  SuiteShell: ({ pageTitle, children }: { pageTitle: string; children: React.ReactNode }) => {
    nav.title = pageTitle;
    return children;
  },
}));

import { SettingsIndex } from "../src/shell/settings/settings-index";
import { SettingsLayout } from "../src/shell/settings/settings-layout";

let wide: { matches: boolean; change?: () => void };
function screen(matches: boolean) {
  wide = { matches };
  vi.spyOn(window, "matchMedia").mockImplementation(
    () =>
      ({
        get matches() {
          return wide.matches;
        },
        addEventListener: (_: string, listener: () => void) => {
          wide.change = listener;
        },
        removeEventListener: () => {
          delete wide.change;
        },
      }) as unknown as MediaQueryList,
  );
}
afterEach(() => {
  vi.restoreAllMocks();
  nav.replace.mockClear();
});

it("mirrors its arrows for right-to-left languages", async () => {
  screen(false);
  nav.path = "/settings/account";
  const view = await mount(h(SettingsLayout, null as never, h(SettingsIndex)));
  for (const arrow of view.host.querySelectorAll("a svg"))
    expect(arrow.classList.contains("suite-rtl-mirror")).toBe(true);
});

it("lists every section on a phone, and opens Account once the window is wide", async () => {
  screen(false);
  nav.path = "/settings";
  const view = await mount(h(SettingsLayout, null as never, h(SettingsIndex)));
  expect(nav.title).toBe("Settings");
  const links = [...view.host.querySelectorAll("nav a")];
  expect(links).toHaveLength(12);
  expect(links.map((link) => link.getAttribute("href"))).toEqual(
    expect.arrayContaining(["/settings/account", "/settings/groups", "/calendar/settings"]),
  );
  expect(view.host.textContent).not.toContain("All settings");
  expect(nav.replace).not.toHaveBeenCalled();
  wide.matches = true;
  await act(async () => wide.change?.());
  expect(nav.replace).toHaveBeenCalledExactlyOnceWith("/settings/account");
  await view.unmount();
  expect(wide.change).toBeUndefined();
});

it("goes straight to Account in a wide window", async () => {
  screen(true);
  const view = await mount(h(SettingsIndex));
  expect(nav.replace).toHaveBeenCalledExactlyOnceWith("/settings/account");
  await view.unmount();
});

it("offers the way back to the list from a section", async () => {
  screen(false);
  nav.path = "/settings/storage";
  const view = await mount(h(SettingsLayout, null as never, "Storage page"));
  expect(nav.title).toBe("Storage");
  const back = view.host.querySelector("a.settings-all");
  expect([back?.textContent, back?.getAttribute("href")]).toEqual(["All settings", "/settings"]);
  await view.unmount();
});
