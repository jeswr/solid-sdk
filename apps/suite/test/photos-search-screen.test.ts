// AUTHORED-BY Codex GPT-6
import { afterEach, expect, it, vi } from "vitest";
import { SearchScreen } from "../src/apps/photos/components/search-screen";
import type { LibraryPhoto } from "../src/apps/photos/lib/data/library";
import * as search from "../src/apps/photos/lib/data/search";
import type { usePhotos } from "../src/apps/photos/state/photos-context";
import { usePhotosSearchItems } from "../src/apps/photos/state/use-search-items";
import { act, h, mount } from "./drive-ui-dom";
import { libraryPhoto } from "./photos-library-fixture";

const state = vi.hoisted(() => ({ query: "", current: vi.fn(), header: vi.fn() }));
vi.mock("../src/apps/photos/state/photos-context", () => ({ usePhotos: state.current }));
vi.mock("../src/shell/search/search-context", () => ({ useAppSearchItems: state.header }));
vi.mock("../src/apps/photos/components/address", () => ({
  usePageAddress: () => ({ search: new URLSearchParams({ q: state.query }) }),
}));
vi.mock("../src/apps/photos/components/collections", () => ({
  PhotoCollection: ({ photos }: { photos: LibraryPhoto[] }) => photos.map((p) => p.name).join(", "),
}));
vi.mock("../src/shell/app-frame", () => ({ AppHeading: "h1" }));
vi.mock("../src/apps/photos/components/library-state", () => ({ LibraryState: "div" }));
afterEach(() => vi.restoreAllMocks());

const library = () => ({
  session: { webId: "https://alice.demo.pod/profile#me" },
  photos: [libraryPhoto(0), libraryPhoto(1)],
  status: "ready",
  albums: [],
  favourites: [] as string[],
});

it("builds the results index only for a query, then reuses it until the library changes", async () => {
  const build = vi.spyOn(search, "searchIndex");
  const data = library();
  state.current.mockReturnValue(data);
  state.query = "";
  const view = await mount(h(SearchScreen));
  await act(() => vi.dynamicImportSettled());
  expect(view.host.textContent).toContain("Ghent");
  expect(build).not.toHaveBeenCalled();
  state.query = "lighthouse";
  await view.render(h(SearchScreen));
  expect(view.host.textContent).toBe("Photo 0");
  state.query = "harbour";
  await view.render(h(SearchScreen));
  expect(view.host.textContent).toBe("Photo 1");
  expect(build).toHaveBeenCalledOnce();
  data.photos = [...data.photos, libraryPhoto(3)];
  await view.render(h(SearchScreen));
  expect(view.host.textContent).toBe("Photo 1, Photo 3");
  expect(build).toHaveBeenCalledTimes(2);
});

it("keeps the header's photo entries when a new suggestion appears", async () => {
  const data = library();
  function Header() {
    usePhotosSearchItems(data as unknown as ReturnType<typeof usePhotos>);
    return h("input", { "data-global-search": true });
  }
  const view = await mount(h(Header));
  const items = () => state.header.mock.lastCall?.[2];
  expect(items()).toBeUndefined();
  await act(() => view.host.querySelector("input")?.focus());
  await act(() => vi.dynamicImportSettled());
  expect(items()).toContainEqual(expect.objectContaining({ title: "Ghent", parent: "Place" }));
  const last = items().at(-1);
  expect(last.title).toBe("Photo 1");
  data.favourites = [last.id];
  await view.render(h(Header));
  expect(items()).toContainEqual(expect.objectContaining({ title: "Favourites" }));
  expect(items().at(-1)).toBe(last);
});
