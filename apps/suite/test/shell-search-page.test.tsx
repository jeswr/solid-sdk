// AUTHORED-BY Claude Opus 5.6
import "./drive-ui-dom";
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import Page from "../src/app/(suite)/search/page";
import type { SearchResult } from "../src/shell/lib/search-results";
import type { GlobalSearchProps } from "../src/shell/search/global-search";
import { AccountsContext } from "../src/shell/session/accounts-context";
import { SuiteShell } from "../src/shell/suite-shell";
import { act, click, h, mount } from "./drive-ui-dom";
import { shellTestAccounts } from "./shell-test-accounts";

const state = vi.hoisted(() => ({
  address: "",
  replace: vi.fn(),
  search: vi.fn(),
  box: undefined as unknown as GlobalSearchProps,
}));
const router = vi.hoisted(() => ({ push: vi.fn(), replace: state.replace }));
const source = vi.hoisted(() => ({ search: state.search }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/search",
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(state.address),
}));
vi.mock("next-themes", () => ({ useTheme: () => ({ resolvedTheme: "light", setTheme: vi.fn() }) }));
vi.mock("../src/shell/session/session-guard", () => ({
  SessionGuard: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../src/shell/environment", () => ({ useSuiteEnvironment: () => ({}) }));
vi.mock("../src/shell/account/account-menu", () => ({ AccountMenu: () => null }));
vi.mock("../src/shell/notifications/notifications-bell", () => ({ NotificationsBell: () => null }));
vi.mock("../src/shell/search/search-context", () => ({
  useShellSearchSource: () => source,
  useOptionalShellSearchSource: () => source,
}));
vi.mock("../src/shell/search/global-search", () => ({
  GlobalSearch: (props: GlobalSearchProps) => {
    state.box = props;
    return null;
  },
}));
vi.mock("../src/shell/sync/offline-provider", () => ({ useRecentTitle: () => {} }));
vi.mock("../src/shell/sync/online", () => ({ useSyncSnapshot: () => ({}) }));
vi.mock("../src/shell/sync/shell-sync-sheet", () => ({ ShellSyncSheet: () => null }));
vi.mock("../src/welcome/walkthrough", () => ({ WalkthroughDock: () => null }));
vi.mock("@jeswr/suite-ui/sync", () => ({ OfflinePill: () => null }));

const row = (title: string, app: SearchResult["app"]): SearchResult => ({
  id: title,
  title,
  app,
  type: "data",
  href: `/${app}`,
});
beforeEach(() => {
  vi.clearAllMocks();
  state.search.mockResolvedValue({
    results: [row("Tea list", "notes"), row("Buy tea", "tasks")],
    source: "local",
    serverSearch: false,
  });
});
const page = () => h(AccountsContext, { value: shellTestAccounts() }, h(Page));

it("searches everything, shows the address's app filter and clears it from the address", async () => {
  state.address = "q=tea&scope=tasks";
  const view = await mount(page());
  await act(async () => {});
  expect(state.search.mock.calls[0]?.[0]).toBe("tea");
  expect(state.search.mock.calls[0]?.[1]).not.toHaveProperty("scope");
  expect(state.box).toMatchObject({ query: "tea" });
  expect(state.box).not.toHaveProperty("scope");
  expect(view.host.textContent).toContain("Buy tea");
  expect(view.host.textContent).not.toContain("Tea list");
  const clear = [...view.host.querySelectorAll("button")].find(
    (button) => button.textContent === "Clear filters",
  );
  await click(clear as HTMLElement);
  expect(state.replace).toHaveBeenCalledWith("/search?q=tea");
  expect(view.host.textContent).toContain("Tea list");
  await view.unmount();
});

it.each([
  ["home", undefined],
  ["permissions", undefined],
  ["ask", undefined],
  ["agent", undefined],
  ["insights", undefined],
  ["tasks", { app: "tasks", label: "Tasks" }],
] as const)("limits the box in %s to %o", async (app, scope) => {
  const view = await mount(
    h(
      AccountsContext,
      { value: shellTestAccounts() },
      h(SuiteShell, { app, sidebar: null, pageTitle: "Page", children: null }),
    ),
  );
  expect(state.box.scope).toEqual(scope);
  await view.unmount();
});
