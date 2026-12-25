// AUTHORED-BY Claude Opus 5.6
import { haversine, type PlaceData, type RecordValue } from "@jeswr/solid-places";
import type { Position } from "./map";

/** A link from Google or Apple Maps often says what the place is called, too. */
export type ParsedPosition = { position: Position; name?: string } | { problem: string };
const NUMBER = String.raw`[+-]?\d{1,3}(?:\.\d+)?`;
const PAIR = new RegExp(String.raw`^\s*(${NUMBER})°?\s*(?:,|;|\s)\s*(${NUMBER})°?\s*$`);
const ANGLE = String.raw`(\d{1,3})\s*°\s*(?:(\d{1,2}(?:\.\d+)?)\s*['′’]\s*)?(?:(\d{1,2}(?:\.\d+)?)\s*(?:["″”]|'')\s*)?`;
const DEGREES = new RegExp(`^\\s*${ANGLE}([NS])[\\s,]*${ANGLE}([EW])\\s*$`, "i");
/** Links that hold only a reference; following one would tell its owner about the lookup. */
const SHORT_LINKS = new Set(["maps.app.goo.gl", "goo.gl", "g.co", "osm.org"]);
const SITES = /(?:^|\.)(?:openstreetmap\.org|google\.[a-z.]{2,6}|maps\.apple\.com)$/;

function valid(latitude: number, longitude: number): ParsedPosition {
  return Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180
    ? { position: { latitude, longitude } }
    : {
        problem:
          "Those numbers are not a position. Latitude goes up to 90 and longitude up to 180.",
      };
}
function pair(value: string | null | undefined): ParsedPosition | undefined {
  const match = PAIR.exec(value ?? "");
  return match ? valid(Number(match[1]), Number(match[2])) : undefined;
}
function fromLink(url: URL): ParsedPosition | undefined {
  const query = (name: string) => url.searchParams.get(name);
  const map = /^#map=[\d.]+\/([^/&]+)\/([^/&]+)/.exec(url.hash);
  // Google Maps writes the chosen place as !3d…!4d… and the middle of the screen as @….
  const chosen = new RegExp(`!3d(${NUMBER})!4d(${NUMBER})`).exec(url.href);
  const centre = new RegExp(`/@(${NUMBER}),(${NUMBER})`).exec(url.pathname);
  const candidates = [
    `${query("mlat")},${query("mlon")}`,
    chosen && `${chosen[1]},${chosen[2]}`,
    query("query"),
    query("q"),
    query("ll"),
    query("destination"),
    map && `${map[1]},${map[2]}`,
    centre && `${centre[1]},${centre[2]}`,
  ];
  for (const candidate of candidates) {
    const found = pair(candidate);
    if (!found) continue;
    const name = linkName(url);
    return name && "position" in found ? { ...found, name } : found;
  }
  return undefined;
}
/** The name in a link: `/maps/place/<name>/` or, from Apple Maps, `q=<name>`. */
function linkName({ pathname, searchParams }: URL): string | undefined {
  const part = /\/maps\/place\/([^/@]+)/.exec(pathname)?.[1];
  // Reads + and %20 as spaces, and never fails on a broken escape.
  const path = part && new URLSearchParams(`n=${part.replaceAll("&", "%26")}`).get("n");
  const name = (path ?? searchParams.get("q"))?.trim().slice(0, 256);
  // A pin without a name is called by its position. A broken escape reads as U+FFFD.
  return name && !name.includes("\uFFFD") && !pair(name) && !DEGREES.test(name) ? name : undefined;
}
/** Whether text is a link or a position rather than words to search for. */
export const isPositionText = (text: string) =>
  /(?:^|\s)https?:\/\/\S/i.test(text) ||
  /^\s*geo:/i.test(text) ||
  "position" in parsePosition(text);
/** Read coordinates or a map link in the browser. The link is never opened. */
export function parsePosition(text: string): ParsedPosition {
  const input = text.trim();
  if (!input) return { problem: "Paste coordinates or a map link." };
  if (input.length > 4096) return { problem: "That text is too long to be a map link." };
  // Android shares a chosen place as geo:0,0?q=latitude,longitude(Name).
  const plain =
    pair(/^geo:[^?]*\?(?:[^#]*&)?q=([^&(#]*)/i.exec(input)?.[1]?.replace(/%2C/i, ",")) ??
    pair(/^geo:([^;?]*)/i.exec(input)?.[1] ?? input);
  if (plain) return plain;
  const degrees = DEGREES.exec(input);
  if (degrees) {
    const angle = (from: number, negative: string) => {
      const [whole, minutes, seconds, side] = degrees.slice(from, from + 4);
      const value = Number(whole) + Number(minutes ?? 0) / 60 + Number(seconds ?? 0) / 3600;
      return (side as string).toUpperCase() === negative ? -value : value;
    };
    return valid(angle(1, "S"), angle(5, "W"));
  }
  let url: URL | undefined;
  try {
    // Phones share the name and the link together.
    url = new URL(/https?:\/\/\S+/i.exec(input)?.[0] ?? input);
  } catch {}
  if (url && /^https?:$/.test(url.protocol)) {
    if (SHORT_LINKS.has(url.hostname))
      return {
        problem:
          "Short links don’t contain the position. Search for the place by name, or open the link and copy the full address from your browser.",
      };
    if (SITES.test(url.hostname)) {
      const found = fromLink(url) ?? { problem: "This link doesn’t contain a position." };
      const name = linkName(url);
      return "position" in found && name ? { ...found, name } : found;
    }
  }
  return {
    problem:
      "We couldn’t read that. Paste coordinates such as 51.0543, 3.7205, or a link from OpenStreetMap or Google Maps.",
  };
}
export function formatPosition({ latitude, longitude }: Position): string {
  // Five decimal places are about a metre.
  return `${Number(latitude.toFixed(5))}, ${Number(longitude.toFixed(5))}`;
}
export interface Nearby {
  place: RecordValue<PlaceData>;
  metres: number;
}
/** Known places around a position, nearest first. */
export function nearestPlaces(
  places: readonly RecordValue<PlaceData>[],
  from: Position,
  within: number,
): Nearby[] {
  return places
    .map((place) => ({
      place,
      metres: haversine(
        [from.latitude, from.longitude],
        [place.data.latitude, place.data.longitude],
      ),
    }))
    .filter(({ metres }) => metres <= within)
    .sort((a, b) => a.metres - b.metres);
}
