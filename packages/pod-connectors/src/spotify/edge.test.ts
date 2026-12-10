// AUTHORED-BY Claude Fable 5.2
/** Spotify edges: malformed history rows, plays without an artist, duplicate archive entries
 * and sparse live items. Synthetic plays only. */
import { strToU8, zipSync } from "fflate";
import { DataFactory } from "n3";
import { describe, expect, it } from "vitest";
import { type ImportFile, runFileImport } from "../core/file-import.js";
import { createFetchPodWriter } from "../core/pod-writer.js";
import {
  createMemoryPod,
  fileImport,
  memoryFile,
  ownerOnlyFixtureChecks,
  sparseImport,
  TEST_POD_ROOT,
  TEST_PROFILE_DOC,
  TEST_WEBID,
} from "../core/testing.js";
import { MusicRecording } from "../core/vocab.js";
import { spotifyAdapter } from "./adapter.js";
import { spotifyFileAdapter } from "./file-adapter.js";
import { SPOTIFY_FIXTURES } from "./fixtures.js";
import { MEDIA } from "./vocab.js";

const ROOT = `${TEST_POD_ROOT}integrations/spotify/`;
const DOC = `${ROOT}music/history/2026-10.ttl`;
const RDF_TYPE = DataFactory.namedNode("http://www.w3.org/1999/02/22-rdf-syntax-ns#type");
const json = (rows: unknown) => memoryFile("StreamingHistory_music_0.json", JSON.stringify(rows));
const plays = (pod: ReturnType<typeof createMemoryPod>) =>
  pod
    .dataset(DOC)
    .getSubjects(RDF_TYPE, DataFactory.namedNode(`${MEDIA}PlaybackEvent`), null)
    .map((subject) => subject.value);
function blobFile(bytes: Uint8Array): ImportFile {
  const blob = new Blob([bytes as Uint8Array<ArrayBuffer>]);
  return {
    name: "spotify.zip",
    size: bytes.length,
    type: "application/zip",
    text: async () => {
      throw new Error("whole archive text forbidden");
    },
    stream: () => blob.stream(),
    slice: (start, end) => blob.slice(start, end),
  };
}
const basic = (extra: Record<string, unknown> = {}) => ({
  endTime: "2026-10-02 12:00",
  trackName: "Synthetic Song",
  msPlayed: 45_000,
  ...extra,
});

describe("Spotify history rows", () => {
  it("skips timestamps in any other spelling", async () => {
    const { pod, report } = await fileImport(
      spotifyFileAdapter,
      json([
        basic({ endTime: "2026/10/02 12:00" }),
        basic({ endTime: "02-10-2026 12:00" }),
        { ts: "2026-10-02 12:00:00", ms_played: 1, master_metadata_track_name: "Synthetic Song" },
        { ts: "2026-10-02T12:00:00+01:00", ms_played: 1, master_metadata_track_name: "Synthetic" },
        basic({ artistName: "Fixture Artist" }),
      ]),
    );
    expect(report.skipped).toBe(4);
    expect(plays(pod)).toHaveLength(1);
  });
  it("identifies a play without an artist by its title, the same as a blank artist", async () => {
    const { pod, report } = await fileImport(spotifyFileAdapter, json([basic()]));
    expect(report.skipped ?? 0).toBe(0);
    const [first] = plays(pod);
    expect(plays(pod)).toHaveLength(1);
    expect(pod.get(DOC)).toContain("Synthetic Song");
    // The same play exported with a blank artist is the same play, not a second one.
    await fileImport(spotifyFileAdapter, json([basic({ artistName: "  " })]), { pod });
    expect(plays(pod)).toEqual([first]);
  });
});

describe("Spotify history archives", () => {
  const history = JSON.stringify([basic({ artistName: "Fixture Artist" })]);
  it("imports an archive through ranged reads under a live cancellation signal", async () => {
    const pod = createMemoryPod();
    const report = await runFileImport({
      adapter: spotifyFileAdapter,
      file: blobFile(zipSync({ "StreamingHistory0.json": strToU8(history) })),
      signal: new AbortController().signal,
      podWriter: createFetchPodWriter({
        adapterId: "spotify",
        webId: TEST_WEBID,
        profileDocumentUrl: TEST_PROFILE_DOC,
        podRoot: TEST_POD_ROOT,
        fetch: pod.fetch,
        ...ownerOnlyFixtureChecks,
      }),
    });
    expect(report.skipped ?? 0).toBe(0);
    expect(plays(pod)).toHaveLength(1);
  });
  it("refuses an archive that names the same history file twice, before any write", async () => {
    const bytes = zipSync({
      "StreamingHistory0.json": strToU8(history),
      "StreamingHistory1.json": strToU8(history.replace("12:00", "13:00")),
    });
    // Rename the second entry to the first's name in its local header and the directory.
    const needle = strToU8("StreamingHistory1.json");
    let renamed = 0;
    for (let i = 0; i <= bytes.length - needle.length; i++)
      if (needle.every((byte, offset) => bytes[i + offset] === byte)) {
        bytes[i + 16] = "0".charCodeAt(0);
        renamed++;
      }
    expect(renamed).toBe(2);
    const pod = createMemoryPod();
    await expect(fileImport(spotifyFileAdapter, blobFile(bytes), { pod })).rejects.toThrow(
      "Invalid or oversized Spotify history ZIP entry.",
    );
    expect(pod.get(DOC)).toBeUndefined();
  });
});

describe("Spotify live items", () => {
  it("writes hour-long and sub-minute track lengths as ISO durations", async () => {
    const Tracks = "https://api.spotify.com/v1/me/top/tracks";
    const track = (id: string, durationMs: number) => ({
      id,
      name: `Track ${id}`,
      duration_ms: durationMs,
      artists: [{ name: "Fixture Artist" }],
    });
    const { pod } = await sparseImport(spotifyAdapter, [
      ...SPOTIFY_FIXTURES.filter((route) => route.url !== Tracks),
      {
        url: Tracks,
        json: {
          items: [track("long", 3_723_000), track("short", 42_400), track("hour", 3_600_000)],
        },
      },
    ]);
    const doc = `${ROOT}music/top-tracks.ttl`;
    const duration = (id: string) =>
      new MusicRecording(`${doc}#track-${id}`, pod.dataset(doc), DataFactory).duration;
    expect(duration("long")).toBe("PT1H2M3S");
    expect(duration("short")).toBe("PT42S");
    expect(duration("hour")).toBe("PT1H0S");
  });

  it("names a play by the same normalised id as its track", async () => {
    const Recent = "https://api.spotify.com/v1/me/player/recently-played";
    const playedAt = "2026-10-25T12:00:00Z";
    const at = Date.parse(playedAt);
    const item = (id: string, type?: string) => ({
      track: { id, name: `Item ${id.trim()}`, ...(type ? { type } : {}) },
      played_at: playedAt,
    });
    const { pod } = await sparseImport(spotifyAdapter, [
      ...SPOTIFY_FIXTURES.filter((route) => route.url !== Recent),
      {
        url: Recent,
        json: { items: [item("plain"), item(" padded\t"), item("\nep 1 ", "episode")] },
      },
    ]);
    const doc = `${ROOT}music/recently-played.ttl`;
    const dataset = pod.dataset(doc);
    const term = DataFactory.namedNode;
    const one = (subject: string, predicate: string) =>
      dataset.getObjects(term(subject), term(predicate), null).map((object) => object.value);
    const events = dataset
      .getSubjects(RDF_TYPE, term(`${MEDIA}PlaybackEvent`), null)
      .map((subject) => subject.value)
      .sort();
    // An id without surrounding white space gives the IRI it always gave.
    expect(events).toEqual([
      `${doc}#play-ep%201-${at}`,
      `${doc}#play-padded-${at}`,
      `${doc}#play-plain-${at}`,
    ]);
    const facts = (play: string) => {
      const event = new MusicRecording(`${doc}#play-${play}-${at}`, dataset, DataFactory);
      return [
        one(`${doc}#play-${play}-${at}`, `${MEDIA}playedWork`),
        [event.identifier],
        [event.sourceUrl],
      ];
    };
    expect(facts("plain")).toEqual([
      [`${doc}#track-plain`],
      [`plain-${at}`],
      ["https://open.spotify.com/track/plain"],
    ]);
    // A padded id names the play as it names the track: no `%20` or `%09` around it.
    expect(facts("padded")).toEqual([
      [`${doc}#track-padded`],
      [`padded-${at}`],
      ["https://open.spotify.com/track/padded"],
    ]);
    expect(facts("ep%201")).toEqual([
      [`${doc}#episode-ep%201`],
      [`ep%201-${at}`],
      ["https://open.spotify.com/episode/ep%201"],
    ]);
  });
});
