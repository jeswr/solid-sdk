// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import { afterEach, expect, it, vi } from "vitest";
import type { LibraryPhoto } from "../src/apps/photos/lib/data/library";
import { type PlaceMap, usePlaceNames } from "../src/apps/photos/state/places";
import { SearchIndex, tokenize } from "../src/lib/search";
import type { PodSession } from "../src/lib/session/pod-session";
import type { SearchSource } from "../src/shell/lib/search-results";
import { withAppItems } from "../src/shell/search/app-items";
import type { LocalSearchItem } from "../src/shell/search/local-source";
import { act, h, mount } from "./drive-ui-dom";

afterEach(() => vi.restoreAllMocks());

const photo = (id: string) =>
  ({
    ref: id,
    name: id,
    keywords: [],
    exif: { location: { lat: 51.05, long: 3.71 } },
  }) as unknown as LibraryPhoto;

// Each part of a large library that arrived used to name every place twice.
it("names the places once for each part of a library that arrives", async () => {
  const seen = new Set<PlaceMap>();
  let show!: (photos: LibraryPhoto[]) => void;
  const session = {} as PodSession;
  const { useState } = await import("react");
  function Probe() {
    const [photos, setPhotos] = useState([photo("a")]);
    show = setPhotos;
    seen.add(usePlaceNames(session, photos).places);
    return null;
  }
  await mount(h(Probe));
  const latest = () => [...seen].at(-1) as PlaceMap;
  await act(() => vi.dynamicImportSettled());
  expect(latest().get("a")?.name).toBe("Ghent");
  const before = seen.size;
  await act(() => show([photo("a"), photo("b")]));
  await act(() => vi.dynamicImportSettled());
  expect(latest().get("b")?.name).toBe("Ghent");
  expect(seen.size).toBe(before + 1);
});

it("never shows the last account's places while the next one loads", async () => {
  const photos = [photo("a")];
  const seen: PlaceMap[] = [];
  function Probe({ session }: { session: PodSession }) {
    seen.push(usePlaceNames(session, photos).places);
    return null;
  }
  const view = await mount(h(Probe, { session: {} as PodSession }));
  await act(() => vi.dynamicImportSettled());
  expect(seen.at(-1)?.get("a")?.name).toBe("Ghent");
  seen.length = 0;
  await view.render(h(Probe, { session: {} as PodSession }));
  expect(seen[0]?.size).toBe(0);
  await act(() => vi.dynamicImportSettled());
  expect(seen.at(-1)?.get("a")?.name).toBe("Ghent");
});

// The index used to be built again whenever the rest of the storage had been read.
it("indexes a library once, whatever else is searched beside it", async () => {
  const add = vi.spyOn(SearchIndex.prototype, "add");
  const items: LocalSearchItem[] = ["Ghent", "Lisbon"].map((title) => ({
    id: title,
    title,
    type: "data",
    app: "photos",
    href: `/photos/${title}`,
  }));
  const base = (): SearchSource => ({
    search: async () => ({ results: [], source: "local", serverSearch: false }),
  });
  const opened = [{ webId: "me", app: "photos" as const, items }];
  const find = async (query: string) => {
    const { results } = await withAppItems(base(), opened).search(query, {
      signal: new AbortController().signal,
    });
    return results.map(({ title }) => title);
  };
  expect(await find("ghe")).toEqual(["Ghent"]);
  expect(await find("lis")).toEqual(["Lisbon"]);
  expect(add).toHaveBeenCalledTimes(2);
});

// Making a segmenter for every title took most of the time of a search.
it("makes one segmenter of each kind for all texts", () => {
  tokenize("café");
  const make = vi.spyOn(Intl, "Segmenter");
  expect(tokenize("Café by the water").map(({ term }) => term)).toEqual([
    "cafe",
    "by",
    "the",
    "water",
  ]);
  expect(make).not.toHaveBeenCalled();
});
