// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import {
  Album,
  Artist,
  Playlist,
  parseMusic,
  Store,
  serializeMusic,
  Track,
} from "../src/apps/music/lib/model";
import {
  fingerprintOf,
  LIST_LIMITS,
  label,
  paragraph,
  readList,
  type SharedList,
  sharedTracks,
  UnreadableListError,
  writeList,
} from "../src/apps/music/lib/shared/list";

const folder = `https://friend.test/music/shared/${"a1".repeat(16)}/`;
const at = (key: string) => `${folder}list.ttl#${key}`;
const list: SharedList = {
  kind: "playlist",
  name: "Evening",
  description: "",
  order: ["song-1", "song-2", "song-1"],
  songs: [
    {
      key: "song-1",
      title: "One",
      artists: ["Mira Example", "The Guests"],
      album: "album-1",
      seconds: 61,
      track: 2,
      disc: 1,
      audio: "aa-1.mp3",
      cover: "bb-1.jpg",
      lyrics: "cc-1.lrc",
    },
    { key: "song-2", title: "Two", artists: [] },
  ],
  albums: [{ key: "album-1", title: "Skies", artists: ["Mira Example"], year: 2024 }],
};
const stored = async (dataset: Store) =>
  readList(await parseMusic(await serializeMusic(dataset), `${folder}list.ttl`), folder);

describe("a shared list's description", () => {
  it("has a name for what has none, and no description where there is none", () => {
    expect([label(undefined, "Untitled"), label(" \n ", "Untitled")]).toEqual([
      "Untitled",
      "Untitled",
    ]);
    expect(paragraph(undefined)).toBe("");
  });
  it("reads back as it was written", async () => {
    expect(fingerprintOf(await stored(writeList(folder, list)))).toBe(fingerprintOf(list));
    const album: SharedList = {
      kind: "album",
      name: "Skies",
      description: "",
      order: ["song-2", "song-1", "song-3"],
      songs: [
        { key: "song-1", title: "B", artists: ["Mira Example"], album: "it" },
        { key: "song-2", title: "A", artists: ["Mira Example"], album: "it", track: 1 },
        { key: "song-3", title: "B", artists: ["Mira Example"], album: "it" },
      ],
      albums: [{ key: "it", title: "Skies", artists: ["Mira Example"], cover: "bb-1.jpg" }],
    };
    expect(fingerprintOf(await stored(writeList(folder, album)))).toBe(fingerprintOf(album));
    const empty = { ...album, order: [], songs: [] };
    expect(fingerprintOf(await stored(writeList(folder, empty)))).toBe(fingerprintOf(empty));
  });
  it("becomes songs that the player can play, in the list's order", () => {
    const tracks = sharedTracks(folder, list);
    expect(tracks.map(({ title }) => title)).toEqual(["One", "Two", "One"]);
    expect(tracks[0]).toMatchObject({
      artist: "Mira Example, The Guests",
      albumTitle: "Skies",
      contentUrl: `${folder}aa-1.mp3`,
      imageUrl: `${folder}bb-1.jpg`,
      lyricsUrl: `${folder}cc-1.lrc`,
      trackNumber: 2,
      discNumber: 1,
      shared: folder,
    });
    expect(tracks[1]).toMatchObject({ artist: "Unknown artist", albumTitle: "Unknown album" });
    expect(tracks[1]?.contentUrl).toBeUndefined();
    expect(sharedTracks(folder, { ...list, order: ["song-9"] })).toEqual([]);
  });
  it("follows only files and songs of its own, whatever it says", () => {
    const dataset = writeList(folder, list);
    const song = new Track(at("song-1"), dataset);
    song.contentUrl = "https://elsewhere.test/a.mp3";
    song.imageUrl = "https://friend.test/private/photo.jpg";
    song.lyricsUrl = `${folder}../secret.lrc`;
    song.setAlbum("https://elsewhere.test/#album");
    song.clear("https://schema.org/trackNumber");
    song.writeString("https://schema.org/trackNumber", "-4");
    song.title = `  ${"x".repeat(9000)}\u0000`;
    new Playlist(at("it"), dataset).setTracks([
      at("song-1"),
      "https://elsewhere.test/#song",
      at("song-404"),
      at("a b"),
      at("it"),
    ]);
    const read = readList(dataset, folder);
    expect(read.order).toEqual(["song-1"]);
    expect(read.albums).toEqual([]);
    expect(read.songs[0]).toEqual({
      key: "song-1",
      title: "x".repeat(LIST_LIMITS.text),
      artists: ["Mira Example", "The Guests"],
      seconds: 61,
      disc: 1,
    });
  });
  it("stays within its limits", () => {
    const dataset = new Store();
    const playlist = new Playlist(at("it"), dataset).stampType();
    playlist.title = "Long";
    const track = new Track(at("song-1"), dataset).stampType();
    track.title = "One";
    for (let n = 0; n < 40; n++) {
      const artist = new Artist(at(`artist-${n}`), dataset).stampType();
      artist.title = `Artist ${n}`;
      track.addQuads(track.modelQuads("LibraryTrack", "byArtist", artist.value));
    }
    playlist.setTracks(Array.from({ length: LIST_LIMITS.songs + 10 }, () => at("song-1")));
    const read = readList(dataset, folder);
    expect(read.order).toHaveLength(LIST_LIMITS.songs);
    expect(read.songs[0]?.artists).toHaveLength(LIST_LIMITS.artists);
  });
  it("refuses a document that describes no list", () => {
    const dataset = new Store();
    expect(() => readList(dataset, folder)).toThrow(UnreadableListError);
    new Album(at("it"), dataset).stampType();
    expect(readList(dataset, folder)).toMatchObject({ kind: "album", name: "Untitled", songs: [] });
  });
});
