// AUTHORED-BY Codex GPT-6
// PHOTOS_MEASURE=1 pnpm exec vitest run test/photos-library-speed.test.ts --maxWorkers=2 --no-coverage --reporter=verbose
import { expect, it } from "vitest";
import { searchIndex, searchOffers } from "../src/apps/photos/lib/data/search";
import cities from "../src/apps/photos/lib/geo/cities.json";
import { placeNamer } from "../src/apps/photos/lib/geo/places";
import { dayOf } from "../src/apps/photos/lib/library/dates";
import { flowBoxes, layoutFlow } from "../src/apps/photos/lib/library/flow";
import { createLocalSearchSource } from "../src/shell/search/local-source";
import { libraryPhoto } from "./photos-library-fixture";

// Check the results, not the speed of the test runner. Use photos.measure.mjs for frame times.
it("lays out 3,000 photos and finds the same photos in the header and on the results page", async () => {
  const times: Record<string, number> = {};
  const photos = Array.from({ length: 3000 }, (_, index) => libraryPhoto(index));
  let start = performance.now();
  const mark = (phase: string) => {
    const now = performance.now();
    times[phase] = Math.round((now - start) * 10) / 10;
    start = now;
  };
  const layout = layoutFlow(
    photos.map((photo) => ({ day: dayOf(photo), ratio: 4 / 3 })),
    { width: 375, columns: 3, gap: 2, grouped: true, rowHeight: 120 },
  );
  const boxes = flowBoxes(layout);
  mark("layoutMs");
  const name = placeNamer(cities, []);
  const places = new Map(
    photos.map(({ ref, exif: { location } }) => [ref, name(location.lat, location.long)] as const),
  );
  mark("placesMs");
  const context = { places, albums: [] };
  const offers = searchOffers(photos, context);
  mark("offersMs");
  const find = searchIndex(photos, context);
  mark("pageIndexMs");
  const found = find("lighthouse");
  mark("pageQueryMs");
  const source = createLocalSearchSource(
    photos.map((photo) => ({
      id: photo.ref,
      app: "photos",
      type: "data",
      href: "/photos",
      title: photo.name,
      body: photo.keywords.join(" "),
    })),
  );
  const options = { signal: new AbortController().signal };
  const first = await source.search("ligh", options);
  mark("headerFirstMs");
  const next = await source.search("lighthouse", options);
  mark("headerNextMs");
  if (process.env.PHOTOS_MEASURE) console.log(times);
  expect(boxes).toHaveLength(3000);
  expect(offers).toContainEqual({ label: "Ghent", kind: "Place", query: "Ghent" });
  expect(found).toHaveLength(1500);
  const refs = found.map(({ ref }) => ref);
  for (const { results } of [first, next]) expect(results.map(({ id }) => id)).toEqual(refs);
});
