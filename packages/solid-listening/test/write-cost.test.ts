// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { Parser, Store } from "n3";
import { describe, expect, it, vi } from "vitest";
import {
  addScrobble,
  buildScrobble,
  libraryFieldQuads,
  MEDIA_DURATION_SECONDS,
  scrobbleNodeIris,
} from "../src/index.js";

const url = "https://music.example/shard.ttl";
const iris = scrobbleNodeIris(url);
const song = {
  trackTitle: "Song",
  playedAt: new Date("2026-11-12T10:00:00.000Z"),
  durationSeconds: 1e-7,
  msPlayed: 12.9,
  artistName: "Artist",
  albumTitle: "Album",
  listener: "https://music.example/#me",
};

function store(body: string) {
  return new Store(
    new Parser({ baseIRI: url }).parse(`
    @prefix media: <https://w3id.org/jeswr/sectors/media#> .
    @prefix time: <http://www.w3.org/2006/time#> .
    @prefix dct: <http://purl.org/dc/terms/> .
    @prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
    ${body}`),
  );
}

describe("scrobble staging", () => {
  it.each([
    0, 2000,
  ])("checks only used subjects, with one composite build and %i unrelated quads", (n) => {
    const target = store(
      Array.from({ length: n }, (_, i) => `<#play-${i}> a media:PlaybackEvent .`).join("\n"),
    );
    const expected = buildScrobble(url, song);
    const matches = vi.spyOn(target, "match");
    const deletes = vi.spyOn(target, "delete");
    const adds = vi.spyOn(Store.prototype, "addQuad");
    try {
      addScrobble(target, iris, song);
      expect(new Set(adds.mock.contexts).size).toBe(2); // caller and one private store
      expect(matches).toHaveBeenCalledTimes(5);
      expect(matches.mock.calls.map(([s]) => s?.value).sort()).toEqual(Object.values(iris).sort());
      expect(deletes).not.toHaveBeenCalled();
      adds.mockClear();
      addScrobble(target, iris, song);
      expect(adds.mock.contexts).not.toContain(target);
    } finally {
      adds.mockRestore();
      matches.mockRestore();
      deletes.mockRestore();
    }
    expect(target.size).toBe(n + expected.size);
    expect([...expected].every((q) => target.has(q))).toBe(true);
    expect(target.getObjects(iris.track, MEDIA_DURATION_SECONDS, null)[0]?.value).toBe("0.0000001");
  });

  it.each([
    [
      "graph",
      '<#g> { <#playedAt> a time:Instant; time:inXSDDateTime "2026-11-12T10:00:00.000Z"^^xsd:dateTime . }',
    ],
    [
      "decimal scale",
      '<#track> a media:Track; dct:title "Song"; media:durationSeconds "0.00000010"^^xsd:decimal .',
    ],
    [
      "language",
      '<#track> a media:Track; dct:title "Song"@en; media:durationSeconds "0.0000001"^^xsd:decimal .',
    ],
    [
      "extra predicate",
      '<#track> a media:Track; dct:title "Song"; media:durationSeconds "0.0000001"^^xsd:decimal; <#extra> "keep" .',
    ],
  ])("rejects a different %s before adding even the event", (_, description) => {
    const target = store(description);
    const before = [...target];
    const add = vi.spyOn(target, "add");
    expect(() =>
      addScrobble(target, iris, {
        trackTitle: song.trackTitle,
        playedAt: song.playedAt,
        durationSeconds: song.durationSeconds,
      }),
    ).toThrow("already described differently");
    expect(add).not.toHaveBeenCalled();
    expect([...target]).toEqual(before);
  });

  it("delivers plain RDF terms to callers that retain the incoming quads", () => {
    const target = new Store();
    const add = vi.spyOn(target, "add");
    addScrobble(target, iris, song);
    const incoming = add.mock.calls.map(([quad]) => quad);
    expect(incoming).toHaveLength(buildScrobble(url, song).size);
    expect(incoming.some((q) => "dataset" in q.subject)).toBe(false);
    expect(() => JSON.stringify(incoming)).not.toThrow();
  });

  it("uses the validated subject once and ignores unused nodes", () => {
    const target = store('<#g> { <#artist> <#extra> "keep" . <#album> <#extra> "keep" . }');
    const before = [...target];
    const matches = vi.spyOn(target, "match");
    let reads = 0;
    const input = {
      ...iris,
      get track() {
        return ++reads === 1 ? iris.track : "unsafe relative";
      },
    };
    const data = { trackTitle: "urn:jeswr:solid-listening:scratch#track", playedAt: song.playedAt };
    addScrobble(target, input, data);
    expect(reads).toBe(1);
    expect(matches).toHaveBeenCalledTimes(3);
    expect([...buildScrobble(url, data), ...before].every((q) => target.has(q))).toBe(true);
  });
});

it("does not read back an empty library singleton to dispatch its setter", () => {
  const reads = vi.spyOn(Store.prototype, "readQuads");
  try {
    const quads = libraryFieldQuads("LibraryTrack", iris.track, "durationSeconds", 1e-7);
    expect(quads[0]?.object.value).toBe("0.0000001");
    // One deletion lookup from OptionalAs and one iteration to return the result.
    expect(reads.mock.calls.length).toBeLessThanOrEqual(2);
  } finally {
    reads.mockRestore();
  }
  expect(libraryFieldQuads("LibraryAlbum", iris.album, "track", iris.track)[0]?.object.value).toBe(
    iris.track,
  );
  expect(() => libraryFieldQuads("LibraryAlbum", iris.album, "track", "bad iri")).toThrow(
    RangeError,
  );
});
