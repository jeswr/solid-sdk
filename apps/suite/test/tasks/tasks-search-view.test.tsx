// AUTHORED-BY Claude Opus 5.6
import { beforeEach, expect, it, vi } from "vitest";
import { SearchView } from "../../src/apps/tasks/components/views/search-view";
import { act, click, h, mount } from "../drive-ui-dom";

const state = vi.hoisted(() => ({ query: "", search: vi.fn() }));
const source = { search: state.search };
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams({ q: state.query }),
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("../../src/shell/search/search-context", () => ({ useShellSearchSource: () => source }));
beforeEach(() => vi.clearAllMocks());

const task = { id: "a", title: "Buy tea", type: "task", app: "tasks", href: "/tasks/t/a" };
const answer = (results: unknown[]) => ({ results, source: "local", serverSearch: false });
async function shown(query: string) {
  state.query = query;
  const view = await mount(h(SearchView));
  await act(async () => {});
  return view.host;
}

it("lists the tasks that match, with a way on to everything", async () => {
  state.search.mockResolvedValue(answer([task]));
  const host = await shown(" tea ");
  expect(state.search).toHaveBeenCalledWith("tea", expect.objectContaining({ scope: "tasks" }));
  expect(host.querySelector("h1")?.textContent).toBe("Results for “tea”");
  const links = [...host.querySelectorAll("a")].map((link) => link.getAttribute("href"));
  expect(links).toEqual(["/tasks/t/a", "/search?q=tea"]);
});

it("says when nothing matches, and asks for a word when there is none", async () => {
  state.search.mockResolvedValue(answer([]));
  expect((await shown("tea")).textContent).toContain("Search all of Solid Suite");
  state.search.mockClear();
  expect((await shown("")).textContent).toContain("Type in the search box");
  expect(state.search).not.toHaveBeenCalled();
});

it("can try again after a failure", async () => {
  state.search.mockRejectedValueOnce(new Error("No")).mockResolvedValueOnce(answer([task]));
  const host = await shown("tea");
  expect(host.textContent).not.toContain("Buy tea");
  await click(host.querySelector("button") as Element);
  await act(async () => {});
  expect(host.textContent).toContain("Buy tea");
});
