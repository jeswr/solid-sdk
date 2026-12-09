// AUTHORED-BY Claude Opus 5.5
import { NS } from "@jeswr/suite-vocab";
import { DataFactory, Store } from "n3";
import { expect, it } from "vitest";
import type { DomainItem } from "../src/apps/home/lib/model/discovery";
import { DOMAINS } from "../src/apps/home/lib/model/domains";
import {
  cardText,
  domainSearchTypes,
  foldText,
  matchesFilter,
  queryWords,
  serverMatches,
} from "../src/apps/home/lib/model/search";

const media = DOMAINS.find((domain) => domain.id === "media");
if (!media) throw new Error("Missing Media domain");
const music = media.dataTypes.find((type) => type.id === "music");

function item(url: string, title: string, dataType = music): DomainItem {
  return {
    url,
    subject: DataFactory.namedNode(`${url}#it`),
    title,
    containerUrl: "https://pod.test/media/",
    dataset: new Store(),
    etag: null,
    domain: media as NonNullable<typeof media>,
    ...(dataType ? { dataType } : {}),
  };
}

it("folds case and accents and splits the query into words", () => {
  expect(foldText("Beyoncé ÅNGSTRÖM")).toBe("beyonce angstrom");
  expect(queryWords("  Blue   Monday ")).toEqual(["blue", "monday"]);
  expect(queryWords("   ")).toEqual([]);
});

it("matches the words a card shows, never its raw identifiers", () => {
  const song = item("https://pod.test/media/song.ttl", "Blue Monday");
  const view = {
    types: [`${NS.SCHEMA}MusicRecording`],
    title: "Blue Monday",
    properties: [
      { key: "artist", label: "Artist", values: ["New Order"] },
      { key: "link", label: "Link", values: ["https://open.example/track"] },
    ],
  };
  expect(cardText(song, view)).toContain("new order");
  expect(cardText(song, view)).not.toContain("open.example");
  expect(matchesFilter(song, view, "order blue")).toBe(true);
  expect(matchesFilter(song, view, "music")).toBe(true);
  expect(matchesFilter(song, view, "open.example")).toBe(false);
  expect(matchesFilter(song, undefined, "")).toBe(true);
  expect(matchesFilter(song, undefined, "artist")).toBe(false);
  // A card without a data type still matches on its title.
  const { dataType: _type, ...loose } = item("https://pod.test/other.ttl", "Loose ends");
  expect(matchesFilter(loose, undefined, "loose")).toBe(true);
});

it("searches a domain's classes with their legacy aliases, once each", () => {
  const types = domainSearchTypes(media as NonNullable<typeof media>);
  expect(types).toContain(`${NS.SCHEMA}MusicRecording`);
  expect(types).toContain("http://schema.org/MusicRecording");
  expect(new Set(types).size).toBe(types.length);
});

it("joins server results to loaded cards by document and lists the rest", () => {
  const a = item("https://pod.test/media/a.ttl", "A");
  const b = item("https://pod.test/media/b.ttl", "B");
  const result = serverMatches(
    [a, b],
    [
      "https://pod.test/media/a.ttl#it",
      "https://pod.test/media/a.ttl",
      "https://pod.test/media/c.ttl#track",
    ],
  );
  expect(result.items).toEqual([a]);
  expect(result.unloaded).toEqual(["https://pod.test/media/c.ttl"]);
});
