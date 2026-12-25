// AUTHORED-BY Claude Opus 5.6
import type { PlaceData } from "@jeswr/solid-places";
import type { Position } from "./map";

/**
 * OpenStreetMap's address search. Its usage policy allows light use by people: one request for
 * one click, at most one a second, no search while typing, results kept rather than asked for
 * again, and OpenStreetMap credited beside them. The browser's Referer names the site.
 * https://operations.osmfoundation.org/policies/nominatim/
 */
const SERVICE = "https://nominatim.openstreetmap.org/";
const INTERVAL = 1100;
const MAX_KEPT = 100;

export interface AddressMatch extends Position {
  /** The name of the place itself; empty for a plain address. */
  name: string;
  address: string;
  category: PlaceData["category"];
}
const CATEGORIES: Record<string, PlaceData["category"]> = {
  restaurant: "food",
  cafe: "food",
  bar: "food",
  pub: "food",
  fast_food: "food",
  ice_cream: "food",
  food_court: "food",
  bakery: "food",
  hospital: "health",
  clinic: "health",
  doctors: "health",
  dentist: "health",
  pharmacy: "health",
  theatre: "culture",
  cinema: "culture",
  library: "culture",
  arts_centre: "culture",
  museum: "culture",
  gallery: "culture",
  bus_station: "travel",
  ferry_terminal: "travel",
  hotel: "travel",
  hostel: "travel",
  shop: "shop",
  marketplace: "shop",
  historic: "culture",
  leisure: "outdoors",
  natural: "outdoors",
  healthcare: "health",
  railway: "travel",
  aeroway: "travel",
  office: "work",
};
/** "1, High Street, Town" as "1 High Street, Town". */
const joinNumber = (address: string) => address.replace(/^(\d+[a-z]?), /i, "$1 ");
/** The service starts every address with the name of the place, which is said already. */
const withoutName = (address: string, name: string) =>
  name && address.startsWith(`${name}, `) ? address.slice(name.length + 2) : address;
/** What to call a result: a plain address has no name, so its first line stands in for one. */
export const matchTitle = ({ name, address }: Pick<AddressMatch, "name" | "address">) =>
  name || (address.split(", ")[0] as string).slice(0, 256);
const own = (key: unknown) =>
  typeof key === "string" && Object.hasOwn(CATEGORIES, key) ? CATEGORIES[key] : undefined;

function match(value: unknown): AddressMatch | undefined {
  if (value === null || typeof value !== "object") return undefined;
  const {
    lat,
    lon,
    name,
    display_name: address,
    category,
    type,
  } = value as Record<string, unknown>;
  const latitude = Number(lat);
  const longitude = Number(lon);
  if (
    typeof lat !== "string" ||
    typeof lon !== "string" ||
    typeof address !== "string" ||
    !(Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180)
  )
    return undefined;
  const called = typeof name === "string" ? name.trim() : "";
  return {
    latitude,
    longitude,
    name: called.slice(0, 256),
    address: joinNumber(withoutName(address, called)).slice(0, 1000),
    category: own(type) ?? own(category) ?? "other",
  };
}

export function addressLookup(
  request: typeof fetch = (input, init) => fetch(input, init),
  wait = (milliseconds: number) =>
    new Promise<void>((resolve) => setTimeout(resolve, milliseconds)),
  now = Date.now,
) {
  const kept = new Map<string, AddressMatch[]>();
  let earliest = 0;
  async function ask(path: string, parameters: Record<string, string>) {
    const url = `${SERVICE}${path}?${new URLSearchParams({ format: "jsonv2", ...parameters })}`;
    const known = kept.get(url);
    if (known) return known;
    const delay = earliest - now();
    earliest = Math.max(earliest, now()) + INTERVAL;
    if (delay > 0) await wait(delay);
    let response: Response;
    try {
      response = await request(url, { credentials: "omit", referrerPolicy: "origin" });
    } catch {
      throw new Error("We couldn’t reach OpenStreetMap. Check your connection and try again.");
    }
    if (response.status === 429 || response.status === 403 || response.status === 503)
      throw new Error("OpenStreetMap’s address search is busy. Wait a minute, then try again.");
    let body: unknown;
    try {
      if (!response.ok) throw new Error(String(response.status));
      body = await response.json();
    } catch {
      throw new Error("OpenStreetMap’s address search didn’t work this time. Try again later.");
    }
    const found = (Array.isArray(body) ? body : [body])
      .map(match)
      .filter((item) => item !== undefined);
    if (kept.size >= MAX_KEPT) kept.clear();
    kept.set(url, found);
    return found;
  }
  return {
    /** Up to five places for a name or address. */
    search: (query: string) => ask("search", { q: query.trim().slice(0, 300), limit: "5" }),
    /** The address of a position, if there is one. */
    at: async ({ latitude, longitude }: Position): Promise<AddressMatch | undefined> =>
      (
        await ask("reverse", { lat: latitude.toFixed(5), lon: longitude.toFixed(5), zoom: "18" })
      )[0],
  };
}
/** One queue for the whole page, so two forms can't exceed the limit together. */
export const lookup = addressLookup();
