// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { assetMarker } from "../../../lib/demo-pod/assets";
import { addDays, dayFrom, storyDates } from "../../../lib/demo-pod/story/facts";
import type { PodSession } from "../../../lib/session/pod-session";
import { changeMembers, coverAlbum, createAlbum, saveAlbum } from "../lib/data/albums";
import { preferenceStore, setFavourites } from "../lib/data/favourites";
import {
  destinationConfirmer,
  destinationGuard,
  rememberVerifiedDestinations,
} from "../lib/data/private-destination";
import { statusOf } from "../lib/data/shared";
import { photoDataStorage } from "../lib/data/storage";
import { type PreparedPhoto, thumbnailPlan } from "../lib/model";
import { SAMPLE_CLIP, SAMPLE_PHOTOS, type SampleSlug } from "./library";

type Slug = SampleSlug | typeof SAMPLE_CLIP.slug;
interface Shot {
  readonly slug: Slug;
  /** The calendar day and the time on the clock where it was taken. */
  readonly day: string;
  readonly time: string;
  readonly caption?: string;
  readonly tags?: readonly string[];
  readonly at?: { readonly lat: number; readonly long: number };
  readonly camera?: boolean;
}
const GARDEN = { lat: 48.209, long: -27.389 };
const LIBRARY = { lat: 48.2062, long: -27.3943 };

/** Alice's camera roll, following the dates that the whole demo shares. */
export function sampleShots(now: number): Shot[] {
  const { today, ghent, gardenDaysAgo } = storyDates(now);
  const [friday, saturday, sunday] = [0, 1, 2].map((days) => addDays(ghent.start, days)) as [
    string,
    string,
    string,
  ];
  const garden = dayFrom(now, -gardenDaysAgo);
  const harbour = addDays(today, -4);
  const lake = addDays(today, -47);
  const wood = addDays(today, -58);
  const lastYear = `${Number(today.slice(0, 4)) - 1}${today.slice(4)}`.replace("-02-29", "-02-28");
  const trip = { tags: ["ghent", "travel"], camera: true };
  const plot = { tags: ["garden"], at: GARDEN };
  return [
    { slug: "cat", day: addDays(today, -1), time: "20:35", caption: "Not sorry about the bed." },
    { slug: "misty-field", day: addDays(today, -2), time: "08:05", tags: ["walks"] },
    { slug: "gulls", day: harbour, time: "14:10", caption: "Waiting for my sandwich." },
    { slug: "seal", day: harbour, time: "14:32", caption: "He stayed for ten minutes." },
    { slug: "sailing-boat", day: harbour, time: "14:50" },
    { slug: "turbines", day: harbour, time: "16:20", tags: ["sunset"] },
    { slug: "harbour-evening", day: harbour, time: "16:24", tags: ["sunset"] },
    { slug: "dahlia", day: garden, time: "10:05", caption: "Dana's favourite.", ...plot },
    { slug: "sunflower-bee", day: garden, time: "10:12", ...plot },
    { slug: "poppies", day: garden, time: "10:26", ...plot },
    { slug: "poppy-butterfly", day: garden, time: "10:28", ...plot },
    {
      slug: "tomatoes",
      day: garden,
      time: "10:45",
      caption: "One for the pot, one for me.",
      ...plot,
    },
    { slug: "greenhouse", day: garden, time: "11:15", ...plot },
    {
      slug: "onions",
      day: garden,
      time: "11:20",
      caption: "Alex's rows, straight at last.",
      ...plot,
    },
    {
      slug: "cafe-morning",
      day: sunday,
      time: "09:10",
      caption: "Breakfast before the train.",
      at: { lat: 51.0561, long: 3.7213 },
      ...trip,
    },
    {
      slug: "canal-autumn",
      day: sunday,
      time: "10:40",
      at: { lat: 51.0602, long: 3.7262 },
      ...trip,
    },
    {
      slug: "ghent-square",
      day: saturday,
      time: "11:20",
      caption: "Worth all the stairs.",
      at: { lat: 51.0536, long: 3.7249 },
      ...trip,
    },
    {
      slug: "ghent-waffle",
      day: saturday,
      time: "14:30",
      caption: "Carol says these were the best of the trip.",
      at: { lat: 51.0551, long: 3.7239 },
      ...trip,
    },
    {
      slug: "ghent-violas",
      day: saturday,
      time: "15:05",
      at: { lat: 51.0571, long: 3.7198 },
      ...trip,
    },
    {
      slug: "ghent-belfry",
      day: friday,
      time: "15:10",
      at: { lat: 51.0539, long: 3.7243 },
      ...trip,
    },
    {
      slug: "coffee",
      day: friday,
      time: "16:05",
      caption: "Coffee with Carol, out of the cold.",
      at: { lat: 51.0548, long: 3.7226 },
      ...trip,
    },
    {
      slug: "ghent-skating",
      day: friday,
      time: "18:40",
      caption: "Carol, much faster than me.",
      at: { lat: 51.0538, long: 3.7236 },
      ...trip,
    },
    { slug: "autumn-tree", day: lake, time: "11:05", at: LIBRARY, tags: ["walks", "autumn"] },
    { slug: "pond-reflections", day: lake, time: "11:30", at: LIBRARY, tags: ["walks", "autumn"] },
    { slug: "duck", day: lake, time: "11:34", at: LIBRARY, tags: ["walks"] },
    { slug: "towpath", day: wood, time: "15:20", tags: ["walks"] },
    { slug: "maple-leaves", day: wood, time: "15:48", tags: ["walks", "autumn"] },
    { slug: "spider-web", day: addDays(wood, -1), time: "08:15", tags: ["walks", "autumn"] },
    { slug: "blackberries", day: addDays(today, -96), time: "17:30", caption: "Two for the jam." },
    { slug: "misty-park", day: lastYear, time: "09:20", caption: "First fog of the winter." },
  ];
}
const ALBUMS: readonly {
  name: string;
  description: string;
  cover: Slug;
  slugs: readonly Slug[];
}[] = [
  {
    name: "Ghent trip",
    description: "A long weekend with Carol.",
    cover: "ghent-belfry",
    slugs: [
      "ghent-belfry",
      "coffee",
      "ghent-skating",
      "ghent-square",
      "ghent-waffle",
      "ghent-violas",
      "cafe-morning",
      "canal-autumn",
    ],
  },
  {
    name: "Garden",
    description: "Little Lantern, mostly on Saturdays.",
    cover: "dahlia",
    slugs: [
      "dahlia",
      "sunflower-bee",
      "poppies",
      "poppy-butterfly",
      "tomatoes",
      "greenhouse",
      "onions",
    ],
  },
  {
    name: "Harbour",
    description: "",
    cover: "sailing-boat",
    slugs: ["gulls", "seal", "sailing-boat", "turbines", "harbour-evening"],
  },
];
const FAVOURITES: readonly Slug[] = ["ghent-skating", "seal", "poppy-butterfly"];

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

function prepare(root: string, shot: Shot, now: number): PreparedPhoto {
  const video = shot.slug === SAMPLE_CLIP.slug;
  const media = video
    ? SAMPLE_CLIP
    : (SAMPLE_PHOTOS.find(({ slug }) => slug === shot.slug) as (typeof SAMPLE_PHOTOS)[number]);
  const extension = video ? "webm" : "jpg";
  const id = `sample-${media.slug}`;
  const path = `/samples/photos/${media.slug}`;
  // Added to the library a couple of hours after it was taken, and never in the future.
  const created = new Date(
    Math.min(now, new Date(`${shot.day}T${shot.time}:00`).getTime() + 7_200_000),
  ).toISOString();
  return {
    itemUrl: `${root}items/${id}.ttl`,
    photo: {
      ...(video ? { kind: "video" as const, durationSeconds: SAMPLE_CLIP.durationSeconds } : {}),
      name: media.title,
      ...(shot.caption ? { description: shot.caption } : {}),
      contentUrl: `${root}originals/${id}.${extension}`,
      thumbnailUrl: `${root}thumbs/${id}.webp`,
      keywords: [...(shot.tags ?? [])],
      exif: {
        dateTimeOriginal: `${shot.day}T${shot.time}:00.000Z`,
        pixelWidth: media.width,
        pixelHeight: media.height,
        ...(shot.at ? { location: { ...shot.at } } : {}),
        ...(shot.camera
          ? {
              make: "FUJIFILM",
              model: "X-T5",
              lensModel: "XF23mmF2",
              fNumber: 2.8,
              iso: 200,
              exposureTimeSec: 0.004,
              focalLengthMm: 23,
            }
          : {}),
      },
      created,
      modified: created,
    },
    original: new Blob([assetMarker({ path: `${path}.${extension}`, size: media.size })], {
      type: video ? "video/webm" : "image/jpeg",
    }),
    thumbnail: new Blob([assetMarker({ path: `${path}-thumb.webp`, size: media.thumbnailSize })], {
      type: "image/webp",
    }),
    plan: thumbnailPlan(media.width, media.height),
  };
}

async function seed(session: PodSession) {
  if (session.mode !== "demo") return;
  // The demo pod lives in the browser; the shared guard checks its owner-only policy too.
  const verifyDestination = rememberVerifiedDestinations(destinationGuard(session));
  const io = photoDataStorage(session.fetch, session.storageUrl, { verifyDestination });
  try {
    await io.list(io.root);
    return;
  } catch (error) {
    if (statusOf(error) !== 404) throw error;
  }
  const now = Date.now();
  const refs = new Map<Slug, string>();
  const [first, ...rest] = sampleShots(now).map((shot) => {
    const prepared = prepare(io.root, shot, now);
    refs.set(shot.slug, `${prepared.itemUrl}#it`);
    return prepared;
  });
  const confirm = destinationConfirmer(session);
  const save = (prepared: PreparedPhoto | undefined) =>
    io.uploadPrepared(prepared ? [prepared] : [], verifyDestination, confirm);
  // The first photo creates the folders; the others then share the demo pod's commits.
  await save(first);
  await Promise.all(rest.map(save));
  const ref = (slug: Slug) => refs.get(slug) as string;
  for (const { name, description, cover, slugs } of ALBUMS) {
    const album = await createAlbum(io, name, new Date(now).toISOString());
    const members = changeMembers(album, slugs.map(ref), true);
    await saveAlbum(
      io,
      coverAlbum({ ...members, ...(description && { description }) }, ref(cover)),
    );
  }
  await setFavourites(
    preferenceStore(session.fetch, session.storageUrl, verifyDestination),
    FAVOURITES.map(ref),
    true,
  );
}
