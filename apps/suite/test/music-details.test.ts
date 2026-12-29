// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { chosenMusic } from "../src/apps/music/lib/data/chosen";
import { type SongDetails, songDetails, songKey } from "../src/apps/music/lib/metadata/details";
import type { AudioMetadata } from "../src/apps/music/lib/metadata/metadata";

const none: AudioMetadata = {
  title: null,
  artist: null,
  album: null,
  track: null,
  disc: null,
  year: null,
  duration: 100,
  coverArtMime: null,
};
const details = (...files: [path: string, tags: Partial<AudioMetadata>][]) =>
  songDetails(files.map(([path, tags]) => ({ path, metadata: { ...none, ...tags } })));
const one = (path: string, tags: Partial<AudioMetadata>) => details([path, tags])[0] as SongDetails;

describe("what a song's tags mean", () => {
  it("keeps a compilation together", () => {
    const tags = { album: "Mix", albumArtist: "VA" };
    expect(one("a.mp3", { ...tags, artist: "Kito" }).albumArtist).toBe("Various Artists");
    // Only the flag, as iTunes writes it, on some of the files.
    const flagged = details(
      ["Mix/1.m4a", { album: "Mix", artist: "Ana", compilation: true }],
      ["Mix/2.m4a", { album: "mix ", artist: "Kito" }],
    );
    expect(flagged.map((song) => song.albumArtist)).toEqual(["Various Artists", "Various Artists"]);
    // Nothing at all but different places on one album.
    const places = details(
      ["Mix/1.mp3", { album: "Mix", artist: "Ana", track: 1 }],
      ["Mix/2.mp3", { album: "Mix", artist: "Kito", track: 2 }],
    );
    expect(places.map((song) => song.albumArtist)).toEqual(["Various Artists", "Various Artists"]);
  });

  it("does not mistake two albums of one title for a compilation", () => {
    const albums = details(
      ["Hits/a1.mp3", { album: "Greatest Hits", artist: "Ana", track: 1 }],
      ["Hits/k1.mp3", { album: "Greatest Hits", artist: "Kito", track: 1 }],
      ["Other/2.mp3", { album: "Greatest Hits", artist: "Olu", track: 2 }],
      ["Loose/x.mp3", { album: "Demos", artist: "Ana" }],
      ["Loose/y.mp3", { album: "Demos", artist: "Kito", track: 4 }],
    );
    expect(albums.map((song) => song.albumArtist)).toEqual(["Ana", "Kito", "Olu", "Ana", "Kito"]);
  });

  it("gives an album with guests to its own artist, and names the guest with the song", () => {
    const songs = details(
      ["North/1.mp3", { title: "One", album: "North", artist: "Halden" }],
      ["North/2.mp3", { title: "Two", album: "North", artist: "Halden feat. Mira Os" }],
      ["North/3.mp3", { title: "Three (ft. Kito)", album: "North", artist: "Halden ft. Kito" }],
      ["North/4.mp3", { title: "Four", album: "North", artist: "Halden & Kito" }],
    );
    expect(songs.map((song) => song.albumArtist)).toEqual(Array(4).fill("Halden"));
    expect(songs.map((song) => `${song.artist}: ${song.title}`)).toEqual([
      "Halden: One",
      "Halden: Two (feat. Mira Os)",
      "Halden: Three (ft. Kito)",
      "Halden & Kito: Four",
    ]);
    // A name that only begins the same is somebody else.
    const others = details(
      ["Mix/1.mp3", { album: "Mix", artist: "Ana", track: 1 }],
      ["Mix/2.mp3", { album: "Mix", artist: "Anastasia", track: 2 }],
    );
    expect(others[0]?.albumArtist).toBe("Various Artists");
    expect(songKey("Two (feat. Mira Os)", "Halden")).toBe(songKey("two", "Halden ft. Mira"));
  });

  it("joins discs that are only named in the album's title or the folder", () => {
    for (const album of [
      "Live [Disc 2]",
      "Live (CD2)",
      "Live, Disc 2",
      "Live - cd 02",
      "Live CD2",
      "Live (Disc 2 of 3)",
    ])
      expect(one("1.mp3", { album, disc: 1 }), album).toMatchObject({ album: "Live", disc: 2 });
    for (const album of ["Disc 2", "Discotheque 2", "CD", "Abcd 2"])
      expect(one("1.mp3", { album }), album).toMatchObject({ album, disc: null });
    const songs = details(
      ["Road/CD1/1.mp3", { album: "Road", artist: "Ana", track: 1 }],
      ["Road/Disc 2 - Live/1.mp3", { album: "Road", artist: "Kito", track: 1 }],
      ["Road/CD1/2.mp3", { album: "Road", artist: "Ana", track: 2, disc: 7 }],
    );
    expect(songs.map((song) => song.disc)).toEqual([1, 2, 7]);
    expect(songs[1]?.albumArtist).toBe("Various Artists");
  });

  it("reads the file's name when there are no tags", () => {
    expect(one("Rips/03 - Olive Tree - First Snow.mp3", {})).toMatchObject({
      title: "First Snow",
      artist: "Olive Tree",
      album: "Unknown album",
      track: 3,
      tagged: false,
    });
    expect(one("04. Untitled Demo.mp3", {})).toMatchObject({
      title: "Untitled Demo",
      artist: "Unknown artist",
      track: 4,
    });
    expect(one("A - B - C.mp3", {}).title).toBe("A - B - C");
    expect(one("99 Lamps.mp3", { title: "99 Lamps", artist: "Ana" })).toMatchObject({
      title: "99 Lamps",
      track: null,
      tagged: true,
    });
    expect(one("1999.mp3", {}).title).toBe("1999");
    expect(one("00 Intro.mp3", {})).toMatchObject({ title: "Intro", track: null });
    // With a title but no artist, the name is not taken apart.
    expect(one("Ana - Song.mp3", { title: "Song" }).artist).toBe("Unknown artist");
  });
});

describe("what someone chose", () => {
  const file = (path: string, type = "", size = 1) => ({
    path,
    file: new File([new Uint8Array(size)], path.split("/").at(-1) as string, { type }),
  });
  it("takes the songs of a folder in their order, with pictures and lyrics", async () => {
    const { files, unsupported } = chosenMusic([
      file("Album/10 Last.mp3", "audio/mpeg"),
      file("Album/2 Second.flac"),
      file("Album/2 second.LRC"),
      file("Album/folder.jpg"),
      file("Album/Cover.PNG", "image/png", 3),
      file("Album/holiday.jpg"),
      file("Album/CD2/1 Other disc.opus"),
      file("Album/._10 Last.mp3", "audio/mpeg"),
      file("Album/list.m3u", "audio/x-mpegurl"),
      file("__MACOSX/x.mp3"),
      file("loose.aac"),
      file("Album/old.wma"),
      file("Album/odd", "audio/unheard-of"),
      file(".DS_Store"),
    ]);
    expect(files.map(({ path, type }) => [path, type])).toEqual([
      ["Album/2 Second.flac", "audio/flac"],
      ["Album/10 Last.mp3", "audio/mpeg"],
      ["Album/CD2/1 Other disc.opus", "audio/ogg"],
      ["loose.aac", "audio/aac"],
    ]);
    expect(unsupported).toEqual(["old.wma", "odd"]);
    expect(await files[0]?.lyrics?.()).toBe("\0");
    expect(files[1]?.lyrics).toBeUndefined();
    const cover = await files[2]?.cover?.();
    expect(cover).toEqual({ type: "image/png", bytes: new Uint8Array(3) });
    expect(files[3]?.cover).toBeUndefined();
    expect((await files[0]?.read())?.byteLength).toBe(1);
  });
  it("leaves out a picture too large for a cover", () => {
    const huge = { path: "a/cover.jpg", file: { name: "cover.jpg", type: "", size: 2 ** 30 } };
    const { files } = chosenMusic([huge as never, file("a/1.mp3")]);
    expect(files[0]?.cover).toBeUndefined();
  });
});
