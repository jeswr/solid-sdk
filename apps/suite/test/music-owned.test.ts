// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import { SetFrom, TermAs, TermFrom } from "@rdfjs/wrapper";
import { describe, expect, it, vi } from "vitest";
import { chosenMusic } from "../src/apps/music/lib/data/chosen";
import { importMusic, importProblem, NoLongerSharedError } from "../src/apps/music/lib/data/import";
import {
  createDocument,
  loadLibrary,
  musicRoot,
  provision,
} from "../src/apps/music/lib/data/library";
import {
  addDriveAudio,
  audioType,
  createMusicBinary,
  linkOwnedSongs,
  listDriveAudio,
  matchesMusicBinary,
  OwnedRecordingConflictError,
  SongIndex,
} from "../src/apps/music/lib/data/owned";
import {
  recordOwnedPlay,
  SOLID_SUITE_AGENT,
  shouldRecordPlay,
} from "../src/apps/music/lib/data/playback";
import { LYRICS_LIMITS } from "../src/apps/music/lib/lyrics";
import { type SongDetails, songDetails } from "../src/apps/music/lib/metadata/details";
import { type AudioMetadata, extractAudioCover } from "../src/apps/music/lib/metadata/metadata";
import {
  Album,
  Artist,
  DataFactory,
  historyShard,
  loadMusic,
  MusicNode,
  readHistory,
  Store,
  saveMusic,
  serializeMusic,
  Track,
} from "../src/apps/music/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { flac, id3, join, mpeg, png, text } from "./music-metadata-fixtures";
import { sampleWav } from "./music-wav";

const root = "https://owned.test/alice/";
const owner = { webId: `${root}profile#me`, mode: "demo" as const };
const base = musicRoot(root);
const metadata: AudioMetadata = {
  title: "Paper Moon",
  artist: "Mira Example",
  album: "Fictional Skies",
  track: 7,
  disc: 2,
  year: 2024,
  duration: 2,
  coverArtMime: null,
};
const file = () => ({
  name: "Paper Moon.flac",
  type: "audio/flac",
  bytes: flac().buffer,
  lyrics: "[00:00.00]Paper moon\n[00:01.00]Shining",
});
/** One song through the same steps as a whole folder. */
async function linkOwnedRecording(
  fetch: typeof globalThis.fetch,
  storage: string,
  contentUrl: string,
  tags: AudioMetadata,
  path: string,
  coverUrl?: string,
  lyricsUrl?: string,
): Promise<string> {
  const [details] = songDetails([{ path, metadata: tags }]) as [SongDetails];
  const [id] = await linkOwnedSongs(fetch, storage, [{ contentUrl, details, coverUrl, lyricsUrl }]);
  if (typeof id !== "string") throw id;
  return id;
}
async function uploadMusicFile(
  fetch: typeof globalThis.fetch,
  storage: string,
  {
    name,
    type,
    bytes,
    lyrics,
  }: { name: string; type: string; bytes: ArrayBuffer; lyrics?: string },
  owner: { webId: string; mode: "demo" },
) {
  const { files } = chosenMusic([
    { file: new File([bytes], name, { type }), path: name },
    ...(lyrics === undefined
      ? []
      : [{ file: new File([lyrics], "l"), path: name.replace(/\.[^.]+$/u, ".lrc") }]),
  ]);
  if (!files.length) throw new Error("Not a song");
  const outcome = await importMusic(files, { fetch, storage, owner });
  if (outcome.failed[0]) throw outcome.failed[0].error;
  return outcome.added[0]
    ? { id: outcome.added[0], status: "added" }
    : { id: outcome.existing[0], status: "already-owned" };
}
const failure =
  (
    fetch: typeof globalThis.fetch,
    predicate: (url: string, init?: RequestInit) => boolean,
    status = 500,
  ): typeof globalThis.fetch =>
  async (input, init) =>
    predicate(String(input), init) ? new Response(null, { status }) : fetch(input, init);

async function imported(
  pod: ReturnType<typeof createDemoPod>,
  options: { album?: boolean; artist?: boolean } = {},
) {
  await provision(pod.fetch, root, owner);
  const data = new Store();
  const artist = new Artist(`${base}artists/imported.ttl#it`, data).stampType();
  artist.title = metadata.artist as string;
  const album = new Album(`${base}albums/imported.ttl#it`, data).stampType();
  album.title = metadata.album as string;
  album.setArtist(artist.value);
  const track = new Track(`${root}integrations/spotify/music/tracks.ttl#it`, data).stampType();
  track.title = " ＰＡＰＥＲ   MOON ";
  if (options.artist !== false) track.setArtist(artist.value);
  if (options.album !== false) track.setAlbum(album.value);
  track.sourceUrl = "https://open.spotify.com/track/example";
  for (const id of [artist.value, album.value, track.value])
    await createDocument(
      pod.fetch,
      root,
      id.split("#")[0] as string,
      new Store(data.getQuads(DataFactory.namedNode(id), null, null, null)),
    );
  return { track, artist, album };
}

describe("Owned music", () => {
  it("uploads tags, audio, embedded artwork and synced LRC, then retries without duplicate songs", async () => {
    const pod = createDemoPod({ root });
    const { id } = await uploadMusicFile(pod.fetch, root, file(), owner);
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", file().bytes));
    const uploadId = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0"))
      .join("")
      .slice(0, 32);
    let library = await loadLibrary(pod.fetch, root);
    expect(library.tracks).toHaveLength(1);
    expect(library.tracks[0]).toMatchObject({
      id,
      title: "Paper Moon",
      artist: "Mira Example",
      albumTitle: "Fictional Skies",
      trackNumber: 7,
      discNumber: 2,
      durationSeconds: 2,
      contentUrl: `${base}files/${uploadId}.flac`,
      lyricsUrl: `${base}files/${uploadId}.lrc`,
      imageUrl: `${base}files/${uploadId}-cover.png`,
    });
    expect(
      new Uint8Array(await (await pod.fetch(`${base}files/${uploadId}-cover.png`)).arrayBuffer()),
    ).toEqual(png);
    expect(await (await pod.fetch(`${base}files/${uploadId}.lrc`)).text()).toBe(file().lyrics);
    await uploadMusicFile(pod.fetch, root, file(), owner);
    library = await loadLibrary(pod.fetch, root);
    expect(library.tracks).toHaveLength(1);
    expect(library.models.albums[0]?.imageUrl).toBe(`${base}files/${uploadId}-cover.png`);
    await expect(
      uploadMusicFile(pod.fetch, root, { ...file(), name: "Renamed.flac" }, owner),
    ).resolves.toEqual({ id, status: "already-owned" });
  });
  it("links an imported track and preserves its source, credits and album, including existing artwork", async () => {
    const pod = createDemoPod({ root });
    const { track, album } = await imported(pod);
    expect((await uploadMusicFile(pod.fetch, root, file(), owner)).id).toBe(track.value);
    let library = await loadLibrary(pod.fetch, root);
    expect(library.tracks).toHaveLength(1);
    expect(library.tracks[0]?.sourceUrl).toContain("spotify");
    expect(library.tracks[0]?.albumId).toBe(album.value);
    const cover = library.models.albums[0]?.imageUrl;
    await linkOwnedRecording(
      pod.fetch,
      root,
      library.tracks[0]?.contentUrl as string,
      metadata,
      "x",
      `${base}files/other-cover.png`,
    );
    library = await loadLibrary(pod.fetch, root);
    expect(library.models.albums[0]?.imageUrl).toBe(cover);
  });
  it("uses filename fallbacks, reuses artist and album identities for new tracks, and needs no tags/cover/LRC", async () => {
    const pod = createDemoPod({ root });
    const { artist, album } = await imported(pod);
    const id = await linkOwnedRecording(
      pod.fetch,
      root,
      `${base}files/another.wav`,
      { ...metadata, title: "Another" },
      "ignored.wav",
    );
    let library = await loadLibrary(pod.fetch, root);
    expect(library.tracks.find((t) => t.id === id)).toMatchObject({
      artistId: artist.value,
      albumId: album.value,
    });
    const wav = { id: "wav", name: "My song.wav", type: "", bytes: sampleWav() };
    await uploadMusicFile(pod.fetch, root, wav, owner);
    library = await loadLibrary(pod.fetch, root);
    expect(library.tracks.find((t) => t.title === "My song")).toMatchObject({
      artist: "Unknown artist",
      albumTitle: "Unknown album",
      durationSeconds: 4,
    });
    const blank = {
      ...metadata,
      title: " ",
      artist: " ",
      album: " ",
      duration: null,
      track: null,
      disc: null,
    };
    const untitled = await linkOwnedRecording(
      pod.fetch,
      root,
      `${base}files/untitled.wav`,
      blank,
      "",
    );
    expect((await loadLibrary(pod.fetch, root)).tracks.find((t) => t.id === untitled)?.title).toBe(
      "Untitled",
    );
  });
  it("validates upload formats, metadata and LRC before any write", async () => {
    const pod = createDemoPod({ root });
    expect(audioType("file", "audio/mpeg")).toBe("audio/mpeg");
    expect(audioType("FILE.M4A", "application/octet-stream")).toBe("audio/mp4");
    expect(audioType("", "")).toBeUndefined();
    await expect(
      uploadMusicFile(pod.fetch, root, { ...file(), name: "x.txt", type: "text/plain" }, owner),
    ).rejects.toThrow("Not a song");
    await expect(
      uploadMusicFile(pod.fetch, root, { ...file(), lyrics: "[99:99]bad" }, owner),
    ).rejects.toThrow();
    await expect(
      uploadMusicFile(pod.fetch, root, { ...file(), bytes: new ArrayBuffer(0) }, owner),
    ).rejects.toThrow();
    expect(pod.snapshot().resources).toHaveLength(0);
    await expect(
      linkOwnedRecording(pod.fetch, root, "https://evil.test/a.mp3", metadata, "x"),
    ).rejects.toThrow();
    expect(await extractAudioCover(join(id3(4), mpeg()).buffer)).toEqual({
      type: "image/png",
      bytes: png,
    });
    expect(
      await extractAudioCover(
        join(
          id3(4, 3, true, "No image", undefined, [
            { mime: "image/gif", data: new Uint8Array([71, 73, 70, 56, 57, 97]) },
          ]),
          mpeg(),
        ).buffer,
      ),
    ).toBeUndefined();
  });
  it("binary writes are create-only, reconcile byte-identical 412s and preserve conflicting bytes", async () => {
    const pod = createDemoPod({ root });
    const url = `${base}files/a.wav`;
    await createMusicBinary(pod.fetch, root, url, sampleWav(), "audio/wav");
    await createMusicBinary(pod.fetch, root, url, sampleWav(), "audio/wav");
    for (const bytes of [new Uint8Array([1]).buffer, new Uint8Array(sampleWav().byteLength).buffer])
      await expect(
        createMusicBinary(pod.fetch, root, url, bytes, "audio/wav"),
      ).rejects.toMatchObject({ status: 412 });
    await expect(
      createMusicBinary(
        failure(pod.fetch, (_url, init) => init?.method === "PUT"),
        root,
        url,
        sampleWav(),
        "audio/wav",
      ),
    ).rejects.toMatchObject({ status: 500 });
    await expect(
      createMusicBinary(
        failure(pod.fetch, (_url, init) => !init?.method),
        root,
        url,
        sampleWav(),
        "audio/wav",
      ),
    ).rejects.toMatchObject({ status: 412 });
  });
  it("reconciles library write races without overwriting other entities, and propagates exhausted conflicts and failures", async () => {
    const pod = createDemoPod({ root });
    await provision(pod.fetch, root, owner);
    let raced = false;
    const racing: typeof fetch = async (input, init) => {
      if (!raced && String(input).endsWith("owned.ttl") && init?.method === "PUT") {
        raced = true;
        const data = new Store();
        new Track(`${base}tracks/owned.ttl#other`, data).stampType().title = "Kept";
        await createDocument(pod.fetch, root, `${base}tracks/owned.ttl`, data);
      }
      return pod.fetch(input, init);
    };
    await linkOwnedRecording(racing, root, `${base}files/song.flac`, metadata, "x");
    expect((await loadLibrary(pod.fetch, root)).tracks).toHaveLength(2);
    const conflict = failure(
      pod.fetch,
      (url, init) => url.endsWith("owned.ttl") && init?.method === "PUT",
      412,
    );
    await expect(
      linkOwnedRecording(
        conflict,
        root,
        `${base}files/second.flac`,
        { ...metadata, title: "Second" },
        "x",
      ),
    ).rejects.toMatchObject({ status: 412 });
    await expect(
      linkOwnedRecording(
        failure(pod.fetch, (_url, init) => init?.method === "PUT"),
        root,
        `${base}files/third.flac`,
        { ...metadata, title: "Third" },
        "x",
      ),
    ).rejects.toMatchObject({ status: 500 });
    // A document read can fail after the listing succeeded.
    let reads = 0;
    const broken: typeof fetch = async (input, init) => {
      if (String(input).endsWith("owned.ttl") && !init?.method && ++reads === 2)
        return new Response(null, { status: 403 });
      return pod.fetch(input, init);
    };
    await expect(
      linkOwnedRecording(
        broken,
        root,
        `${base}files/fourth.flac`,
        { ...metadata, title: "Fourth" },
        "x",
      ),
    ).rejects.toMatchObject({ status: 403 });
  });
  it("fills missing imported artist/album metadata conservatively", async () => {
    const pod = createDemoPod({ root });
    const { track } = await imported(pod, { artist: false, album: false });
    const id = await linkOwnedRecording(
      pod.fetch,
      root,
      `${base}files/no-artist.wav`,
      { ...metadata, artist: null },
      "x",
      `${base}files/cover.png`,
    );
    expect(id).not.toBe(track.value);
    expect(
      (await loadLibrary(pod.fetch, root)).models.tracks.find((t) => t.value === track.value)
        ?.album,
    ).toBeUndefined();
  });
  it("accepts another writer's album artwork on 412 and reports an unresolved cover conflict", async () => {
    for (const status of [412, 500]) {
      const pod = createDemoPod({ root });
      const { album } = await imported(pod);
      const url = album.value.split("#")[0] as string;
      const broken = failure(
        pod.fetch,
        (target, init) => target === url && init?.method === "PUT",
        status,
      );
      await expect(
        linkOwnedRecording(
          broken,
          root,
          `${base}files/song.flac`,
          metadata,
          "x",
          `${base}files/cover.png`,
        ),
      ).rejects.toMatchObject({ status });
    }
    const pod = createDemoPod({ root });
    const { album } = await imported(pod);
    const racing: typeof fetch = async (input, init) => {
      if (String(input) === album.value.split("#")[0] && init?.method === "PUT") {
        const doc = await loadMusic(pod.fetch, String(input));
        new Album(album.value, doc.dataset).imageUrl = `${base}files/winner.png`;
        await pod.fetch(input, { ...init, body: await serializeMusic(doc.dataset) });
        return new Response(null, { status: 412 });
      }
      return pod.fetch(input, init);
    };
    await linkOwnedRecording(
      racing,
      root,
      `${base}files/song.flac`,
      metadata,
      "x",
      `${base}files/cover.png`,
    );
    expect((await loadLibrary(pod.fetch, root)).models.albums[0]?.imageUrl).toContain("winner.png");
  });
});

describe("Drive audio", () => {
  it("lists nested audio only, picks by URL without copying or writing to Drive", async () => {
    const pod = createDemoPod({ root });
    expect(await listDriveAudio(pod.fetch, root)).toEqual([]);
    await pod.fetch(`${root}drive/folder/chime.wav`, {
      method: "PUT",
      headers: { "Content-Type": "audio/wav" },
      body: sampleWav(),
    });
    await pod.fetch(`${root}drive/notes.txt`, { method: "PUT", body: "text" });
    expect(await listDriveAudio(pod.fetch, root)).toEqual([
      { url: `${root}drive/folder/chime.wav`, name: "chime.wav", type: "audio/wav" },
    ]);
    const before = await (await pod.fetch(`${root}drive/folder/chime.wav`)).arrayBuffer();
    const id = await addDriveAudio(pod.fetch, root, `${root}drive/folder/chime.wav`, owner);
    expect(
      (await loadLibrary(pod.fetch, root)).tracks.find((track) => track.id === id)?.contentUrl,
    ).toBe(`${root}drive/folder/chime.wav`);
    expect(await (await pod.fetch(`${root}drive/folder/chime.wav`)).arrayBuffer()).toEqual(before);
    expect(
      pod
        .snapshot()
        .resources.some(([url]) => url.startsWith(`${base}files/`) && !url.endsWith("/")),
    ).toBe(false);
    await expect(
      addDriveAudio(pod.fetch, root, `${root}drive/missing.mp3`, owner),
    ).rejects.toMatchObject({
      status: 404,
    });
    await expect(addDriveAudio(pod.fetch, root, `${root}drive/notes.txt`, owner)).rejects.toThrow(
      "audio file",
    );
    await expect(addDriveAudio(pod.fetch, root, `${root}elsewhere.wav`, owner)).rejects.toThrow();
    await expect(
      listDriveAudio(
        failure(pod.fetch, () => true, 403),
        root,
      ),
    ).rejects.toMatchObject({ status: 403 });
  });
});

describe("Owned listening history", () => {
  it("uses 30 s or half the known duration, and rejects nonfinite listening time", () => {
    for (const [listened, duration, result] of [
      [29, 200, false],
      [30, 200, true],
      [4, 10, false],
      [5, 10, true],
      [30, undefined, true],
      [29, undefined, false],
      [30, 0, true],
      [30, NaN, true],
      [30, Infinity, true],
      [-1, 10, false],
      [NaN, 10, false],
      [Infinity, 10, false],
    ] as const)
      expect(shouldRecordPlay(listened, duration)).toBe(result);
  });
  it("writes the normal event shape/source, accepts an already completed 412 and retries a changed shard", async () => {
    const pod = createDemoPod({ root });
    const startTime = new Date("2026-11-11T12:00:00Z");
    const url = historyShard(base, startTime);
    const play = { iri: `${url}#play`, trackIri: `${base}tracks/song.ttl#it`, startTime };
    await recordOwnedPlay(pod.fetch, root, play);
    expect(readHistory((await loadMusic(pod.fetch, url)).dataset)[0]).toMatchObject({
      ...play,
      agent: SOLID_SUITE_AGENT,
    });
    await recordOwnedPlay(
      failure(pod.fetch, (_url, init) => init?.method === "PUT", 412),
      root,
      play,
    );
    let failed = false;
    const race: typeof fetch = async (input, init) => {
      if (!failed && init?.method === "PUT") {
        failed = true;
        return new Response(null, { status: 412 });
      }
      return pod.fetch(input, init);
    };
    await recordOwnedPlay(race, root, { ...play, iri: `${url}#second` });
    const always = failure(pod.fetch, (_url, init) => init?.method === "PUT", 412);
    await expect(
      recordOwnedPlay(always, root, { ...play, iri: `${url}#third` }),
    ).rejects.toMatchObject({ status: 412 });
    await expect(
      recordOwnedPlay(
        failure(pod.fetch, () => true),
        root,
        play,
      ),
    ).rejects.toThrow();
  });
});

it("validates and clears playable model accessors and reads literal content URLs", () => {
  const dataset = new Store();
  const track = new Track(`${base}tracks/t.ttl#it`, dataset);
  expect(track.contentUrl).toBeUndefined();
  expect(track.lyricsUrl).toBeUndefined();
  track.contentUrl = `${base}files/t.wav`;
  track.lyricsUrl = `${base}files/t.lrc`;
  expect(track.contentUrl).toContain("t.wav");
  expect(track.lyricsUrl).toContain("t.lrc");
  expect(() => {
    track.contentUrl = "javascript:alert(1)";
  }).toThrow();
  expect(() => {
    track.lyricsUrl = "file:///tmp/lyrics";
  }).toThrow();
  track.contentUrl = undefined;
  track.lyricsUrl = undefined;
  track.writeString("https://schema.org/contentUrl", `${base}files/literal.wav`);
  expect(track.contentUrl).toContain("literal.wav");
});
it("handles untrusted Drive members, cycles, absent MIME and sorting without following external links", async () => {
  const pod = createDemoPod({ root });
  for (const name of ["z.wav", "a.wav"])
    await pod.fetch(`${root}drive/${name}`, {
      method: "PUT",
      headers: { "Content-Type": "audio/wav" },
      body: sampleWav(),
    });
  await pod.fetch(`${root}drive/folder/`, {
    method: "PUT",
    headers: {
      "Content-Type": "text/turtle",
      Link: '<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"',
    },
    body: "",
  });
  const mutate: typeof fetch = async (input, init) => {
    const response = await pod.fetch(input, init);
    if (!init?.method && String(input).endsWith("/")) {
      const doc = await loadMusic(async () => response, String(input));
      const listing = new MusicNode(String(input), doc.dataset);
      const predicate = "http://www.w3.org/ns/ldp#contains";
      SetFrom.subjectPredicate(listing, predicate, TermAs.is, TermFrom.instance).add(
        new MusicNode(`${root}drive/folder/`, doc.dataset),
      );
      SetFrom.subjectPredicate(listing, predicate, TermAs.is, TermFrom.instance).add(
        new MusicNode("https://evil.test/audio.wav", doc.dataset),
      );
      // Strip listing MIME so the suffix fallback is exercised.
      for (const subject of doc.dataset.getSubjects(null, null, null))
        new MusicNode(subject, doc.dataset).clear("http://purl.org/dc/terms/format");
      return new Response(await serializeMusic(doc.dataset), {
        headers: { "Content-Type": "text/turtle" },
      });
    }
    return response;
  };
  expect((await listDriveAudio(mutate, root)).map((file) => file.name)).toEqual(["a.wav", "z.wav"]);
});
it("uses Unknown artist when matching artist-less albums and tracks", async () => {
  const pod = createDemoPod({ root });
  await provision(pod.fetch, root, owner);
  const data = new Store();
  new Album(`${base}albums/missing.ttl#it`, data).stampType().title = "Unknown album";
  await createDocument(pod.fetch, root, `${base}albums/missing.ttl`, data);
  await linkOwnedRecording(
    pod.fetch,
    root,
    `${base}files/empty.wav`,
    {
      ...metadata,
      title: null,
      artist: null,
      album: null,
      duration: null,
      track: null,
      disc: null,
    },
    "empty.wav",
  );
  expect((await loadLibrary(pod.fetch, root)).tracks[0]?.albumId).toBe(
    `${base}albums/missing.ttl#it`,
  );
});
it("retries an existing Drive link without MIME and can add lyrics to an already linked track", async () => {
  const pod = createDemoPod({ root });
  const url = `${root}drive/chime.wav`;
  await pod.fetch(url, {
    method: "PUT",
    headers: { "Content-Type": "audio/wav" },
    body: sampleWav(),
  });
  const id = await addDriveAudio(pod.fetch, root, url, owner);
  const noMime: typeof fetch = async (input, init) => {
    const response = await pod.fetch(input, init);
    if (String(input) === url) response.headers.delete("Content-Type");
    return response;
  };
  expect(await addDriveAudio(noMime, root, url, owner)).toBe(id);
  const empty = { ...metadata, title: "chime", artist: null, album: null };
  expect(
    await linkOwnedRecording(pod.fetch, root, url, empty, "x", undefined, `${base}files/chime.lrc`),
  ).toBe(id);
});
it("keeps audio linked between the library read and the fresh document read", async () => {
  const pod = createDemoPod({ root });
  const { track } = await imported(pod);
  const target = track.value.split("#")[0] as string;
  let reads = 0;
  const racing: typeof fetch = async (input, init) => {
    if (String(input) === target && !init?.method && ++reads === 2) {
      const doc = await loadMusic(pod.fetch, target);
      new Track(track.value, doc.dataset).contentUrl = `${base}files/winner.wav`;
      await pod.fetch(target, {
        method: "PUT",
        headers: { "Content-Type": "text/turtle", "If-Match": doc.etag as string },
        body: await serializeMusic(doc.dataset),
      });
    }
    return pod.fetch(input, init);
  };
  await expect(
    linkOwnedRecording(racing, root, `${base}files/ours.wav`, metadata, "x"),
  ).rejects.toMatchObject({ status: 412 });
  expect((await loadLibrary(pod.fetch, root)).tracks[0]?.contentUrl).toBe(
    `${base}files/winner.wav`,
  );
});

// AUTHORED-BY Codex GPT-6
it("skips an already-owned match before writing binaries", async () => {
  const pod = createDemoPod({ root });
  const { track } = await imported(pod);
  const doc = await loadMusic(pod.fetch, track.value.split("#")[0] as string);
  new Track(track.value, doc.dataset).contentUrl = `${base}files/existing.flac`;
  await saveMusic(pod.fetch, root, doc.url, doc.dataset, { ifMatch: doc.etag as string });
  const before = pod.snapshot().resources;
  await expect(uploadMusicFile(pod.fetch, root, file(), owner)).resolves.toEqual({
    id: track.value,
    status: "already-owned",
  });
  expect(pod.snapshot().resources).toEqual(before);
});
it.each([
  "cover",
  "lyrics",
  "metadata",
])("cleans up attempt binaries when %s fails", async (stage) => {
  const pod = createDemoPod({ root });
  const broken = failure(
    pod.fetch,
    (url, init) =>
      init?.method === "PUT" &&
      (stage === "cover"
        ? url.endsWith("-cover.png")
        : stage === "lyrics"
          ? url.endsWith(".lrc")
          : url.endsWith("owned.ttl")),
  );
  await expect(uploadMusicFile(broken, root, file(), owner)).rejects.toMatchObject({ status: 500 });
  expect(
    pod
      .snapshot()
      .resources.filter(([url]) => url.startsWith(`${base}files/`) && !url.endsWith("/")),
  ).toEqual([]);
});
it("distinguishes albums, durations and untagged files and leaves imported fields intact", async () => {
  for (const change of [
    { album: "Another album" },
    { duration: 8 },
    { title: null },
    { artist: null },
  ]) {
    const pod = createDemoPod({ root });
    const { track } = await imported(pod);
    const doc = await loadMusic(pod.fetch, track.value.split("#")[0] as string);
    new Track(track.value, doc.dataset).durationSeconds = 2;
    await saveMusic(pod.fetch, root, doc.url, doc.dataset, { ifMatch: doc.etag as string });
    expect(
      await linkOwnedRecording(
        pod.fetch,
        root,
        `${base}files/other.wav`,
        { ...metadata, ...change },
        "Paper Moon.wav",
      ),
    ).not.toBe(track.value);
  }
  const pod = createDemoPod({ root });
  const { track } = await imported(pod);
  const doc = await loadMusic(pod.fetch, track.value.split("#")[0] as string);
  const existing = new Track(track.value, doc.dataset);
  existing.durationSeconds = 3;
  existing.writeString("https://schema.org/trackNumber", "1");
  existing.writeString("https://schema.org/discNumber", "1");
  await saveMusic(pod.fetch, root, doc.url, doc.dataset, { ifMatch: doc.etag as string });
  const unplaced = { ...metadata, track: null, disc: null };
  await linkOwnedRecording(pod.fetch, root, `${base}files/song.wav`, unplaced, "x");
  expect((await loadLibrary(pod.fetch, root)).tracks[0]).toMatchObject({
    durationSeconds: 3,
    trackNumber: 1,
    discNumber: 1,
  });
});
it("never renames an existing owned artist when another song has differently cased tags", async () => {
  const pod = createDemoPod({ root });
  await provision(pod.fetch, root, owner);
  await linkOwnedRecording(pod.fetch, root, `${base}files/first.wav`, metadata, "x");
  await linkOwnedRecording(
    pod.fetch,
    root,
    `${base}files/second.wav`,
    { ...metadata, title: "Second", artist: "mira example" },
    "x",
  );
  expect((await loadLibrary(pod.fetch, root)).models.artists[0]?.title).toBe("Mira Example");
});

it("uses album plus track number to resolve candidates and creates a recording for ambiguous versions", async () => {
  for (const mode of ["exact", "ambiguous", "no-album", "no-number"]) {
    const pod = createDemoPod({ root });
    const { track, artist, album } = await imported(pod);
    const doc = await loadMusic(pod.fetch, track.value.split("#")[0] as string);
    new Track(track.value, doc.dataset).writeString("https://schema.org/trackNumber", "1");
    const second = new Track(`${doc.url}#second`, doc.dataset).stampType();
    second.title = metadata.title as string;
    second.setArtist(artist.value);
    second.setAlbum(album.value);
    second.writeString("https://schema.org/trackNumber", mode === "ambiguous" ? "1" : "7");
    await saveMusic(pod.fetch, root, doc.url, doc.dataset, { ifMatch: doc.etag as string });
    const id = await linkOwnedRecording(
      pod.fetch,
      root,
      `${base}files/version.wav`,
      {
        ...metadata,
        ...(mode === "no-album" ? { album: null } : {}),
        ...(mode === "no-number" ? { track: null } : {}),
      },
      "x",
    );
    if (mode === "exact") expect(id).toBe(second.value);
    else expect([track.value, second.value]).not.toContain(id);
  }
});
it("retains pre-existing identical binaries on failed retries and reuses the content hash paths", async () => {
  const pod = createDemoPod({ root });
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", file().bytes));
  const hash = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 32);
  const url = `${base}files/${hash}.flac`;
  await createMusicBinary(pod.fetch, root, url, file().bytes, "audio/flac");
  const broken = failure(
    pod.fetch,
    (url, init) => init?.method === "PUT" && url.endsWith("owned.ttl"),
  );
  await expect(uploadMusicFile(broken, root, file(), owner)).rejects.toMatchObject({ status: 500 });
  expect((await pod.fetch(url)).ok).toBe(true);
  const result = await uploadMusicFile(pod.fetch, root, { ...file(), name: "Renamed.flac" }, owner);
  expect(result.status).toBe("added");
  expect((await loadLibrary(pod.fetch, root)).tracks[0]?.contentUrl).toBe(url);
});
it.each([
  "strong",
  "weak",
  "absent",
])("never removes a replacement audio file during failed import cleanup with a %s PUT version", async (version) => {
  const pod = createDemoPod({ root });
  let audio = "";
  const send: typeof fetch = async (input, init) => {
    const url = String(input);
    if (init?.method === "PUT" && url.endsWith("owned.ttl")) {
      await pod.fetch(audio, {
        method: "PUT",
        body: "someone else's work",
        headers: { "Content-Type": "audio/flac" },
      });
      return new Response(null, { status: 500 });
    }
    const reply = await pod.fetch(input, init);
    if (init?.method === "PUT" && url.endsWith(".flac")) {
      audio = url;
      if (version === "weak") reply.headers.set("etag", 'W/"weak"');
      else if (version === "absent") reply.headers.delete("etag");
    }
    return reply;
  };
  await expect(uploadMusicFile(send, root, file(), owner)).rejects.toMatchObject({ status: 500 });
  expect(await (await pod.fetch(audio)).text()).toBe("someone else's work");
});

it("still reports the original write failure if binary cleanup fails", async () => {
  const pod = createDemoPod({ root });
  const broken: typeof fetch = async (input, init) => {
    if (init?.method === "DELETE") throw new Error("Offline during cleanup");
    if (init?.method === "PUT" && String(input).endsWith("owned.ttl"))
      return new Response(null, { status: 500 });
    return pod.fetch(input, init);
  };
  await expect(uploadMusicFile(broken, root, file(), owner)).rejects.toMatchObject({ status: 500 });
});

it("does not publish an audio link when writing imported album artwork fails, so a retry can succeed", async () => {
  const pod = createDemoPod({ root });
  const { track, album } = await imported(pod);
  const broken = failure(
    pod.fetch,
    (url, init) => init?.method === "PUT" && url === album.value.split("#")[0],
  );
  await expect(uploadMusicFile(broken, root, file(), owner)).rejects.toMatchObject({ status: 500 });
  expect((await loadLibrary(pod.fetch, root)).tracks[0]?.contentUrl).toBeUndefined();
  expect((await uploadMusicFile(pod.fetch, root, file(), owner)).id).toBe(track.value);
});

it("accepts missing album/duration and the 3-second boundary without replacing imported values", async () => {
  for (const change of [{ album: null }, { duration: null }, { duration: 5 }]) {
    const pod = createDemoPod({ root });
    const { track } = await imported(pod);
    const doc = await loadMusic(pod.fetch, track.value.split("#")[0] as string);
    new Track(track.value, doc.dataset).durationSeconds = 2;
    await saveMusic(pod.fetch, root, doc.url, doc.dataset, { ifMatch: doc.etag as string });
    expect(
      await linkOwnedRecording(
        pod.fetch,
        root,
        `${base}files/boundary.wav`,
        { ...metadata, ...change },
        "x",
      ),
    ).toBe(track.value);
    expect((await loadLibrary(pod.fetch, root)).tracks[0]?.durationSeconds).toBe(2);
  }
});
it("keeps separate untagged recordings even with the same filename and preserves retries", async () => {
  const pod = createDemoPod({ root });
  const first = sampleWav();
  const second = first.slice(0);
  const changed = new Uint8Array(second);
  changed[100] = (changed[100] as number) ^ 1;
  const a = await uploadMusicFile(
    pod.fetch,
    root,
    {
      name: "01.wav",
      type: "audio/wav",
      bytes: first,
    },
    owner,
  );
  const b = await uploadMusicFile(
    pod.fetch,
    root,
    {
      name: "01.wav",
      type: "audio/wav",
      bytes: second,
    },
    owner,
  );
  expect(a.id).not.toBe(b.id);
  expect((await loadLibrary(pod.fetch, root)).tracks).toHaveLength(2);
  expect(
    await uploadMusicFile(
      pod.fetch,
      root,
      {
        name: "Renamed.wav",
        type: "audio/wav",
        bytes: first,
      },
      owner,
    ),
  ).toEqual({ id: a.id, status: "already-owned" });
});

it("keeps the existing audio and reports a specific conflict when directly linking another resource", async () => {
  const pod = createDemoPod({ root });
  await provision(pod.fetch, root, owner);
  const id = await linkOwnedRecording(pod.fetch, root, `${base}files/first.flac`, metadata, "x");
  await expect(
    linkOwnedRecording(pod.fetch, root, `${base}files/second.flac`, metadata, "x"),
  ).rejects.toThrow("This song already has an audio file. Its existing file was kept.");
  expect((await loadLibrary(pod.fetch, root)).tracks.find((t) => t.id === id)?.contentUrl).toBe(
    `${base}files/first.flac`,
  );
});

it("fills lyrics only when the recording has none", async () => {
  const pod = createDemoPod({ root });
  await provision(pod.fetch, root, owner);
  const url = `${base}files/song.flac`;
  await linkOwnedRecording(
    pod.fetch,
    root,
    url,
    metadata,
    "x",
    undefined,
    `${base}files/first.lrc`,
  );
  await linkOwnedRecording(
    pod.fetch,
    root,
    url,
    metadata,
    "x",
    undefined,
    `${base}files/other.lrc`,
  );
  expect((await loadLibrary(pod.fetch, root)).tracks[0]?.lyricsUrl).toBe(`${base}files/first.lrc`);
});

// AUTHORED-BY Codex GPT-6
it("keeps an imported album's referenced cover when the later track save fails", async () => {
  const pod = createDemoPod({ root });
  const { track } = await imported(pod);
  const broken = failure(
    pod.fetch,
    (url, init) => init?.method === "PUT" && url === track.value.split("#")[0],
  );
  await expect(uploadMusicFile(broken, root, file(), owner)).rejects.toMatchObject({ status: 500 });
  const library = await loadLibrary(pod.fetch, root);
  expect(library.tracks[0]?.contentUrl).toBeUndefined();
  const cover = library.models.albums[0]?.imageUrl;
  expect(cover).toBeDefined();
  expect((await pod.fetch(cover as string)).ok).toBe(true);
  expect(
    pod
      .snapshot()
      .resources.filter(([url]) => url.startsWith(`${base}files/`) && !url.endsWith("/")),
  ).toHaveLength(1);
});

it.each([
  "matched",
  "no-album",
  "new",
])("does not upload artwork or lyrics that the %s recording will not use", async (mode) => {
  const pod = createDemoPod({ root });
  const { track, album } = await imported(pod, { album: mode !== "no-album" });
  const albumDoc = await loadMusic(pod.fetch, album.value.split("#")[0] as string);
  new Album(album.value, albumDoc.dataset).imageUrl = `${base}files/existing.png`;
  await saveMusic(pod.fetch, root, albumDoc.url, albumDoc.dataset, {
    ifMatch: albumDoc.etag as string,
  });
  const trackDoc = await loadMusic(pod.fetch, track.value.split("#")[0] as string);
  const existing = new Track(track.value, trackDoc.dataset);
  existing.lyricsUrl = `${base}files/existing.lrc`;
  if (mode === "new") existing.title = "Another song";
  await saveMusic(pod.fetch, root, trackDoc.url, trackDoc.dataset, {
    ifMatch: trackDoc.etag as string,
  });
  const writes: string[] = [];
  const recording: typeof fetch = async (input, init) => {
    if (init?.method === "PUT" && String(input).startsWith(`${base}files/`))
      writes.push(String(input));
    return pod.fetch(input, init);
  };
  const result = await uploadMusicFile(recording, root, file(), owner);
  expect(writes.filter((url) => url.includes("-cover."))).toEqual([]);
  expect(writes.filter((url) => url.endsWith(".lrc"))).toHaveLength(mode === "new" ? 1 : 0);
  const library = await loadLibrary(pod.fetch, root);
  expect(library.models.albums[0]?.imageUrl).toBe(`${base}files/existing.png`);
  if (mode !== "new") {
    expect(result.id).toBe(track.value);
    expect(library.tracks.find((t) => t.id === result.id)?.lyricsUrl).toBe(
      `${base}files/existing.lrc`,
    );
  }
});

it("keeps binaries another tab linked after a 412-identical upload when our link fails", async () => {
  const pod = createDemoPod({ root });
  let winner: Awaited<ReturnType<typeof uploadMusicFile>> | undefined;
  const losing: typeof fetch = async (input, init) => {
    if (init?.method === "PUT" && String(input).endsWith("owned.ttl")) {
      winner = await uploadMusicFile(pod.fetch, root, file(), owner);
      return new Response(null, { status: 500 });
    }
    return pod.fetch(input, init);
  };
  await expect(uploadMusicFile(losing, root, file(), owner)).rejects.toMatchObject({ status: 500 });
  expect(winner?.status).toBe("added");
  const track = (await loadLibrary(pod.fetch, root)).tracks.find((t) => t.id === winner?.id);
  for (const url of [track?.contentUrl, track?.lyricsUrl, track?.imageUrl]) {
    expect(url).toBeDefined();
    expect((await pod.fetch(url as string)).ok).toBe(true);
  }
});

it("doesn't take back audio a second import has already matched but not yet linked", async () => {
  const pod = createDemoPod({ root });
  const handoff = Promise.withResolvers<void>();
  const saving = Promise.withResolvers<void>();
  const stop = new AbortController();
  const bytes = sampleWav();
  const selected = { path: "In use.wav", type: "audio/wav", read: async () => bytes };
  let other!: ReturnType<typeof importMusic>;
  let audio = "";
  let reads = 0;
  const send: typeof fetch = async (input, init) => {
    const response = await pod.fetch(input, init);
    if (init?.method === "PUT" && String(input).endsWith(".wav")) {
      audio = String(input);
      other = importMusic(
        [
          {
            ...selected,
            read: async () => {
              if (++reads > 2) throw new Error("Local file closed");
              return bytes;
            },
          },
        ],
        {
          storage: root,
          owner,
          fetch: pod.fetch,
          commit: async (save) => {
            handoff.resolve();
            await saving.promise;
            await save();
          },
        },
      );
      await handoff.promise;
      stop.abort();
    }
    return response;
  };
  const first = await importMusic([selected], {
    storage: root,
    owner,
    fetch: send,
    signal: stop.signal,
  });
  const held = pod.has(audio);
  saving.resolve();
  const second = await other;
  expect(held).toBe(true);
  expect(first.left).toEqual([selected]);
  expect(first.retained).toEqual([audio]);
  expect(second.added).toHaveLength(1);
  expect((await loadLibrary(pod.fetch, root)).tracks[0]?.contentUrl).toBe(audio);
  expect(pod.has(audio)).toBe(true);
});

it.each([
  "wrong bytes",
  "not stored",
  "partial",
  "read refused",
  "offline",
  "interrupted",
])("does not publish a song after an unversioned audio PUT cannot be verified (%s)", async (reason) => {
  const pod = createDemoPod({ root });
  const bytes = sampleWav();
  let audio = "";
  const send: typeof fetch = async (input, init) => {
    const url = String(input);
    if (!url.endsWith(".wav")) return pod.fetch(input, init);
    if (init?.method === "PUT") {
      audio = url;
      if (reason !== "not stored")
        await pod.fetch(url, { ...init, body: reason === "wrong bytes" ? "replacement" : bytes });
      return new Response(null, { status: 201 });
    }
    if (reason === "offline") throw new TypeError("No reply");
    if (reason === "interrupted")
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.error(new Error("Lost connection"));
          },
        }),
      );
    if (reason === "read refused") return new Response(null, { status: 403 });
    if (reason === "partial")
      return new Response(bytes, { headers: { "content-range": "bytes 0-1/3", etag: '"other"' } });
    return pod.fetch(input, init);
  };
  const selected = { path: "Unknown.wav", type: "audio/wav", read: async () => bytes };
  const result = await importMusic([selected], { fetch: send, storage: root, owner });
  expect(result.added).toEqual([]);
  expect(result.failed).toHaveLength(1);
  if (reason === "offline") expect(result.failed[0]?.problem).toBe("offline");
  expect((await loadLibrary(pod.fetch, root)).tracks).toEqual([]);
  expect(pod.has(audio)).toBe(reason !== "not stored");
  if (reason !== "not stored") expect(result.retained).toEqual([audio]);
});

it.each([
  "unavailable",
  "denied",
])("accounts for a stopped upload with Web Locks %s", async (mode) => {
  const pod = createDemoPod({ root });
  const stop = new AbortController();
  const locks = navigator.locks;
  let audio = "";
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const response = await pod.fetch(input, init);
    if (String(input).endsWith(".wav") && init?.method === "PUT") {
      audio = String(input);
      stop.abort();
      if (mode === "denied")
        vi.spyOn(locks, "request").mockRejectedValueOnce(new DOMException("Access denied"));
    }
    return response;
  };
  const selected = { path: "Song.wav", type: "audio/wav", read: async () => sampleWav() };
  if (mode === "unavailable")
    Object.defineProperty(navigator, "locks", { configurable: true, value: undefined });
  try {
    const result = await importMusic([selected], {
      fetch,
      owner,
      storage: root,
      signal: stop.signal,
    });
    expect(result.left).toEqual([selected]);
    expect(pod.has(audio)).toBe(mode === "denied");
    expect(result.retained).toEqual(mode === "denied" ? [audio] : undefined);
  } finally {
    vi.restoreAllMocks();
    Object.defineProperty(navigator, "locks", { configurable: true, value: locks });
  }
});

it.each([
  "lost reply",
  "server error",
  "accepted",
])("accounts for an audio PUT that may have succeeded without confirming creation (%s)", async (condition) => {
  const pod = createDemoPod({ root });
  let audio = "";
  const removed: string[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    if (init?.method === "DELETE") removed.push(String(input));
    const response = await pod.fetch(input, init);
    if (String(input).endsWith(".wav") && init?.method === "PUT") {
      audio = String(input);
      if (condition === "lost reply") throw new TypeError("Connection lost");
      return new Response(null, { status: condition === "accepted" ? 202 : 503 });
    }
    return response;
  };
  const selected = { path: "Song.wav", type: "audio/wav", read: async () => sampleWav() };
  const result = await importMusic([selected], { fetch, owner, storage: root });
  expect(result.failed).toMatchObject([
    { problem: condition === "lost reply" ? "offline" : "failed" },
  ]);
  expect(result.added).toEqual([]);
  expect(removed).toEqual([]);
  expect(pod.has(audio)).toBe(true);
  expect(result.retained).toEqual([audio]);
});

it("does not reuse a cached collision reply when comparing an existing file", async () => {
  const pod = createDemoPod({ root });
  const url = `${base}files/old.wav`;
  await pod.fetch(url, { method: "PUT", body: "replacement" });
  const stale: typeof fetch = async (input, init) =>
    (init?.method ?? "GET") === "GET" && init?.cache !== "no-store"
      ? new Response("mine")
      : pod.fetch(input, init);
  await expect(
    createMusicBinary(stale, root, url, new Blob(["mine"]), "audio/wav"),
  ).rejects.toMatchObject({ status: 412 });
});

it("checks binary sizes before comparing SHA-256 digests on a 412", async () => {
  const pod = createDemoPod({ root });
  const url = `${base}files/digest.wav`;
  const bytes = sampleWav();
  await createMusicBinary(pod.fetch, root, url, bytes, "audio/wav");
  const digest = vi.spyOn(crypto.subtle, "digest");
  try {
    await expect(
      createMusicBinary(pod.fetch, root, url, new ArrayBuffer(1), "audio/wav"),
    ).rejects.toMatchObject({ status: 412 });
    expect(digest).not.toHaveBeenCalled();
    await expect(createMusicBinary(pod.fetch, root, url, bytes, "audio/wav")).resolves.toBe(false);
    expect(digest).toHaveBeenCalledTimes(2);
    expect(digest.mock.calls.map(([algorithm]) => algorithm)).toEqual(["SHA-256", "SHA-256"]);
  } finally {
    digest.mockRestore();
  }
});

it("retains binaries if cleanup cannot re-read references and preserves the original save error", async () => {
  const pod = createDemoPod({ root });
  let failed = false;
  const deleted: string[] = [];
  const broken: typeof fetch = async (input, init) => {
    if (init?.method === "PUT" && String(input).endsWith("owned.ttl")) {
      failed = true;
      return new Response(null, { status: 500 });
    }
    if (failed && !init?.method) throw new Error("Offline during reference check");
    if (init?.method === "DELETE") deleted.push(String(input));
    return pod.fetch(input, init);
  };
  await expect(uploadMusicFile(broken, root, file(), owner)).rejects.toMatchObject({ status: 500 });
  expect(deleted).toEqual([]);
  expect(
    pod
      .snapshot()
      .resources.filter(([url]) => url.startsWith(`${base}files/`) && !url.endsWith("/")),
  ).toHaveLength(3);
});

it("saves the file's genre, but keeps the one an imported song already has", async () => {
  const link = async (existing?: string) => {
    const pod = createDemoPod({ root });
    const { track } = await imported(pod);
    if (existing) {
      const doc = await loadMusic(pod.fetch, track.value.split("#")[0] as string);
      new Track(track.value, doc.dataset).genre = existing;
      await saveMusic(pod.fetch, root, doc.url, doc.dataset, { ifMatch: doc.etag as string });
    }
    const tagged = { ...metadata, genre: "Jazz" };
    await linkOwnedRecording(pod.fetch, root, `${base}files/song.flac`, tagged, "song.flac");
    const library = await loadLibrary(pod.fetch, root);
    return library.tracks.find(({ id }) => id === track.value)?.genre;
  };
  expect(await link()).toBe("Jazz");
  expect(await link("Folk")).toBe("Folk");
});

it("tells songs of one name on one album apart by their number, and leaves a tie alone", async () => {
  const pod = createDemoPod({ root });
  const tags = { ...metadata, title: "Interlude", duration: 60 };
  const link = (name: string, more: Partial<AudioMetadata>) =>
    linkOwnedRecording(pod.fetch, root, `${base}files/${name}`, { ...tags, ...more }, name);
  const first = await link("1.flac", { track: 1 });
  const second = await link("2.flac", { track: 5 });
  expect(second).not.toBe(first);
  // Without a number it could be either, so it is a song of its own.
  const third = await link("3.flac", { track: null });
  expect([first, second]).not.toContain(third);
  expect((await loadLibrary(pod.fetch, root)).tracks).toHaveLength(3);
  // The number also finds the right one of them when a second copy comes along.
  await expect(link("copy.flac", { track: 1 })).rejects.toBeInstanceOf(OwnedRecordingConflictError);
  // One without an album is not a double of the others on theirs.
  await link("4.flac", { track: null, album: null });
  await link("5.flac", { artist: "Rowan Fiction", albumArtist: "The Mixers", album: "Mix" });
  const { albums } = await loadLibrary(pod.fetch, root);
  expect(albums.find(({ title }) => title === "Mix")?.artist).toBe("The Mixers");
});

it("does not replace a song's file with another copy opened from Drive", async () => {
  const pod = createDemoPod({ root });
  const put = (url: string) =>
    pod.fetch(url, {
      method: "PUT",
      headers: { "Content-Type": "audio/flac" },
      body: flac().buffer as ArrayBuffer,
    });
  await put(`${root}drive/one.flac`);
  await put(`${root}drive/copy.flac`);
  await addDriveAudio(pod.fetch, root, `${root}drive/one.flac`, owner);
  await expect(
    addDriveAudio(pod.fetch, root, `${root}drive/copy.flac`, owner),
  ).rejects.toBeInstanceOf(OwnedRecordingConflictError);
  const { tracks } = await loadLibrary(pod.fetch, root);
  expect(tracks.map(({ contentUrl }) => contentUrl)).toEqual([`${root}drive/one.flac`]);
});

it("adds two copies of one song in a folder once, and says why Drive refused a third", async () => {
  const pod = createDemoPod({ root });
  const bytes = flac().buffer as ArrayBuffer;
  const type = "audio/flac";
  const refused = {
    path: "Drive.flac",
    type,
    url: `${root}drive/Drive.flac`,
    read: () => Promise.reject(new TypeError("Failed to fetch")),
  };
  const outcome = await importMusic(
    [
      { path: "One.flac", type, read: async () => bytes },
      { path: "One copy.flac", type, read: async () => join(flac(), new Uint8Array(1)).buffer },
    ],
    { fetch: pod.fetch, storage: root, owner },
  );
  expect(importProblem(new Error("Anything else"))).toBe("failed");
  expect(outcome).toMatchObject({ added: { length: 1 }, existing: { length: 1 }, failed: [] });
  const third = await importMusic([refused], { fetch: pod.fetch, storage: root, owner });
  expect(third.failed).toMatchObject([{ problem: "offline" }]);
});

it("knows a song in the same folder again when neither file says how long it is", async () => {
  const index = new SongIndex(await loadLibrary(createDemoPod({ root }).fetch, root));
  const [details] = songDetails([
    { path: "a.webm", metadata: { ...metadata, duration: null } },
  ]) as [SongDetails];
  index.claim(`${base}one`, { contentUrl: `${base}files/a.webm`, details });
  expect(index.song(`${base}files/b.webm`, details)?.id).toBe(`${base}one`);
});

it("keeps the first of two albums or artists of one name, and tries a cover again with the next song", async () => {
  const pod = createDemoPod({ root });
  await provision(pod.fetch, root, owner);
  const dataset = new Store();
  for (const name of ["a", "b"]) {
    const artist = new Artist(`${base}artists/all.ttl#${name}`, dataset).stampType();
    artist.title = "Mira Example";
    const album = new Album(`${base}artists/all.ttl#album-${name}`, dataset).stampType();
    album.title = "Fictional Skies";
    album.setArtist(artist.value);
  }
  await saveMusic(pod.fetch, root, `${base}artists/all.ttl`, dataset, { ifNoneMatch: "*" });
  const index = new SongIndex(await loadLibrary(pod.fetch, root));
  expect(index.artist("mira example")).toBe(`${base}artists/all.ttl#a`);
  let refuse = true;
  const once: typeof fetch = async (input, init) => {
    if (refuse && init?.method === "PUT" && String(input).includes("-cover.")) {
      refuse = false;
      return new Response(null, { status: 500 });
    }
    return pod.fetch(input, init);
  };
  const type = "audio/mpeg";
  const song = (title: string, track: string) => ({
    path: `${title}.mp3`,
    type,
    read: async () => join(id3(4, 3, true, title, { track }), mpeg()).buffer,
  });
  const options = { fetch: once, storage: root, owner };
  const outcome = await importMusic([song("One", "1")], options);
  expect(outcome.failed).toMatchObject([{ problem: "failed" }]);
  await importMusic([song("One", "1"), song("Two", "2")], options);
  const library = await loadLibrary(pod.fetch, root);
  expect(library.albums.find(({ tracks }) => tracks.length)?.imageUrl).toContain("-cover.png");
  // A song that fails on an album with a cover leaves that cover alone.
  const full: typeof fetch = async (input, init) =>
    init?.method === "PUT" && String(input).endsWith(".mp3")
      ? new Response(null, { status: 507 })
      : pod.fetch(input, init);
  const third = await importMusic([song("Three", "3")], { ...options, fetch: full });
  expect(third.failed).toMatchObject([{ problem: "full" }]);
  const { albums } = await loadLibrary(pod.fetch, root);
  expect(albums.find(({ tracks }) => tracks.length)?.imageUrl).toContain("-cover.png");
});

// AUTHORED-BY Claude Opus 5.6
describe("songs that can't be added", () => {
  const song = (n: number, read?: () => Promise<ArrayBuffer>) => ({
    path: `${n}/Song ${n}.mp3`,
    type: "audio/mpeg",
    release: vi.fn(),
    read: read ?? (async () => join(id3(4, 3, true, `Song ${n}`, { track: "1" }), mpeg()).buffer),
  });
  const refusing =
    (pod: ReturnType<typeof createDemoPod>, refuses: () => boolean): typeof fetch =>
    async (input, init) =>
      init?.method === "PUT" && String(input).endsWith(".mp3") && refuses()
        ? new Response(null, { status: 413 })
        : pod.fetch(input, init);
  it("goes on after one file that is too large, and stops at the second in a row", async () => {
    const pod = createDemoPod({ root });
    let refused = 0;
    const once = refusing(pod, () => refused++ === 0);
    const files = [1, 2, 3, 4, 5, 6].map((n) => song(n));
    const outcome = await importMusic(files, { fetch: once, storage: root, owner });
    expect(outcome).toMatchObject({ added: { length: 5 }, failed: [{ problem: "full" }] });
    const full = refusing(pod, () => true);
    const others = Array.from({ length: 12 }, (_, n) => song(n + 10));
    const stopped = await importMusic(others, { fetch: full, storage: root, owner });
    expect(stopped.failed).toHaveLength(12);
    expect(stopped.failed.every(({ problem }) => problem === "full")).toBe(true);
    for (const { release } of others) expect(release).toHaveBeenCalled();
  });
  it("stops when somebody else's songs are not shared any more", async () => {
    const pod = createDemoPod({ root });
    const read = vi.fn(async () => {
      throw new NoLongerSharedError();
    });
    const files = Array.from({ length: 12 }, (_, n) => ({ ...song(n, read), remote: true }));
    const { failed } = await importMusic(files, { fetch: pod.fetch, storage: root, owner });
    expect(failed.map(({ problem }) => problem)).toEqual(files.map(() => "unshared"));
    expect(read.mock.calls.length).toBeLessThan(files.length);
  });
});

// AUTHORED-BY Claude Opus 5.6
describe("two copies of a song in one folder", () => {
  const copies = () =>
    ["One.flac", "Two.flac"].map((name) => ({
      path: `Mix/${name}`,
      type: "audio/flac",
      read: async () => file().bytes.slice(0),
    }));
  const add = async (
    fetch: typeof globalThis.fetch,
    pod: ReturnType<typeof createDemoPod>,
  ): Promise<[number, number, number, number]> => {
    const { added, existing, failed } = await importMusic(copies(), {
      fetch,
      storage: root,
      owner,
    });
    const { tracks } = await loadLibrary(pod.fetch, root);
    return [added.length, existing.length, failed.length, tracks.length];
  };

  it("adds one, and says that the other is there already", async () => {
    const pod = createDemoPod({ root });
    expect(await add(pod.fetch, pod)).toEqual([1, 1, 0, 1]);
    expect(await add(pod.fetch, pod)).toEqual([0, 2, 0, 1]);
  });

  // The second used to count as being in the library when the first had never got there.
  it.each([
    ["the upload", (url: string) => url.endsWith(".flac")],
    ["the library", (url: string) => url.endsWith("owned.ttl")],
  ])("says that neither was added when %s fails", async (_what, failing) => {
    const pod = createDemoPod({ root });
    const broken = failure(pod.fetch, (url, init) => init?.method === "PUT" && failing(url));
    expect(await add(broken, pod)).toEqual([0, 0, 2, 0]);
  });

  it("leaves both out when the song got another file from elsewhere meanwhile", async () => {
    const pod = createDemoPod({ root });
    const { track } = await imported(pod);
    const { added, existing, failed } = await importMusic(copies(), {
      fetch: pod.fetch,
      storage: root,
      owner,
      async commit(save) {
        const doc = await loadMusic(pod.fetch, track.value.split("#")[0] as string);
        new Track(track.value, doc.dataset).contentUrl = `${base}files/other.flac`;
        await saveMusic(pod.fetch, root, doc.url, doc.dataset, { ifMatch: doc.etag as string });
        await save();
      },
    });
    expect([added, existing]).toEqual([[], []]);
    expect(failed.map(({ file, problem }) => [file.path, problem])).toEqual([
      ["Mix/One.flac", "conflict"],
      ["Mix/Two.flac", "conflict"],
    ]);
    // The files that were sent for it are taken back.
    expect(await (await pod.fetch(`${base}files/`)).text()).not.toContain(".flac");
  });
});

it("keeps the words in the song's own tags, and adds the song without them when they are far too long", async () => {
  const add = async (words: string) => {
    const pod = createDemoPod({ root });
    const frame = join(new Uint8Array([3]), text("eng"), new Uint8Array([0]), text(words));
    const bytes = join(id3(4, 3, false, "Sung", {}, [], [["USLT", frame]]), mpeg());
    await uploadMusicFile(
      pod.fetch,
      root,
      { name: "Sung.mp3", type: "audio/mpeg", bytes: bytes.buffer as ArrayBuffer },
      owner,
    );
    const [track] = (await loadLibrary(pod.fetch, root)).tracks;
    return track?.lyricsUrl && (await pod.fetch(track.lyricsUrl)).text();
  };
  expect(await add("[00:01.00]La la")).toBe("[00:01.00]La la");
  expect(await add("La ".repeat(LYRICS_LIMITS.maxCodeUnits))).toBeUndefined();
});

it.each([
  "answered",
  "lost",
])("cancels a stalled verification even if all the expected bytes arrived (cancel reply %s)", async (reply) => {
  vi.useFakeTimers();
  const cancel = vi.fn();
  if (reply === "lost") cancel.mockRejectedValueOnce(new Error("Connection already closed"));
  let source!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      source = controller;
    },
    cancel,
  });
  try {
    const result = matchesMusicBinary(stream, new ArrayBuffer(0)).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(30_001);
    expect(cancel).toHaveBeenCalledOnce();
    expect(await result).toBeInstanceOf(TypeError);
    expect(stream.locked).toBe(false);
  } finally {
    if (!cancel.mock.calls.length) source.close();
    vi.useRealTimers();
  }
});

it("allows empty chunks without confusing them with the end of the stream", async () => {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array());
      controller.enqueue(new Uint8Array([1]));
      controller.close();
    },
  });
  expect(await matchesMusicBinary(body, new Uint8Array([1]).buffer)).toBe(true);
  expect(body.locked).toBe(false);
});

it("keeps comparisons bounded when a response arrives as one large chunk", async () => {
  const bytes = new Uint8Array(3 * 1024 * 1024 + 1);
  const digest = vi.spyOn(crypto.subtle, "digest");
  try {
    expect(await matchesMusicBinary(new Response(bytes).body, new Blob([bytes]))).toBe(true);
    for (const [, chunk] of digest.mock.calls)
      expect(chunk.byteLength).toBeLessThanOrEqual(1024 * 1024);
    bytes[bytes.length - 1] = 1;
    expect(await matchesMusicBinary(new Response(bytes).body, new ArrayBuffer(bytes.length))).toBe(
      false,
    );
  } finally {
    digest.mockRestore();
  }
});

it("stops reading a conflicting binary as soon as it exceeds the upload size", async () => {
  const cancel = vi.fn(async () => {
    throw new Error("connection closed");
  });
  let pulls = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (++pulls > 5) controller.close();
      else controller.enqueue(new Uint8Array(10));
    },
    cancel,
  });
  const conflict: typeof fetch = async (_input, init) =>
    init?.method === "PUT" ? new Response(null, { status: 412 }) : new Response(stream);
  await expect(
    createMusicBinary(conflict, root, `${base}files/large.mp3`, new Blob(["a"]), "audio/mpeg"),
  ).rejects.toMatchObject({ status: 412 });
  expect(cancel).toHaveBeenCalledOnce();
  expect(pulls).toBeLessThan(5);
});

it("confirms a complete retry across chunk boundaries and rejects short or missing bodies", async () => {
  for (const contents of [null, ["ab"], ["ab", "cd"], ["ab", "ef"]]) {
    const stream =
      contents &&
      new ReadableStream<Uint8Array>({
        start(controller) {
          for (const text of contents) controller.enqueue(new TextEncoder().encode(text));
          controller.close();
        },
      });
    const conflict: typeof fetch = async (_input, init) =>
      init?.method === "PUT" ? new Response(null, { status: 412 }) : new Response(stream);
    const attempt = createMusicBinary(
      conflict,
      root,
      `${base}files/part.mp3`,
      new Blob(["abcd"]),
      "audio/mpeg",
    );
    if (contents?.join("") === "abcd") await expect(attempt).resolves.toBe(false);
    else await expect(attempt).rejects.toMatchObject({ status: 412 });
  }
});

it.each([
  "clean",
  "existing",
  "changed",
  "weak",
  "partial",
  "offline",
  "missing",
  "delete",
  "unapplied",
  "verify",
  "race",
  "linked",
])("stops during an unversioned upload and accounts for its files (%s)", async (condition) => {
  const pod = createDemoPod({ root });
  const stop = new AbortController();
  const bytes = sampleWav();
  let audio = "";
  let version: string | null = null;
  const deleted: string[] = [];
  const send: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith(".wav")) {
      if (init?.method === "PUT") {
        audio = url;
        if (condition === "existing") await pod.fetch(url, init);
        const response = await pod.fetch(url, init);
        response.headers.delete("etag");
        stop.abort();
        if (condition === "changed")
          await pod.fetch(url, {
            method: "PUT",
            body: "new",
            headers: { "Content-Type": "audio/wav" },
          });
        if (condition === "linked") {
          const data = new Store();
          const track = new Track(`${base}tracks/other.ttl#it`, data).stampType();
          track.title = "Other";
          track.contentUrl = url;
          await createDocument(pod.fetch, root, `${base}tracks/other.ttl`, data);
        }
        return response;
      }
      if (init?.method === "DELETE") {
        deleted.push(url);
        expect(new Headers(init.headers).get("if-match")).toBe(version);
        if (condition === "delete") return new Response(null, { status: 503 });
        if (condition === "unapplied") return new Response(null, { status: 204 });
        if (condition === "race") await pod.fetch(url, { method: "PUT", body: "replacement" });
      } else {
        if (condition === "verify" && init?.method === "HEAD") throw new TypeError("No reply");
        if (condition === "offline") throw new TypeError("offline");
        if (condition === "missing") return new Response(null, { status: 404 });
        if (condition === "partial")
          return new Response(bytes, { status: 206, headers: { etag: '"other"' } });
        const response = await pod.fetch(input, init);
        if (condition === "weak") response.headers.set("etag", 'W/"weak"');
        version = response.headers.get("etag");
        return response;
      }
    }
    return pod.fetch(input, init);
  };
  const chosen = { path: "Stopped.wav", type: "audio/wav", read: async () => bytes };
  const result = await importMusic([chosen], {
    fetch: send,
    storage: root,
    owner,
    signal: stop.signal,
  });
  expect(audio).toBeTruthy();
  expect(result.left).toEqual([chosen]);
  expect(result.added).toEqual([]);
  expect(result.failed).toEqual([]);
  expect(pod.has(audio)).toBe(!["clean", "verify"].includes(condition));
  expect(deleted).toEqual(
    ["clean", "delete", "unapplied", "verify", "race"].includes(condition) ? [audio] : [],
  );
  expect(result.retained).toEqual(["clean", "existing"].includes(condition) ? undefined : [audio]);
});

it("ignores repeated folders and out-of-scope entries returned by a Drive adapter", async () => {
  const drive = await import("../src/apps/drive/lib/model/drive");
  const list = vi.spyOn(drive, "listContainer").mockResolvedValue({
    container: {
      entries: [{ url: `${root}drive/again/` }, { url: "https://elsewhere.test/a.mp3" }],
    },
  } as unknown as Awaited<ReturnType<typeof drive.listContainer>>);
  try {
    expect(await listDriveAudio(vi.fn(), root)).toEqual([]);
    expect(list).toHaveBeenCalledTimes(2);
  } finally {
    list.mockRestore();
  }
});
