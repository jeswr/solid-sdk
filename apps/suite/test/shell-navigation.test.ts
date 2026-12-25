// AUTHORED-BY Codex GPT-6.1-Sol
import "./drive-ui-dom";
import { BackLayerProvider } from "@jeswr/suite-ui";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openSharedLayer, watchLayers } from "../src/shell/lib/back-layer";
import { AccountsContext } from "../src/shell/session/accounts-context";
import { SuiteShell } from "../src/shell/suite-shell";
import { act, click, h, mount } from "./drive-ui-dom";
import { shellTestAccounts } from "./shell-test-accounts";

const route = vi.hoisted(() => ({ pathname: "/mail/inbox", desktop: false }));
vi.mock("next/navigation", () => ({
  usePathname: () => route.pathname,
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("next-themes", () => ({ useTheme: () => ({ resolvedTheme: "light", setTheme: vi.fn() }) }));
vi.mock("../src/shell/session/session-guard", () => ({
  SessionGuard: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../src/shell/environment", () => ({ useSuiteEnvironment: () => ({}) }));
vi.mock("../src/shell/account/account-menu", () => ({ AccountMenu: () => null }));
vi.mock("../src/shell/notifications/notifications-bell", () => ({ NotificationsBell: () => null }));
vi.mock("../src/shell/search/search-context", () => ({
  useShellSearchSource: () => undefined,
  useOptionalShellSearchSource: () => null,
}));
vi.mock("../src/shell/search/global-search", () => ({ GlobalSearch: () => null }));
vi.mock("../src/shell/sync/offline-provider", () => ({ useRecentTitle: () => {} }));
vi.mock("../src/shell/sync/online", () => ({ useSyncSnapshot: () => ({}) }));
vi.mock("../src/shell/sync/shell-sync-sheet", () => ({ ShellSyncSheet: () => null }));
vi.mock("../src/welcome/walkthrough", () => ({ WalkthroughDock: () => null }));
vi.mock("@jeswr/suite-ui/sync", () => ({ OfflinePill: () => null }));

/** Where the shell lets Back close what is open. */
const BACK_SCREENS = "(max-width: 1023px), (pointer: coarse)";
beforeEach(() => {
  localStorage.clear();
  route.pathname = "/mail/inbox";
  route.desktop = false;
  vi.spyOn(window, "matchMedia").mockImplementation((media) => ({
    matches: media === (route.desktop ? "(min-width: 1024px)" : BACK_SCREENS),
    media,
    addEventListener() {},
    removeEventListener() {},
    onchange: null,
    addListener() {},
    removeListener() {},
    dispatchEvent: () => true,
  }));
});
afterEach(() => vi.restoreAllMocks());

function tree(
  app: "mail" | "chat" | "drive" = "mail",
  pageTitle = app === "mail" ? "Mail" : app === "chat" ? "Chat" : "Drive",
) {
  return h(
    AccountsContext,
    { value: shellTestAccounts() },
    h(SuiteShell, {
      app,
      pageTitle,
      sidebar: {
        label: "App navigation",
        sections: [],
        header: h("a", { href: "/mail/archive" }, "Archive"),
      },
      children: h("p", null, "Page content"),
    }),
  );
}

it("closes the narrow drawer with Back, and stays on the page", async () => {
  window.history.pushState({ page: "inbox" }, "", "/mail/inbox");
  watchLayers();
  const view = await mount(h(BackLayerProvider, { value: openSharedLayer }, tree()));
  await click(view.host.querySelector('[aria-label="Toggle sidebar"]') as HTMLElement);
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  await vi.waitFor(() => expect(window.history.state).toHaveProperty("suiteLayer"));
  await act(async () => window.history.back());
  await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  expect(window.history.state).toEqual({ page: "inbox" });
});

it.each([
  "mail",
  "chat",
  "drive",
] as const)("closes %s's narrow drawer on a route change once", async (app) => {
  const view = await mount(tree(app));
  const toggle = view.host.querySelector('[aria-label="Toggle sidebar"]') as HTMLElement;
  await click(toggle);
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  route.pathname = "/mail/archive";
  await view.render(tree(app));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  // The drawer's state is never saved, so a reload on the new page can't reopen it (PR 620 F4).
  expect([undefined, null]).toContain(
    JSON.parse(localStorage.getItem("suite.shell.v1") ?? "{}").sidebarOpen,
  );
  await act(() => toggle.focus());
  await click(toggle);
  // Re-rendering the same pathname must allow the drawer to remain open.
  await view.render(tree(app));
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
});

it("keeps a saved desktop preference when the narrow drawer opens and closes (PR 620 F4)", async () => {
  localStorage.setItem("suite.shell.v1", JSON.stringify({ sidebarOpen: true }));
  const view = await mount(tree());
  // A saved desktop "open" never opens the modal drawer on a narrow load.
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  const toggle = view.host.querySelector('[aria-label="Toggle sidebar"]') as HTMLElement;
  await click(toggle);
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  route.pathname = "/mail/archive";
  await view.render(tree());
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(JSON.parse(localStorage.getItem("suite.shell.v1") ?? "{}").sidebarOpen).toBe(true);
});

it("closes the narrow drawer on query-only navigation from a link or form inside it (PR 620 F3)", async () => {
  const view = await mount(
    h(
      AccountsContext,
      { value: shellTestAccounts() },
      h(SuiteShell, {
        app: "chat",
        pageTitle: "Chat",
        sidebar: {
          label: "App navigation",
          sections: [],
          header: h(
            "form",
            { onSubmit: (event: Event) => event.preventDefault() },
            h("input", { "aria-label": "Search chats" }),
            h("button", { type: "submit" }, "Search"),
            h("a", { href: "?q=b" }, "Query link"),
            h("button", { type: "button" }, "Not navigation"),
          ),
        },
        children: h("p", null, "Page content"),
      }),
    ),
  );
  const toggle = view.host.querySelector('[aria-label="Toggle sidebar"]') as HTMLElement;
  await click(toggle);
  const dialog = () => document.querySelector('[role="dialog"]');
  await click(
    [...document.querySelectorAll("button")].find(
      (b) => b.textContent === "Not navigation",
    ) as HTMLElement,
  );
  expect(dialog()).not.toBeNull();
  await click(
    [...document.querySelectorAll("button")].find((b) => b.textContent === "Search") as HTMLElement,
  );
  expect(dialog()).toBeNull();
  await click(toggle);
  await click(
    [...document.querySelectorAll("a")].find((a) => a.textContent === "Query link") as HTMLElement,
  );
  expect(dialog()).toBeNull();
});

it("keeps the desktop sidebar preference when navigating", async () => {
  route.desktop = true;
  const view = await mount(tree());
  expect(view.host.querySelector(".suite-sidebar-slot")?.hasAttribute("hidden")).toBe(false);
  route.pathname = "/mail/archive";
  await view.render(tree());
  expect(view.host.querySelector(".suite-sidebar-slot")?.hasAttribute("hidden")).toBe(false);
});

it.each([
  "mail",
  "chat",
] as const)("uses an unduplicated %s document title, with optional view context", async (app) => {
  const name = app === "mail" ? "Mail" : "Chat";
  const view = await mount(tree(app));
  expect(document.title).toBe(`${name} · Solid Suite`);
  await view.render(tree(app, "Search"));
  expect(document.title).toBe(`Search · ${name} · Solid Suite`);
});

it("keeps the narrow drawer open for clicks that open another tab, window or download (L4)", async () => {
  const stay = (event: Event) => event.preventDefault();
  const view = await mount(
    h(
      AccountsContext,
      { value: shellTestAccounts() },
      h(SuiteShell, {
        app: "chat",
        pageTitle: "Chat",
        sidebar: {
          label: "App navigation",
          sections: [],
          header: h(
            "div",
            null,
            h("a", { href: "?q=new", target: "_blank", onClick: stay }, "New tab"),
            h("a", { href: "/file.txt", download: "", onClick: stay }, "Download"),
            h("a", { href: "?q=c", onClick: stay }, "Plain"),
            h("a", { href: "?q=d", target: "_self", onClick: stay }, "Self"),
          ),
        },
        children: h("p", null, "Page content"),
      }),
    ),
  );
  const toggle = view.host.querySelector('[aria-label="Toggle sidebar"]') as HTMLElement;
  await click(toggle);
  const dialog = () => document.querySelector('[role="dialog"]');
  const link = (text: string) =>
    [...document.querySelectorAll("a")].find((a) => a.textContent === text) as HTMLElement;
  await click(link("New tab"));
  await click(link("Download"));
  await act(async () => {
    link("Plain").dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true }),
    );
    // A click on no element (dispatched on the document itself) or outside the drawer is not a
    // drawer click.
    document.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    document.body.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(dialog()).not.toBeNull();
  await click(link("Self"));
  expect(dialog()).toBeNull();
});

it.each([
  ["/settings", "Settings", "Settings · Solid Suite", "Settings"],
  ["/settings/appearance", "Appearance", "Appearance · Settings · Solid Suite", "Settings"],
  ["/notifications", "Notifications", "Notifications · Solid Suite", "Notifications"],
  ["/search", "Search", "Search · Solid Suite", "Search"],
  ["/home", "Home", "Home · Solid Suite", "Home"],
  ["/home/pod", "Your pod", "Your pod · Home · Solid Suite", "Home"],
])("names the tab at %s without calling the shell's own pages Home", async (pathname, pageTitle, title, header) => {
  route.pathname = pathname;
  await mount(
    h(
      AccountsContext,
      { value: shellTestAccounts() },
      h(SuiteShell, { app: "home", pageTitle, sidebar: null, children: null }),
    ),
  );
  expect(document.title).toBe(title);
  expect(document.querySelector(".suite-topbar-app")?.textContent).toBe(header);
});
