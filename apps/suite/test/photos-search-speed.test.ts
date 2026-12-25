// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from "vitest";
import type { LibraryPhoto } from "../src/apps/photos/lib/data/library";
import { type PlaceMap, usePlaceNames } from "../src/apps/photos/state/places";
import { SearchIndex, tokenize } from "../src/lib/search";
import type { PodSession } from "../src/lib/session/pod-session";
import type { SearchSource } from "../src/shell/lib/search-results";
import { withAppItems } from "../src/shell/search/app-items";
import type { LocalSearchItem } from "../src/shell/search/local-source";
import { act, h, mount } from "./drive-ui-dom";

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
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(latest().get("a")?.name).toBe("Ghent");
  });
  const before = seen.size;
  await act(async () => {
    show([photo("a"), photo("b")]);
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  expect(latest().get("b")?.name).toBe("Ghent");
  expect(seen.size).toBe(before + 1);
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
