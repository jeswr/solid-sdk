// AUTHORED-BY Claude Opus 5.5
//
// The Suite Music library facade over the generated flat entities (src/library.ts).
import { DataFactory, Store } from "n3";
import { describe, expect, it } from "vitest";
import { entities } from "../src/generated/model.js";
import {
  LIBRARY_CO_TYPES,
  LIBRARY_MEDIA,
  libraryFieldQuads,
  libraryTypeQuads,
} from "../src/index.js";

const S = "https://schema.org/";
const XSD = "http://www.w3.org/2001/XMLSchema#";
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const track = "https://pod.test/music/tracks/a.ttl#it";

const rows = (quads: ReturnType<typeof libraryFieldQuads>) =>
  quads.map((q) => [q.subject.value, q.predicate.value, q.object.value]);

describe("library facade", () => {
  it("stamps the jeswr.org sector class with its schema.org co-type", () => {
    expect(rows(libraryTypeQuads("LibraryTrack", track)).sort()).toEqual([
      [track, RDF_TYPE, `${LIBRARY_MEDIA}Track`],
      [track, RDF_TYPE, `${S}MusicRecording`],
    ]);
    expect(LIBRARY_CO_TYPES.Listen).toBe(`${S}ListenAction`);
    expect(rows(libraryTypeQuads("ListenInstant", `${track}-instant`))).toEqual([
      [`${track}-instant`, RDF_TYPE, "http://www.w3.org/2006/time#Instant"],
    ]);
  });

  it("writes one field through the generated mappers, keeping exact IRIs and text", () => {
    const [decimal] = libraryFieldQuads("LibraryTrack", track, "durationSeconds", 1e-7);
    expect(decimal?.object.value).toBe("0.0000001");
    expect(decimal?.object.termType === "Literal" && decimal.object.datatype.value).toBe(
      `${XSD}decimal`,
    );
    expect(
      rows(libraryFieldQuads("LibraryTrack", track, "byArtist", "HTTPS://POD.test:443/a/../b")),
    ).toEqual([[track, `${S}byArtist`, "HTTPS://POD.test:443/a/../b"]]);
    expect(rows(libraryFieldQuads("LibraryTrack", track, "title", "A\nB\u0000"))[0]?.[2]).toBe(
      "A\nB\u0000",
    );
    expect(rows(libraryFieldQuads("LibraryTrack", track, "loved", false))[0]?.[2]).toBe("false");
    expect(rows(libraryFieldQuads("LibraryAlbum", track, "track", track))).toEqual([
      [track, `${S}track`, track],
    ]);
    expect(libraryFieldQuads("LibraryTrack", track, "isrc", undefined)).toEqual([]);
  });

  it("throws instead of silently dropping a value the model rejects", () => {
    expect(() => libraryFieldQuads("LibraryTrack", track, "durationSeconds", -1)).toThrow(
      RangeError,
    );
    expect(() => libraryFieldQuads("LibraryTrack", track, "title", " ")).toThrow(RangeError);
    expect(() => libraryFieldQuads("Listen", track, "msPlayed", "-1")).toThrow(RangeError);
    expect(() => libraryFieldQuads("Listen", track, "msPlayed", "1.5")).toThrow(RangeError);
    expect(() => libraryTypeQuads("LibraryTrack", "tracks/a.ttl#it")).toThrow(TypeError);
    expect(() => libraryTypeQuads("LibraryTrack", `${track}> <x`)).toThrow(TypeError);
  });

  it("composes a play the generated Listen entity parses", () => {
    const play = "https://pod.test/music/history/2026-10.ttl#one";
    const store = new Store([
      ...libraryTypeQuads("Listen", play),
      ...libraryFieldQuads("Listen", play, "playedWork", track),
      ...libraryFieldQuads("Listen", play, "atTime", `${play}-instant`),
      ...libraryFieldQuads("Listen", play, "msPlayed", "213000"),
    ]);
    expect(entities.Listen.parse(play, store)).toEqual({
      playedWork: track,
      atTime: `${play}-instant`,
      msPlayed: "213000",
    });
    expect(new entities.Listen.Wrapper(play, store, DataFactory).isInstance).toBe(true);
  });

  // README "Exact divergences in the app's writes".
  it("rejects DEL and every C1 control character in an IRI value or subject", () => {
    for (let code = 0x7f; code <= 0x9f; code++) {
      const iri = `https://pod.test/music/${String.fromCharCode(code)}x`;
      expect(() => libraryFieldQuads("LibraryTrack", track, "url", iri)).toThrow(RangeError);
      expect(() => libraryFieldQuads("LibraryTrack", iri, "loved", true)).toThrow(TypeError);
      expect(() => libraryTypeQuads("LibraryTrack", iri)).toThrow(TypeError);
    }
    expect(
      rows(libraryFieldQuads("LibraryTrack", track, "url", "https://pod.test/music/\u00a0x")),
    ).toHaveLength(1);
  });

  it("rejects a blank-node subject for a write, a clearing write and a type stamp", () => {
    expect(() => libraryFieldQuads("LibraryTrack", "_:b0", "loved", true)).toThrow(TypeError);
    expect(() => libraryFieldQuads("LibraryTrack", "_:b0", "isrc", undefined)).toThrow(TypeError);
    expect(() => libraryTypeQuads("LibraryTrack", "_:b0")).toThrow(TypeError);
  });

  it("rejects a value of the wrong JavaScript type instead of coercing it", () => {
    expect(() => libraryFieldQuads("LibraryTrack", track, "isrc", 5 as never)).toThrow(RangeError);
    expect(() => libraryFieldQuads("LibraryTrack", track, "loved", "yes" as never)).toThrow(
      RangeError,
    );
  });

  it("writes start and end times outside years 0000-9999 as valid xsd:dateTime", () => {
    for (const field of ["startTime", "endTime"] as const) {
      const [late] = libraryFieldQuads("Listen", track, field, new Date(Date.UTC(20000, 0, 1)));
      expect(late?.object.value).toBe("20000-01-01T00:00:00.000Z");
      const [early] = libraryFieldQuads("Listen", track, field, new Date(Date.UTC(-1, 0, 1)));
      expect(early?.object.value).toBe("-0001-01-01T00:00:00.000Z");
      for (const quad of [late, early])
        expect(quad?.object.termType === "Literal" && quad.object.datatype.value).toBe(
          `${XSD}dateTime`,
        );
    }
  });

  // The scratch store is not needed for size: this model declares no aliases, so the
  // runtime skips its migration audit and a live wrapper write does not hit a read budget.
  it("lets a generated wrapper write directly to a large live dataset", () => {
    const store = new Store();
    for (let i = 0; i < 4_000; i++) {
      const play = new entities.Listen.Wrapper(`https://pod.test/h.ttl#p${i}`, store, DataFactory);
      play.mark();
      play.playedWork = track;
      play.msPlayed = String(i);
    }
    expect(store.size).toBe(12_000);
  });
});
