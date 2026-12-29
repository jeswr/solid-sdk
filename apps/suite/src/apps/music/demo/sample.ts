// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6 (playable songs, released years and genres)
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import type { PodSession } from "@/lib/session/pod-session";
import { createDocument, musicRoot, provision } from "../lib/data/library";
import { SOLID_SUITE_AGENT } from "../lib/data/playback";
import {
  Album,
  Artist,
  historyShard,
  loadMusic,
  MusicNode,
  MusicWriteError,
  PlaybackEvent,
  Playlist,
  putConfirmed,
  readLibrary,
  Store,
  saveMusic,
  syncLikedPlaylist,
  Track,
} from "../lib/model";
import { S } from "../lib/model/vocab";
import {
  type DemoSong,
  MAX_SONG_SECONDS,
  MIN_SONG_SECONDS,
  SONG_STYLES,
  songMarker,
} from "./songs/spec";

const pending = new WeakMap<typeof globalThis.fetch, Promise<void>>();
export function ensureSample(
  session: Pick<PodSession, "mode" | "fetch" | "storageUrl" | "webId">,
  now = new Date(),
  needed: (urls: readonly string[]) => Promise<void> = async () => {},
): Promise<void> {
  let task = pending.get(session.fetch);
  if (!task) {
    task = seed(session, now, needed).catch((error: unknown) => {
      pending.delete(session.fetch);
      throw error;
    });
    pending.set(session.fetch, task);
  }
  return task;
}
const ARTISTS = [
  "Mira & the Tides",
  "The Paper Satellites",
  "Juniper Coast",
  "Sol Anara",
  "Lumen Quartet",
  "Echo Orchard",
];
const ALBUMS = [
  { title: "Soft Horizons", year: 2022, genre: "Ambient" },
  { title: "Maps of the Evening", year: 2024, genre: "Electronic" },
  { title: "Saltwater Letters", year: 2019, genre: "Folk" },
  { title: "A Room of Sun", year: 2023, genre: "Bossa nova" },
  { title: "After the Rain", year: 2017, genre: "Classical" },
  { title: "Night Garden", year: 2025, genre: "Downtempo" },
  { title: "Small Hours", year: 2020, genre: "Piano" },
  { title: "Golden Thread", year: 2026, genre: "Electronic" },
];
const TITLES = [
  "Morning Glass",
  "The Long Way Home",
  "Quiet Current",
  "Blue Hour",
  "Wildflower",
  "Paper Moon",
  "Lanterns",
  "Halfway to June",
  "Open Windows",
  "Still Water",
  "Low Tide",
  "Silver Lines",
  "Driftwood",
  "Woven Light",
  "Northbound",
  "A Little Further",
  "Sunroom",
  "Amber Sky",
  "First Light",
  "Warm Rain",
  "Falling Into Place",
  "The Green Room",
  "Cloud Study",
  "Unfolding",
  "Slow Sunday",
  "Night Bloom",
  "Old Photographs",
  "Between Stations",
  "Faraway Fields",
  "Daybreak",
  "Small Hours",
  "Sleepless City",
  "Passing Trains",
  "Winter Song",
  "Almost Home",
  "Golden Thread",
  "Cedar Road",
  "New Leaves",
  "Last Summer",
  "Everything in Time",
];
/** Every sample song's recipe: its album decides the sound, its own title everything else. */
export const SAMPLE_SONGS: readonly DemoSong[] = TITLES.map((title, i) => ({
  style: SONG_STYLES[Math.floor(i / 5)] as DemoSong["style"],
  seed: Array.from(title).reduce(
    (hash, char) => (Math.imul(hash, 31) + (char.codePointAt(0) as number)) >>> 0,
    i,
  ),
  seconds: MIN_SONG_SECONDS + 14 + ((i * 37) % (MAX_SONG_SECONDS - MIN_SONG_SECONDS - 14)),
}));

async function seed(
  session: Pick<PodSession, "mode" | "fetch" | "storageUrl" | "webId">,
  now: Date,
  needed: (urls: readonly string[]) => Promise<void>,
) {
  if (session.mode !== "demo") return;
  const { fetch, storageUrl } = session;
  const base = musicRoot(storageUrl);
  async function exists(url: string) {
    const response = await fetch(url, { method: "HEAD" });
    if (response.ok) return true;
    if (response.status === 404) return false;
    throw new Error("Could not open Music sample storage");
  }
  async function createMissing(url: string, dataset: Store) {
    try {
      await createDocument(fetch, storageUrl, url, dataset);
    } catch (error) {
      if (!(error instanceof MusicWriteError) || error.status !== 412) throw error;
    }
  }
  const started = `${base}sample-started.ttl`;
  const completed = `${base}sample-complete.ttl`;
  // The newest marker first, so a settled demo costs one request.
  const playable = `${base}sample-songs.ttl`;
  if (await exists(playable)) return;
  const songUrl = (i: number) => `${base}files/song-${i + 1}.wav`;
  const putSongs = async () => {
    await needed(SAMPLE_SONGS.map((_, i) => songUrl(i)));
    await putSampleSongs(fetch, storageUrl, songUrl);
  };
  if (await exists(completed)) {
    await makeOldSamplePlayable(fetch, base, songUrl, putSongs);
    await createMissing(playable, new Store());
    return;
  }
  // Existing user libraries must not acquire sample songs. The start marker precedes
  // provisioning, so an interruption at any subsequent write can resume on Retry.
  if (!(await exists(started))) {
    if (await exists(base)) return;
    const marker = new Store();
    new MusicNode(started, marker).writeString(`${S}dateCreated`, now.toISOString());
    await createMissing(started, marker);
  }
  const marker = await loadMusic(fetch, started);
  now = new Date(new MusicNode(started, marker.dataset).strings(`${S}dateCreated`)[0] as string);
  await provision(fetch, storageUrl, session);
  await putSongs();
  const artistData = new Store();
  const albumData = new Store();
  const trackData = new Store();
  const artistIds = ARTISTS.map((name, i) => {
    const artist = new Artist(`${base}artists/catalog.ttl#artist-${i}`, artistData).stampType();
    artist.title = name;
    return artist.value;
  });
  const albumIds = ALBUMS.map(({ title, year }, i) => {
    const album = new Album(`${base}albums/catalog.ttl#album-${i}`, albumData).stampType();
    album.title = title;
    album.year = year;
    album.setArtist(artistIds[i % 6] as string);
    return album.value;
  });
  const trackIds = TITLES.map((title, i) => {
    const track = new Track(`${base}tracks/catalog.ttl#track-${i}`, trackData).stampType();
    track.title = title;
    track.setArtist(artistIds[Math.floor(i / 5) % 6] as string);
    track.setAlbum(albumIds[Math.floor(i / 5)] as string);
    track.durationSeconds = (SAMPLE_SONGS[i] as DemoSong).seconds;
    track.contentUrl = songUrl(i);
    track.genre = (ALBUMS[Math.floor(i / 5)] as (typeof ALBUMS)[number]).genre;
    track.loved = i % 5 === 0;
    track.writeString(`${S}trackNumber`, String((i % 5) + 1));
    track.writeString(`${S}discNumber`, "1");
    track.writeString(`${S}dateCreated`, new Date(now.getTime() - i * 86400000).toISOString());
    return track.value;
  });
  await createMissing(`${base}artists/catalog.ttl`, artistData);
  await createMissing(`${base}albums/catalog.ttl`, albumData);
  await createMissing(`${base}tracks/catalog.ttl`, trackData);
  for (const [slug, name, description, ids] of [
    [
      "slow-mornings",
      "Slow mornings",
      "A soft start, an open window, and nowhere to rush.",
      trackIds.slice(0, 6),
    ],
    [
      "after-hours",
      "After hours",
      "For the last train and the quiet walk home.",
      trackIds.slice(25, 33),
    ],
    [
      "ghent-weekend",
      "Ghent weekend",
      "Picked with Carol for the train there and back.",
      [5, 10, 15, 11, 36, 8, 18, 12, 38].map((i) => trackIds[i] as string),
    ],
    [
      "deep-focus",
      "Deep focus",
      "Quiet enough to think, long enough to finish something.",
      [20, 30, 2, 21, 31, 23, 3, 32, 24, 34, 1, 26].map((i) => trackIds[i] as string),
    ],
  ] as const) {
    const url = `${base}playlists/${slug}.ttl`;
    const dataset = new Store();
    const playlist = new Playlist(`${url}#it`, dataset).stampType();
    playlist.title = name;
    playlist.writeString(`${S}description`, description);
    playlist.setTracks(ids);
    await createMissing(url, dataset);
  }
  const shards = new Map<string, Store>();
  for (let i = 0; i < 300; i++) {
    // Each wider window favours a different artist. Times are never in the future.
    const days = i < 12 ? 0 : i < 42 ? 1 + (i % 5) : i < 102 ? 8 + (i % 20) : 31 + ((i * 7) % 365);
    const artistIndex = i < 12 ? 0 : i < 42 ? 1 : i < 102 ? 2 : 3;
    const startTime =
      days === 0
        ? new Date(
            new Date(`${now.toISOString().slice(0, 10)}T00:00:00Z`).getTime() +
              Math.floor(
                ((now.getTime() -
                  new Date(`${now.toISOString().slice(0, 10)}T00:00:00Z`).getTime()) *
                  i) /
                  12,
              ),
          )
        : new Date(now.getTime() - days * 86400000 - (i % 60) * 60000);
    const url = historyShard(base, startTime);
    const dataset = shards.get(url) ?? new Store();
    shards.set(url, dataset);
    const play = new PlaybackEvent(`${url}#sample-${i}`, dataset).stampType();
    play.trackIri = trackIds[artistIndex * 5 + (i % 5)] as string;
    play.startTime = startTime;
    play.agent = i % 3 === 0 ? "https://open.spotify.com/" : SOLID_SUITE_AGENT;
  }
  for (const [url, dataset] of shards) await createMissing(url, dataset);
  const liked = new Store();
  syncLikedPlaylist(liked, `${base}playlists/liked.ttl#it`, readLibrary(trackData).tracks);
  await createMissing(`${base}playlists/liked.ttl`, liked);
  await createMissing(completed, new Store());
  await createMissing(playable, new Store());
}

/** All at once: the demo pod saves writes that arrive together in one go. */
async function putSampleSongs(
  fetch: typeof globalThis.fetch,
  storageUrl: string,
  songUrl: (i: number) => string,
): Promise<void> {
  const scoped = createPodScopedFetch(storageUrl, { fetch, maxRedirects: 0 });
  await Promise.all(
    SAMPLE_SONGS.map(async (song, i) => {
      const response = await scoped(songUrl(i), {
        method: "PUT",
        headers: { "Content-Type": "audio/wav", "If-None-Match": "*" },
        body: songMarker(song),
      });
      if (!putConfirmed(response.status) && response.status !== 412)
        throw new MusicWriteError(response.status, response.headers.get("etag"));
    }),
  );
}

/** Demos saved before every song could play get their audio; the person's own changes stay. */
async function makeOldSamplePlayable(
  fetch: typeof globalThis.fetch,
  base: string,
  songUrl: (i: number) => string,
  putSongs: () => Promise<void>,
): Promise<void> {
  const url = `${base}tracks/catalog.ttl`;
  let doc: Awaited<ReturnType<typeof loadMusic>>;
  try {
    doc = await loadMusic(fetch, url);
  } catch {
    // The sample library is gone, so there is nothing to upgrade.
    return;
  }
  const known = new Map(readLibrary(doc.dataset).tracks.map((track) => [track.value, track]));
  let changed = false;
  for (const [i, song] of SAMPLE_SONGS.entries()) {
    const track = known.get(`${url}#track-${i}`);
    if (!track || (track.contentUrl && !track.contentUrl.endsWith("/files/sample-chime.wav")))
      continue;
    track.contentUrl = songUrl(i);
    track.durationSeconds = song.seconds;
    changed = true;
  }
  if (!changed || !doc.etag) return;
  await putSongs();
  await saveMusic(fetch, base, url, doc.dataset, { ifMatch: doc.etag });
}
