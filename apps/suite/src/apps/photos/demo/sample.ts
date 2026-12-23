// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { addDays, storyDates } from "../../../lib/demo-pod/story/facts";
import type { PodSession } from "../../../lib/session/pod-session";
import { changeMembers, coverAlbum, createAlbum, saveAlbum } from "../lib/data/albums";
import { preferenceStore, setFavourites } from "../lib/data/favourites";
import { destinationConfirmer, destinationGuard } from "../lib/data/private-destination";
import { statusOf } from "../lib/data/shared";
import { photoDataStorage } from "../lib/data/storage";
import { uploadFiles } from "../lib/data/upload";
import type { ImageEncoder } from "../lib/model";
import { scenes } from "./images";

function blob(value: string, type: string) {
  return new Blob([Uint8Array.from(atob(value), (char) => char.charCodeAt(0))], { type });
}
const running = new WeakMap<PodSession, Promise<void>>();
export function ensureSample(session: PodSession): Promise<void> {
  const existing = running.get(session);
  if (existing) return existing;
  const work = seed(session).catch((error: unknown) => {
    running.delete(session);
    throw error;
  });
  running.set(session, work);
  return work;
}
async function seed(session: PodSession) {
  if (session.mode !== "demo") return;
  // The demo pod lives in the browser; the shared guard checks its owner-only policy too.
  const verifyDestination = destinationGuard(session);
  const io = photoDataStorage(session.fetch, session.storageUrl, { verifyDestination });
  try {
    await io.list(io.root);
    return;
  } catch (error) {
    if (statusOf(error) !== 404) throw error;
  }
  const names = [
    "Morning by the lake",
    "Garden in bloom",
    "Ghent waterfront",
    "Evening walk",
    "Quiet water",
    "First flowers",
    "Ghent rooftops",
    "Distant hills",
    "Weekend escape",
    "Autumn garden",
    "Canal reflections",
    "Last light",
    "Lake breeze",
  ];
  const refs: string[] = [];
  const now = Date.now();
  const { ghent } = storyDates(now);
  // The Ghent photos were taken on the trip: one each day, between the trains there and back. The rest are spread out up to today.
  const takenAt = (index: number) =>
    index % 4 === 2
      ? Date.parse(
          `${addDays(ghent.start, (index - 2) / 4)}T${["15:20", "12:20", "10:20"][(index - 2) / 4]}:00Z`,
        )
      : now - index * 3.5 * 86_400_000;
  for (let index = 0; index < names.length; index++) {
    const scene = scenes[index % scenes.length] as readonly [string, string];
    const date = new Date(takenAt(index)).toISOString();
    const video = index === names.length - 1;
    const encoder: ImageEncoder = {
      dimensions: async () => ({
        width: 160,
        height: 100,
        ...(video ? { durationSeconds: 62.5 } : {}),
      }),
      stripLocation: async (value) => value,
      thumbnail: async () => blob(scene[1], "image/webp"),
    };
    const result = (
      await uploadFiles(
        io,
        [
          {
            name: names[index] as string,
            original: video
              ? new Blob(["Demo video unavailable offline"], { type: "video/mp4" })
              : blob(scene[0], "image/png"),
          },
        ],
        {
          encoder,
          stripLocation: false,
          now: date,
          id: () => `sample-${index + 1}`,
          verifyDestination,
          confirmWrite: destinationConfirmer(session),
        },
      )
    )[0];
    if (!result?.ok) throw new Error("Couldn't create sample photos");
    const loaded = await io.loadPhoto(result.url);
    if (loaded.photo && loaded.etag)
      await io.savePhoto(
        result.url,
        {
          ...loaded.photo,
          keywords:
            index % 4 === 2
              ? ["ghent", "travel"]
              : index % 2
                ? ["garden", "weekend"]
                : ["water", "weekend"],
          exif: {
            ...loaded.photo.exif,
            dateTimeOriginal: date,
            ...(index < 3
              ? {
                  make: "FUJIFILM",
                  model: "X-T5",
                  lensModel: "XF 23mm",
                  fNumber: 2.8,
                  iso: 200,
                  exposureTimeSec: 0.004,
                  focalLengthMm: 23,
                }
              : {}),
            ...(index % 4 === 2 ? { location: { lat: 51.0543, long: 3.7174 } } : {}),
          },
        },
        { etag: loaded.etag },
      );
    refs.push(`${result.url}#it`);
  }
  for (const [name, indices] of [
    ["Ghent trip", [2, 6, 10]],
    ["Garden", [1, 5, 9]],
  ] as const) {
    const album = await createAlbum(io, name, new Date(now).toISOString());
    const populated = changeMembers(
      album,
      indices.map((index) => refs[index] as string),
      true,
    );
    await saveAlbum(io, coverAlbum(populated, populated.members[0] as string));
  }
  await setFavourites(
    preferenceStore(session.fetch, session.storageUrl, verifyDestination),
    [refs[0] as string, refs[2] as string],
    true,
  );
}
