// AUTHORED-BY Claude Opus 5.5
// "Remove location" removes location only (Photos F12, sst-26ml): the original filename, the
// capture date and time and a Takeout caption stay with the photo, and the option's help text
// says so rather than implying a wider promise.
import { expect, it } from "vitest";
import { scenes } from "../src/apps/photos/demo/images";
import { type ImageEncoder, preparePhoto } from "../src/apps/photos/lib/model";
import { REMOVE_LOCATION_HELP } from "../src/apps/photos/lib/model/location-copy";

const encoder: ImageEncoder = {
  dimensions: async () => ({ width: 4, height: 4 }),
  stripLocation: async (blob) => new Blob(["stripped"], { type: blob.type }),
  thumbnail: async () => new Blob(["thumb"], { type: "image/webp" }),
};

it("keeps the filename, capture time and caption while removing location", async () => {
  const prepared = await preparePhoto(
    "https://pod.example/",
    {
      id: "a",
      name: "IMG_0001.png",
      original: new Blob([Uint8Array.from(atob(scenes[0][0]), (c) => c.charCodeAt(0))], {
        type: "image/png",
      }),
      stripLocation: true,
      metadata: {
        dateTimeOriginal: "2026-05-01T10:00:00.000Z",
        location: { lat: 51.5074, long: -0.1278 },
        description: "Picnic",
      },
    },
    encoder,
    "2026-11-11T12:00:00.000Z",
  );
  expect(prepared.photo.exif.location).toBeUndefined();
  expect(prepared.photo.name).toBe("IMG_0001.png");
  expect(prepared.photo.exif.dateTimeOriginal).toBe("2026-05-01T10:00:00.000Z");
  expect(prepared.photo.description).toBe("Picnic");
});

it("says in the option's help text what is kept", () => {
  expect(REMOVE_LOCATION_HELP).toMatch(
    /file's name, the date and time it was taken and any caption are kept/u,
  );
});
