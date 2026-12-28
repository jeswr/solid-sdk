// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { useContext } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  render,
  waitFor,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import type { SearchResult, SearchSource } from "../src/shell/lib/search-results";
import { withAppItems } from "../src/shell/search/app-items";
import type { LocalSearchItem } from "../src/shell/search/local-source";
import {
  ShellSearchProvider,
  useAppSearchItems,
  useShellSearchSource,
} from "../src/shell/search/search-context";
import { AccountsContext } from "../src/shell/session/accounts-context";

const SENT = "https://pod.example/Open day.ttl";
const ALICE = "https://pod.example/alice#me";
const accounts = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock("../src/shell/session/accounts-provider", () => ({ useAccounts: () => accounts.current }));
beforeEach(() => {
  accounts.current = { active: { id: "a", webId: ALICE }, status: "ready", fetch: vi.fn() };
});
afterEach(cleanup);

const item = (title: string, id = `https://pod.example/${title}.ttl`): LocalSearchItem => ({
  id,
  title,
  type: "document",
  app: "forms",
  href: `/forms?form=${title}`,
});
const signal = new AbortController().signal;
const titles = async (source: SearchSource, query: string, scope?: "forms" | "docs") =>
  (await source.search(query, { signal, ...(scope && { scope }) })).results.map((r) => r.title);

it("looks only at an app's own items within that app, and puts them first elsewhere", async () => {
  const known: SearchResult[] = [
    { ...item("Open day as a file", "https://pod.example/Open day.ttl#form"), app: "drive" },
    { ...item("Open day plan"), app: "docs" },
  ];
  const base = {
    search: vi.fn(async () => ({ results: known, source: "local" as const, serverSearch: false })),
  };
  expect(withAppItems(base, [])).toBe(base);
  const source = withAppItems(base, [{ webId: ALICE, app: "forms", items: [item("Open day")] }]);
  expect(await titles(source, "open d", "forms")).toEqual(["Open day"]);
  expect(await titles(source, "rota", "forms")).toEqual([]);
  expect(base.search).not.toHaveBeenCalled();
  expect(await titles(source, "open", "docs")).toEqual(["Open day as a file", "Open day plan"]);
  // The storage's own listing of the same document is not shown twice.
  expect(await titles(source, "open")).toEqual(["Open day", "Open day plan"]);
});

it("finds within an app everything that app lists, whichever app opens it", async () => {
  // Drive lists documents: its box used to suggest files only.
  const base = {
    search: vi.fn(async () => ({ results: [], source: "local" as const, serverSearch: false })),
  };
  const items = [{ ...item("Open day plan"), app: "docs" as const }];
  const source = withAppItems(base, [{ webId: ALICE, app: "forms", items, extra: true }]);
  expect(await titles(source, "open", "forms")).toEqual(["Open day plan"]);
});

it("adds items kept outside the storage to those found in it, after them", async () => {
  const results: SearchResult[] = [{ ...item("Open day plan"), app: "docs" }];
  const base = {
    search: vi.fn(async () => ({ results, source: "local" as const, serverSearch: false })),
  };
  const theirs = { ...item("Open day at Bea's"), app: "docs" as const };
  const source = withAppItems(base, [
    // What the storage has is not shown twice.
    {
      webId: ALICE,
      app: "docs",
      items: [{ ...item("Open day plan"), app: "docs" }, theirs],
      extra: true,
    },
    { webId: ALICE, app: "forms", items: [item("Open day")] },
  ]);
  expect(await titles(source, "open", "docs")).toEqual(["Open day plan", "Open day at Bea's"]);
  expect(await titles(source, "open")).toEqual(["Open day", "Open day plan", "Open day at Bea's"]);
});

it("finds what an app has loaded, also after leaving it, but never for another account", async () => {
  let source: SearchSource | undefined;
  let changes = 0;
  function Look() {
    const next = useShellSearchSource();
    if (next !== source) changes++;
    source = next;
    return null;
  }
  function App({ items }: { items: LocalSearchItem[] | undefined }) {
    useAppSearchItems(ALICE, "forms", items);
    return null;
  }
  const page = (items?: LocalSearchItem[], app = true) => (
    <ShellSearchProvider>
      <Look />
      {app && <App items={items} />}
    </ShellSearchProvider>
  );
  const find = (query: string) => titles(source as SearchSource, query, "forms");
  const view = render(page());
  expect(await find("open")).toEqual([]);
  view.rerender(page([item("Open day")]));
  await waitFor(async () => expect(await find("open")).toEqual(["Open day"]));
  // The same list built again does not restart a search.
  changes = 0;
  view.rerender(page([item("Open day")]));
  expect(changes).toBe(0);
  view.rerender(page([item("Closing day")]));
  await waitFor(async () => expect(await find("day")).toEqual(["Closing day"]));
  view.rerender(page(undefined, false));
  expect(await find("day")).toEqual(["Closing day"]);

  accounts.current = { ...accounts.current, active: { id: "b", webId: "https://b.example/#me" } };
  view.rerender(page(undefined, false));
  expect(await find("day")).toEqual([]);
  accounts.current = { ...accounts.current, active: null, status: "signed-out" };
  view.rerender(page(undefined, false));
  expect(await find("day")).toEqual([]);
});

// Search used to list a form deleted in Drive until Forms was opened again.
it("forgets an item once any app deletes its document", async () => {
  let source: SearchSource | undefined;
  let send: typeof fetch | undefined;
  const answer = vi.fn(async () => new Response(null, { status: 403 }));
  accounts.current = { ...accounts.current, fetch: answer };
  function Look() {
    source = useShellSearchSource();
    send = useContext(AccountsContext)?.fetch;
    useAppSearchItems(ALICE, "forms", [item("Open day", `${SENT}#form`), item("Closing day")]);
    return null;
  }
  render(
    <ShellSearchProvider>
      <Look />
    </ShellSearchProvider>,
  );
  const find = () => titles(source as SearchSource, "day", "forms");
  await waitFor(async () => expect(await find()).toHaveLength(2));
  await act(async () => send?.(SENT, { method: "DELETE" }));
  expect(await find()).toHaveLength(2);
  answer.mockImplementation(async () => new Response(null, { status: 204 }));
  await act(async () => send?.(SENT, { method: "PUT" }));
  expect(await find()).toHaveLength(2);
  await act(async () => send?.(SENT, { method: "DELETE" }));
  expect(await find()).toEqual(["Closing day"]);
});
