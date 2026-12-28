// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from "vitest";
import { createPhotoCache } from "../src/apps/journal/lib/photo-cache";

it("keeps the photos seen last, within a limit, and asks again after a failure", async () => {
  const read = vi.fn(async (_url: string) => new Blob(["12345"]));
  const photo = createPhotoCache(read, 10);
  await photo("a");
  await photo("b");
  await photo("a");
  expect(read).toHaveBeenCalledTimes(2);
  // One still being read has no size to give back.
  let arrive!: (blob: Blob) => void;
  read.mockReturnValueOnce(new Promise((resolve) => (arrive = resolve)));
  const slow = photo("slow");
  // "b" was looked at longest ago, so it makes room.
  await photo("c");
  await photo("a");
  await photo("c");
  expect(read).toHaveBeenCalledTimes(4);
  await photo("b");
  expect(read).toHaveBeenCalledTimes(5);
  await photo("d");
  arrive(new Blob(["1"]));
  await slow;

  read.mockRejectedValueOnce(new Error("offline"));
  await expect(photo("e")).rejects.toThrow("offline");
  await expect(photo("e")).resolves.toBeInstanceOf(Blob);
});
