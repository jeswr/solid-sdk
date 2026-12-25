// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from "vitest";
import { alreadyUploaded } from "../src/apps/photos/lib/data/duplicates";
import type { LibraryPhoto } from "../src/apps/photos/lib/data/library";

const photo = (name: string, contentUrl: string, readOnly = false) =>
  ({ name, contentUrl, readOnly }) as LibraryPhoto;
const library = [
  photo("IMG_1.jpg", "one"),
  photo("img_1.JPG", "two"),
  photo("IMG_2.jpg", "unknown"),
  photo("IMG_3.jpg", "three", true),
];
const sizes: Record<string, number> = { one: 100, two: 90, three: 100 };
const measure = async (url: string) => sizes[url];

it.each([
  ["the same file", "IMG_1.jpg", 100, undefined, true],
  ["a file whose original was stored without its location", "IMG_1.jpg", 95, 90, true],
  ["another picture with the same name", "IMG_1.jpg", 95, 91, false],
  ["a file whose location can't be removed here", "IMG_1.jpg", 95, undefined, false],
  ["a stored original that can't be measured", "IMG_2.jpg", 100, 90, false],
  ["an imported photo", "IMG_3.jpg", 100, 90, false],
  ["a new name", "IMG_4.jpg", 100, 90, false],
])("tells %s", async (_, name, size, stripped, expected) => {
  expect(await alreadyUploaded({ name, size }, library, measure, async () => stripped)).toBe(
    expected,
  );
});
it("does not read a file whose name is new", async () => {
  const read = vi.fn(async () => 1);
  await alreadyUploaded({ name: "IMG_4.jpg", size: 1 }, library, measure, read);
  expect(read).not.toHaveBeenCalled();
});
