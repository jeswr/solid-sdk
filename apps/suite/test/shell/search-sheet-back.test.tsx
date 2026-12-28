// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "../../../../packages/suite-ui/node_modules/@testing-library/react";

vi.mock("next/navigation", () => ({
  usePathname: () => "/contacts",
  useRouter: () => ({ push: vi.fn() }),
}));

import { BackLayerProvider } from "@jeswr/suite-ui";
import { openSharedLayer, watchLayers } from "../../src/shell/lib/back-layer";
import { AppSearch } from "../../src/shell/search/app-search";
import { GlobalSearch } from "../../src/shell/search/global-search";

const source = {
  load: async () => ({ version: 1, items: [], recentQueries: [] }),
  query: async () => ({ items: [], nextCursor: null }),
};

it.each([
  [
    "an app's search",
    <AppSearch
      key="app"
      app="contacts"
      search={{ placeholder: "Search", action: "/contacts", scopeLabel: "in Contacts" }}
    />,
  ],
  [
    "the suite's search",
    <GlobalSearch key="suite" source={source as never} onOpen={vi.fn()} onSeeAll={vi.fn()} />,
  ],
])("closes the sheet of %s with Back on a phone, and stays on the page", async (_name, search) => {
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  watchLayers();
  history.pushState({ page: "contacts" }, "", "/contacts");
  const { unmount } = render(
    <BackLayerProvider value={openSharedLayer}>{search}</BackLayerProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
  expect(screen.getByRole("dialog")).toBeTruthy();
  await waitFor(() => expect(history.state).toHaveProperty("suiteLayer"));
  act(() => history.back());
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(history.state).toEqual({ page: "contacts" });
  unmount();
});
