// AUTHORED-BY Codex GPT-6.1-Sol
import { NS } from "@jeswr/suite-vocab";
import { strToU8, zipSync } from "fflate";
import { DataFactory } from "n3";
import { describe, expect, it, vi } from "vitest";
import { type FileImportAdapter, type ImportFile, runFileImport } from "../core/file-import.js";
import { createFetchPodWriter } from "../core/pod-writer.js";
import {
  createMemoryPod,
  fileImport,
  memoryFile,
  ownerOnlyFixtureChecks,
  TEST_POD_ROOT,
  TEST_PROFILE_DOC,
  TEST_WEBID,
} from "../core/testing.js";
import { fileAdapterById } from "../file-adapters.js";
import { SPOTIFY_FILE_LIMITS, spotifyFileAdapter, spotifyHistorySlug } from "./file-adapter.js";
import { BASIC_HISTORY, EXTENDED_HISTORY } from "./file-fixtures.js";
import { CORE, MEDIA, TIME } from "./vocab.js";

const PROV = "http://www.w3.org/ns/prov#";

const ROOT = `${TEST_POD_ROOT}integrations/spotify/`;
const DOC = `${ROOT}music/history/2026-10.ttl`;
const json = (rows: unknown) => memoryFile("StreamingHistory_music_0.json", JSON.stringify(rows));
function archive(entries: Record<string, string>, level: 0 | 6 = 6): ImportFile {
  const bytes = zipSync(
    Object.fromEntries(Object.entries(entries).map(([name, text]) => [name, strToU8(text)])),
    { level },
  );
  return blobFile(bytes);
}
function blobFile(bytes: Uint8Array): ImportFile {
  const blob = new Blob([bytes as Uint8Array<ArrayBuffer>]);
  return {
    name: "spotify.zip",
    size: bytes.length,
    type: "application/zip",
    text: vi.fn(async () => {
      throw new Error("whole archive text forbidden");
    }),
    stream: () => blob.stream(),
    slice: (start, end) => blob.slice(start, end),
  };
}
function writer(pod = createMemoryPod()) {
  return createFetchPodWriter({
    adapterId: "spotify",
    webId: TEST_WEBID,
    profileDocumentUrl: TEST_PROFILE_DOC,
    podRoot: TEST_POD_ROOT,
    fetch: pod.fetch,
    ...ownerOnlyFixtureChecks,
  });
}
const plays = (pod: ReturnType<typeof createMemoryPod>, url = DOC) =>
  pod
    .dataset(url)
    .getSubjects(
      DataFactory.namedNode(`${NS.RDF}type`),
      DataFactory.namedNode(`${MEDIA}PlaybackEvent`),
      null,
    );

/** `count` extended rows in October 2026, ten minutes apart, over `songs` recordings. */
function extendedRows(count: number, songs = count, from = 0) {
  return Array.from({ length: count }, (_, n) => {
    const i = n + from;
    return {
      ts: new Date(Date.UTC(2026, 9, 1) + i * 600_000).toISOString().replace(".000Z", "Z"),
      ms_played: 180_000,
      master_metadata_track_name: `Synthetic Song ${i % songs}`,
      master_metadata_album_artist_name: "Fixture Artist",
      master_metadata_album_album_name: "Fixture Album",
      spotify_track_uri: `spotify:track:${String(i % songs).padStart(22, "0")}`,
    };
  });
}
const partUrl = (part: number) => `${ROOT}${spotifyHistorySlug("2026-10", part)}`;
async function withLimits<T>(
  limits: Partial<Record<keyof typeof SPOTIFY_FILE_LIMITS, number>>,
  run: () => Promise<T>,
) {
  const previous = { ...SPOTIFY_FILE_LIMITS };
  Object.assign(SPOTIFY_FILE_LIMITS, limits);
  try {
    return await run();
  } finally {
    Object.assign(SPOTIFY_FILE_LIMITS, previous);
  }
}

describe("Spotify history export", () => {
  it("registers the hybrid under the existing Spotify id", () => {
    expect(fileAdapterById("spotify")).toBe(spotifyFileAdapter);
  });
  it("maps extended audio and episode/video plays into monthly scrobble graphs and drops PII", async () => {
    const { pod, report } = await fileImport(spotifyFileAdapter, json(EXTENDED_HISTORY));
    expect(report.written.map((entry) => entry.url)).toEqual([
      DOC,
      `${ROOT}music/history/2026-11.ttl`,
    ]);
    expect(plays(pod)).toHaveLength(1);
    const dataset = pod.dataset(DOC);
    const subject = plays(pod)[0];
    if (!subject) throw new Error("Missing playback");
    // solid-listening's scrobble shape, stored under the canonical suite namespaces.
    const one = (s: string, p: string) => {
      const objects = dataset.getObjects(DataFactory.namedNode(s), DataFactory.namedNode(p), null);
      expect(objects).toHaveLength(1);
      return objects[0]?.value;
    };
    const root = subject.value;
    expect(root).toMatch(new RegExp(`^${DOC}#scrobble-[0-9a-f]{64}$`));
    const track = one(root, `${MEDIA}playedWork`) as string;
    expect(track).toMatch(new RegExp(`^${DOC}#track-[0-9a-f]{32}$`));
    expect(one(root, `${CORE}atTime`)).toBe(`${root}-instant`);
    expect(one(root, `${MEDIA}msPlayed`)).toBe("120000");
    expect(one(track, `${NS.RDF}type`)).toBe(`${MEDIA}Track`);
    expect(one(track, `${NS.DCT}title`)).toBe("Synthetic Song");
    const artist = one(track, `${MEDIA}performedByArtist`) as string;
    const album = one(track, `${MEDIA}inAlbum`) as string;
    expect(one(artist, `${NS.FOAF}name`)).toBe("Fixture Artist");
    expect(one(album, `${NS.DCT}title`)).toBe("Fixture Album");
    expect(one(`${root}-instant`, `${NS.RDF}type`)).toBe(`${TIME}Instant`);
    expect(pod.get(DOC)).not.toContain("w3id.org");
    expect(pod.get(DOC)).toContain("Synthetic Song");
    expect(pod.get(DOC)).toContain("Fixture Artist");
    expect(pod.get(DOC)).toContain("Fixture Album");
    expect(
      dataset.getObjects(null, DataFactory.namedNode(`${TIME}inXSDDateTime`), null)[0]?.value,
    ).toBe("2026-10-01T12:00:00.000Z");
    expect(pod.get(report.indexUrl)).toContain(`${MEDIA}PlaybackEvent`);
    for (const url of pod.urls())
      for (const privateValue of [
        "ip_addr",
        "conn_country",
        "platform",
        "192.0.2.42",
        "SYNTHETIC-DEVICE-PRIVATE",
        '"ZZ"',
      ])
        expect(pod.get(url)).not.toContain(privateValue);
    expect(pod.get(`${ROOT}music/history/2026-11.ttl`)).toContain("Fixture Episode");
    expect(pod.get(`${ROOT}music/history/2026-11.ttl`)).toContain("Fixture Show");
  });
  it("accepts basic history, interprets endTime as UTC and keeps plays below 30 seconds", async () => {
    const { pod, report } = await fileImport(spotifyFileAdapter, json(BASIC_HISTORY));
    expect(plays(pod)).toHaveLength(1);
    expect(report.skipped).toBeUndefined();
    expect(pod.get(DOC)).toContain("2026-10-02T12:00:00.000Z");
    expect(pod.get(DOC)).toContain("500");
  });

  it.each([
    0, 1, 29_999, 30_000,
  ])("keeps a %i ms play regardless of source skip flags", async (ms) => {
    const { pod, report } = await fileImport(
      spotifyFileAdapter,
      json([{ ...EXTENDED_HISTORY[0], ms_played: ms, skipped: true }]),
    );
    expect(plays(pod)).toHaveLength(1);
    expect(report.skipped).toBeUndefined();
  });

  it("drops hostile URI values: the stored graph is exactly that of a row without a URI", async () => {
    const { spotify_track_uri: _uri, ...noUri } = EXTENDED_HISTORY[0] as Record<string, unknown>;
    // The play graph (event, instant, recording), without the run's provenance.
    const graph = async (row: unknown) => {
      const { pod } = await fileImport(spotifyFileAdapter, json([row]));
      return {
        text: pod.get(DOC) ?? "",
        quads: [...pod.dataset(DOC)]
          .filter((q) => q.subject.value.includes("#") && !q.predicate.value.startsWith(PROV))
          .map((q) => `${q.subject.value} ${q.predicate.value} ${q.object.value}`)
          .sort(),
      };
    };
    const hostile = await graph({
      ...noUri,
      spotify_track_uri: "https://private.example/DO-NOT-STORE",
    });
    const without = await graph(noUri);
    const valid = await graph(EXTENDED_HISTORY[0]);
    expect(hostile.text).not.toContain("private.example");
    expect(hostile.quads.length).toBeGreaterThan(0);
    expect(hostile.quads).toEqual(without.quads);
    // A valid URI changes only the play id, and is never stored itself.
    expect(valid.quads).not.toEqual(without.quads);
    expect(valid.text).not.toContain("0123456789ABCDEFGHIJKL");
    const ids = (quads: string[]) =>
      quads.map((q) => q.replace(/#scrobble-[0-9a-f]{64}/g, "#scrobble"));
    expect(ids(valid.quads)).toEqual(ids(without.quads));
  });
  it.each([
    0, 6,
  ] as const)("imports a synthetic ZIP (compression %i), merging overlapping files idempotently", async (level) => {
    const file = archive(
      {
        "Spotify Extended Streaming History/Streaming_History_Audio_2026_0.json": JSON.stringify([
          EXTENDED_HISTORY[0],
        ]),
        "Spotify Extended Streaming History/Streaming_History_Video_2026_0.json": JSON.stringify([
          EXTENDED_HISTORY[1],
        ]),
        "StreamingHistory_music_0.json": JSON.stringify(BASIC_HISTORY),
        "unrelated.json": JSON.stringify([{ ip_addr: "DO-NOT-IMPORT" }]),
      },
      level,
    );
    const { pod } = await fileImport(spotifyFileAdapter, file);
    const before = plays(pod)
      .map((term) => term.value)
      .sort();
    await fileImport(spotifyFileAdapter, file, { pod });
    expect(
      plays(pod)
        .map((term) => term.value)
        .sort(),
    ).toEqual(before);
    expect(plays(pod)).toHaveLength(2);
    expect(file.text).not.toHaveBeenCalled();
    // Smaller subsequent exports must never remove existing history.
    await fileImport(spotifyFileAdapter, json(BASIC_HISTORY), { pod });
    expect(plays(pod)).toHaveLength(2);
  });
  it("ids depend only on timestamp and URI or names, ignoring playback flags and file order", async () => {
    const { pod } = await fileImport(spotifyFileAdapter, json(EXTENDED_HISTORY));
    await fileImport(
      spotifyFileAdapter,
      json([
        { ...EXTENDED_HISTORY[0], reason_end: "changed", platform: "different", ms_played: 42 },
      ]),
      { pod },
    );
    expect(plays(pod)).toHaveLength(1);
    expect(
      pod
        .dataset(DOC)
        .getObjects(null, DataFactory.namedNode(`${MEDIA}msPlayed`), null)
        .map((n) => n.value),
    ).toEqual(["42"]);
    // Basic repeats are numbered per file, so the same file twice adds nothing.
    const basic = json([...BASIC_HISTORY, ...BASIC_HISTORY]);
    const { pod: names } = await fileImport(spotifyFileAdapter, basic);
    expect(plays(names)).toHaveLength(2);
    await fileImport(spotifyFileAdapter, basic, { pod: names });
    expect(plays(names)).toHaveLength(2);
  });
  it("keeps repeats of one recording in the same Basic minute, idempotently across files", async () => {
    const repeat = [BASIC_HISTORY[0], { ...BASIC_HISTORY[0], msPlayed: 9 }];
    const { pod } = await fileImport(spotifyFileAdapter, json(repeat));
    expect(plays(pod)).toHaveLength(2);
    // An overlapping file numbers its own repeats from zero: one copy adds nothing.
    await fileImport(spotifyFileAdapter, json([BASIC_HISTORY[0]]), { pod });
    await fileImport(spotifyFileAdapter, json(repeat), { pod });
    expect(plays(pod)).toHaveLength(2);
    expect(
      pod
        .dataset(DOC)
        .getObjects(null, DataFactory.namedNode(`${MEDIA}msPlayed`), null)
        .map((n) => n.value)
        .sort(),
    ).toEqual(["500", "9"]);
  });
  it("writes one play for Extended rows sharing an id within an import, keeping the last row", async () => {
    const { pod } = await fileImport(
      spotifyFileAdapter,
      json([EXTENDED_HISTORY[0], { ...EXTENDED_HISTORY[0], ms_played: 7 }]),
    );
    expect(plays(pod)).toHaveLength(1);
    expect(
      pod
        .dataset(DOC)
        .getObjects(null, DataFactory.namedNode(`${MEDIA}msPlayed`), null)
        .map((n) => n.value),
    ).toEqual(["7"]);
  });
  it("skips malformed dates, names and durations, retaining valid rows", async () => {
    const good = BASIC_HISTORY[0];
    const bad = [
      null,
      [],
      {},
      { ...good, msPlayed: -1 },
      { ...good, msPlayed: 1.1 },
      { ...good, msPlayed: "100" },
      { ...good, trackName: "" },
      { ...good, trackName: "x".repeat(4097) },
      { ...good, endTime: "2026-02-30 12:00" },
      { ...good, endTime: "2026-10-01T25:00:00Z" },
    ];
    const { pod, report } = await fileImport(spotifyFileAdapter, json([...bad, good]));
    expect(report.skipped).toBe(bad.length);
    expect(plays(pod)).toHaveLength(1);
  });
  it.each([
    "[",
    "{}",
    "[] trailing",
    '[{"ts":',
  ])("rejects invalid or empty exports %s", async (text) => {
    await expect(
      fileImport(spotifyFileAdapter, memoryFile("history.json", text)),
    ).rejects.toThrow();
  });
  it("bounds rows across archive entries, counting invalid records, before any history writes", async () => {
    const limited: FileImportAdapter = {
      ...spotifyFileAdapter,
      importFile: (file, ctx) => spotifyFileAdapter.importFile(file, { ...ctx, maxRows: 2 }),
    };
    const pod = createMemoryPod();
    await expect(
      fileImport(
        limited,
        archive({
          "StreamingHistory_music_0.json": JSON.stringify([BASIC_HISTORY[0], null]),
          "StreamingHistory_music_1.json": JSON.stringify(BASIC_HISTORY),
        }),
        { pod },
      ),
    ).rejects.toThrow("record limit");
    expect(pod.get(DOC)).toBeUndefined();
  });
  it("refuses archive size lies, excessive entries, deep JSON, traversal and missing range ports", async () => {
    await expect(
      fileImport(spotifyFileAdapter, { ...json([]), size: SPOTIFY_FILE_LIMITS.archiveBytes + 1 }),
    ).rejects.toThrow("512 MiB");
    await expect(
      fileImport(
        spotifyFileAdapter,
        memoryFile("history.json", `${"[".repeat(66)}0${"]".repeat(66)}`),
      ),
    ).rejects.toThrow("deeply");
    await expect(
      fileImport(
        spotifyFileAdapter,
        archive({ "../StreamingHistory_music_0.json": JSON.stringify(BASIC_HISTORY) }),
      ),
    ).rejects.toThrow("No Spotify streaming history found in this archive.");
    const excessive = Object.fromEntries(
      Array.from({ length: 1001 }, (_, i) => [`unused${i}`, ""]),
    );
    await expect(fileImport(spotifyFileAdapter, archive(excessive))).rejects.toThrow();
    const { slice: _slice, ...noRange } = archive({ "StreamingHistory_music_0.json": "[]" });
    await expect(fileImport(spotifyFileAdapter, noRange)).rejects.toThrow("slice");
  });
  it("fails closed on a corrupt entry after a valid entry, before writing either month", async () => {
    const bytes = zipSync(
      {
        "StreamingHistory_music_0.json": strToU8(JSON.stringify(BASIC_HISTORY)),
        "StreamingHistory_music_1.json": strToU8(JSON.stringify(EXTENDED_HISTORY)),
      },
      { level: 0 },
    );
    const at = new TextDecoder().decode(bytes).indexOf("Synthetic Song");
    bytes[at] = 88;
    const pod = createMemoryPod();
    await expect(fileImport(spotifyFileAdapter, blobFile(bytes), { pod })).rejects.toThrow("crc");
    expect(pod.get(DOC)).toBeUndefined();
  });
  it("honours cancellation while parsing, before writing and between months", async () => {
    const controller = new AbortController();
    const podWriter = writer();
    const write = vi.spyOn(podWriter, "write");
    await expect(
      runFileImport({
        adapter: spotifyFileAdapter,
        file: json(EXTENDED_HISTORY),
        podWriter,
        signal: controller.signal,
        onProgress: (value) => {
          if (value.label.startsWith("Saving")) controller.abort(new Error("stop"));
        },
      }),
    ).rejects.toThrow("stop");
    expect(write).not.toHaveBeenCalled();
  });

  it.each([
    ["textBytes", "metadata limit"],
    ["months", "month limit"],
    ["inflatedBytes", "total-inflated-cap"],
  ] as const)("enforces the shared %s budget before history writes", async (key, message) => {
    const previous = SPOTIFY_FILE_LIMITS[key];
    const pod = createMemoryPod();
    // Lower the production ceiling so the boundary can be tested without giant fixtures.
    Object.assign(SPOTIFY_FILE_LIMITS, { [key]: 1 });
    try {
      await expect(
        fileImport(
          spotifyFileAdapter,
          archive({
            "StreamingHistory_music_0.json": JSON.stringify(EXTENDED_HISTORY),
          }),
          { pod },
        ),
      ).rejects.toThrow(message);
      expect(pod.get(DOC)).toBeUndefined();
    } finally {
      Object.assign(SPOTIFY_FILE_LIMITS, { [key]: previous });
    }
  });

  it("counts an oversized JSON token as a skipped row and keeps following records", async () => {
    const { pod, report } = await fileImport(
      spotifyFileAdapter,
      json([{ ignored: "x".repeat(1024 * 1024 + 1) }, BASIC_HISTORY[0]]),
    );
    expect(report.skipped).toBe(1);
    expect(plays(pod)).toHaveLength(1);
  });

  it("aborts a pending streamed read and cancels its source", async () => {
    const controller = new AbortController();
    const cancel = vi.fn();
    const file = {
      ...json([]),
      stream: () =>
        new ReadableStream<Uint8Array>({
          start() {
            queueMicrotask(() => controller.abort(new Error("stream cancelled")));
          },
          cancel,
        }),
    };
    await expect(
      runFileImport({
        adapter: spotifyFileAdapter,
        file,
        podWriter: writer(),
        signal: controller.signal,
      }),
    ).rejects.toThrow("stream cancelled");
    expect(cancel).toHaveBeenCalled();
  });

  it("imports 1,000 plays of one month in bounded time, sharing recording nodes", {
    timeout: 120_000,
  }, async () => {
    const started = performance.now();
    const file = json(extendedRows(1_000, 10));
    const { pod } = await fileImport(spotifyFileAdapter, file);
    expect(plays(pod)).toHaveLength(1_000);
    const tracks = pod
      .dataset(DOC)
      .getSubjects(
        DataFactory.namedNode(`${NS.RDF}type`),
        DataFactory.namedNode(`${MEDIA}Track`),
        null,
      );
    expect(tracks).toHaveLength(10);
    await fileImport(spotifyFileAdapter, file, { pod });
    expect(plays(pod)).toHaveLength(1_000);
    expect(pod.get(partUrl(2))).toBeUndefined();
    expect(performance.now() - started).toBeLessThan(90_000);
  });

  it("splits a month into contiguous parts that re-imports never move or duplicate", async () => {
    await withLimits({ documentPlays: 3 }, async () => {
      const { pod } = await fileImport(spotifyFileAdapter, json(extendedRows(7)));
      expect([1, 2, 3, 4].map((part) => plays(pod, partUrl(part)).length)).toEqual([3, 3, 1, 0]);
      const placed = (part: number) =>
        plays(pod, partUrl(part))
          .map((t) => t.value.split("#")[1])
          .sort();
      const before = [1, 2, 3].map(placed);
      // A smaller export plus two new plays: stored plays stay put, new ones fill part 3.
      await fileImport(
        spotifyFileAdapter,
        json([...extendedRows(2, 9, 3), ...extendedRows(2, 9, 7)]),
        {
          pod,
        },
      );
      expect([1, 2].map(placed)).toEqual(before.slice(0, 2));
      expect([1, 2, 3, 4].map((part) => plays(pod, partUrl(part)).length)).toEqual([3, 3, 3, 0]);
      await fileImport(spotifyFileAdapter, json(extendedRows(9)), { pod });
      expect([1, 2, 3, 4].map((part) => plays(pod, partUrl(part)).length)).toEqual([3, 3, 3, 0]);
    });
  });

  it("splits by estimated size and refuses months beyond the part limit", async () => {
    await withLimits({ documentBytes: 1 }, async () => {
      const { pod } = await fileImport(spotifyFileAdapter, json(extendedRows(3)));
      expect([1, 2, 3].map((part) => plays(pod, partUrl(part)).length)).toEqual([1, 1, 1]);
    });
    await withLimits({ documentPlays: 1, monthParts: 2 }, async () => {
      const pod = createMemoryPod();
      await expect(fileImport(spotifyFileAdapter, json(extendedRows(3)), { pod })).rejects.toThrow(
        "document limit",
      );
      expect(pod.get(DOC)).toBeUndefined();
    });
  });

  it("accepts older endsong and StreamingHistoryN export names", async () => {
    const { pod } = await fileImport(
      spotifyFileAdapter,
      archive({
        "MyData/endsong_0.json": JSON.stringify([EXTENDED_HISTORY[0]]),
        "MyData/StreamingHistory0.json": JSON.stringify(BASIC_HISTORY),
      }),
    );
    expect(plays(pod)).toHaveLength(2);
    await expect(
      fileImport(spotifyFileAdapter, archive({ "MyData/Userdata.json": "{}" })),
    ).rejects.toThrow("No Spotify streaming history found in this archive.");
  });

  it("skips Private Session (incognito) plays and counts them", async () => {
    const { pod, report } = await fileImport(
      spotifyFileAdapter,
      json([
        { ...EXTENDED_HISTORY[0], incognito_mode: true, master_metadata_track_name: "Secret Song" },
        { ...EXTENDED_HISTORY[0], incognito_mode: false },
      ]),
    );
    expect(report.skipped).toBe(1);
    expect(plays(pod)).toHaveLength(1);
    for (const url of pod.urls()) expect(pod.get(url)).not.toContain("Secret Song");
    await expect(
      fileImport(spotifyFileAdapter, json([{ ...EXTENDED_HISTORY[0], incognito_mode: true }])),
    ).resolves.toMatchObject({ report: { skipped: 1, written: [] } });
  });

  it("plans every month before writing: a later month over the part limit writes nothing", async () => {
    await withLimits({ documentPlays: 1, monthParts: 2 }, async () => {
      const pod = createMemoryPod();
      const september = { ...EXTENDED_HISTORY[0], ts: "2026-09-01T12:00:00Z" };
      await expect(
        fileImport(spotifyFileAdapter, json([september, ...extendedRows(3)]), { pod }),
      ).rejects.toThrow("document limit");
      expect(pod.urls().filter((url) => url.includes("/history/"))).toEqual([]);
    });
  });

  it("stops a highly compressed entry at the shared inflation budget before any write", async () => {
    const bomb = `[${" ".repeat(4 * 1024 * 1024)}${JSON.stringify(EXTENDED_HISTORY[0])}]`;
    const file = archive({ "Streaming_History_Audio_2026.json": bomb });
    expect(file.size).toBeLessThan(64 * 1024);
    await withLimits({ inflatedBytes: 1024 * 1024 }, async () => {
      const pod = createMemoryPod();
      await expect(fileImport(spotifyFileAdapter, file, { pod })).rejects.toThrow(
        "total-inflated-cap",
      );
      expect(pod.urls().filter((url) => url.includes("/history/"))).toEqual([]);
    });
  });

  it("refuses an export over the real 16 MiB metadata cap before any write", {
    timeout: 60_000,
  }, async () => {
    const long = (c: string) => c.repeat(4096);
    const rows = Array.from({ length: 1_400 }, (_, i) => ({
      ts: new Date(Date.UTC(2026, 9, 1) + i * 1000).toISOString().replace(".000Z", "Z"),
      ms_played: 1,
      master_metadata_track_name: long("t"),
      master_metadata_album_artist_name: long("a"),
      master_metadata_album_album_name: long("b"),
    }));
    const pod = createMemoryPod();
    await expect(fileImport(spotifyFileAdapter, json(rows), { pod })).rejects.toThrow(
      "metadata limit",
    );
    expect(pod.get(DOC)).toBeUndefined();
  });
});

// AUTHORED-BY Claude Fable 5.2
describe("Spotify stored history parts", () => {
  it("refuses a month that already has more stored parts than the limit, writing nothing", async () => {
    const pod = createMemoryPod();
    await withLimits({ documentPlays: 1 }, async () => {
      await fileImport(spotifyFileAdapter, json(extendedRows(3)), { pod });
    });
    const before = [1, 2, 3].map((part) => pod.get(partUrl(part)));
    expect(before.every((body) => body !== undefined)).toBe(true);
    await withLimits({ documentPlays: 1, monthParts: 2 }, async () => {
      await expect(
        fileImport(spotifyFileAdapter, json(extendedRows(1, 1, 10)), { pod }),
      ).rejects.toThrow("Spotify history for 2026-10 has too many documents.");
    });
    expect([1, 2, 3].map((part) => pod.get(partUrl(part)))).toEqual(before);
  });

  it("does not mistake foreign or malformed stored play subjects for imported plays", async () => {
    const pod = createMemoryPod();
    const first = await fileImport(spotifyFileAdapter, json(extendedRows(1)), { pod });
    expect(first.report.written.map((doc) => doc.url)).toContain(DOC);
    const [existing] = plays(pod);
    const stored = pod.get(DOC) ?? "";
    const foreign = "https://other.example/play";
    const malformed = `${DOC}#scrobble-not-a-hash`;
    const put = await pod.fetch(DOC, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: `${stored}\n<${foreign}> a <${MEDIA}PlaybackEvent> .\n<${malformed}> a <${MEDIA}PlaybackEvent> .\n`,
    });
    expect(put.ok).toBe(true);
    await fileImport(spotifyFileAdapter, json(extendedRows(2)), { pod });
    const subjects = plays(pod).map((subject) => subject.value);
    expect(subjects).toHaveLength(4);
    expect(subjects).toEqual(expect.arrayContaining([existing?.value, foreign, malformed]));
    expect(pod.urls()).not.toContain(partUrl(2));
  });
});
