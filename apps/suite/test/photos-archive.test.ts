// AUTHORED-BY Claude Opus 5.6
import { unzipSync } from "fflate";
import { expect, it, vi } from "vitest";
import { photoArchive, TooLargeError, uniqueNames } from "../src/apps/photos/lib/library/archive";

it("gives every file a name of its own that any computer accepts", () => {
  expect(uniqueNames(["a.jpg", "A.jpg", "a (2).jpg", "x/y:z.png", "plain", "plain"])).toEqual([
    "a.jpg",
    "A (2).jpg",
    "a (2) (2).jpg",
    "x-y-z.png",
    "plain",
    "plain (2)",
  ]);
});

const photo = (id: string, dateTimeOriginal?: string) => ({
  id,
  exif: dateTimeOriginal ? { dateTimeOriginal } : {},
});
const items = [
  { photo: photo("one", "2024-07-01T10:20:30.000Z"), name: "Beach.jpg" },
  { photo: photo("two", "1890-01-01T00:00:00.000Z"), name: "Beach.jpg" },
  { photo: photo("gone"), name: "Gone.jpg" },
  { photo: photo("undated"), name: "Undated.jpg" },
];
const read = async ({ id }: { id: string }) => {
  if (id === "gone") throw new Error("404");
  return new Blob([id]);
};

it("puts photos in one file as they are, and counts those that can't be read", async () => {
  const progress = vi.fn();
  const { archive, missing } = await photoArchive(items, read, progress);
  expect(archive.type).toBe("application/zip");
  expect(missing).toBe(1);
  expect(progress.mock.calls).toEqual([[1], [2], [3], [4]]);
  const files = unzipSync(new Uint8Array(await archive.arrayBuffer()));
  expect(
    Object.entries(files).map(([name, bytes]) => [name, new TextDecoder().decode(bytes)]),
  ).toEqual([
    ["Beach.jpg", "one"],
    ["Beach (2).jpg", "two"],
    ["Undated.jpg", "undated"],
  ]);
});

it("stops when it is told to, and before it grows too large", async () => {
  const later = vi.fn(read);
  await expect(
    photoArchive(items, later, () => {
      throw new DOMException("Stopped", "AbortError");
    }),
  ).rejects.toThrow("Stopped");
  expect(later).toHaveBeenCalledOnce();
  await expect(photoArchive(items, read, () => {}, 4)).rejects.toBeInstanceOf(TooLargeError);
});
