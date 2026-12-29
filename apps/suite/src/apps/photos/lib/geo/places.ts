// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import { haversineDistance } from "./coordinates";

/** A place name, and how far from its point a photo may be to carry it. */
export interface NamedPoint {
  readonly name: string;
  readonly lat: number;
  readonly long: number;
}
export interface PhotoPlace {
  /** Stable in the address of a place's page. */
  readonly key: string;
  readonly name: string;
  /** The country, or that the place is one of the person's own. */
  readonly detail?: string;
}
/** Cities by country code, as `name|lat|long` joined with `;`. */
export type CityData = Readonly<Record<string, string>>;

/** English names where the data has the local one. */
const ENGLISH: Readonly<Record<string, string>> = {
  "BE:Gent": "Ghent",
  "BE:Brugge": "Bruges",
  "BE:Antwerpen": "Antwerp",
  "BE:Bruxelles": "Brussels",
  "DE:Köln": "Cologne",
  "DE:München": "Munich",
  "DE:Nürnberg": "Nuremberg",
  "DE:Hannover": "Hanover",
  "CH:Genève": "Geneva",
  "CH:Zürich": "Zurich",
  "NL:Den Haag": "The Hague",
  "PT:Lisboa": "Lisbon",
  "ES:Sevilla": "Seville",
  "IT:Roma": "Rome",
  "IT:Milano": "Milan",
  "IT:Napoli": "Naples",
  "IT:Torino": "Turin",
  "IT:Firenze": "Florence",
  "IT:Venezia": "Venice",
  "IT:Genova": "Genoa",
  "SE:Göteborg": "Gothenburg",
  "PL:Kraków": "Krakow",
  "PL:Warszawa": "Warsaw",
  "RO:Bucureşti": "Bucharest",
};
const IN_CITY = 12_000;
const NEAR_CITY = 45_000;
const AT_PLACE = 1_500;
/** A city further north or south than this many degrees is out of reach: one is 111 km. */
const NEAR_DEGREES = 0.41;

type Found = { city: City; metres: number } | undefined;
interface City extends NamedPoint {
  readonly key: string;
  readonly country: string;
}
/** Looks up the nearest city by one-degree squares, so naming thousands of photos is quick. */
export function cityFinder(data: CityData) {
  const squares = new Map<string, City[]>();
  for (const [country, cities] of Object.entries(data))
    for (const record of cities.split(";")) {
      const [local = "", lat, long] = record.split("|");
      const city = {
        key: `${country}:${local}`,
        country,
        name: ENGLISH[`${country}:${local}`] ?? local,
        lat: Number(lat),
        long: Number(long),
      };
      const square = `${Math.floor(city.lat)},${Math.floor(city.long)}`;
      const found = squares.get(square);
      if (found) found.push(city);
      else squares.set(square, [city]);
    }
  return (lat: number, long: number): Found => {
    let best: Found;
    // Squares get narrow towards the poles; three to each side covers inhabited latitudes.
    const side = Math.abs(lat) <= 60 ? 1 : 3;
    const north = Math.floor(lat + NEAR_DEGREES);
    for (let row = Math.floor(lat - NEAR_DEGREES); row <= north; row++)
      for (let x = -side; x <= side; x++) {
        const column = ((((Math.floor(long) + x + 180) % 360) + 360) % 360) - 180;
        for (const city of squares.get(`${row},${column}`) ?? []) {
          if (Math.abs(city.lat - lat) > NEAR_DEGREES) continue;
          const metres = distance(city, { lat, long });
          if (metres <= NEAR_CITY && (!best || metres < best.metres)) best = { city, metres };
        }
      }
    return best;
  };
}
type Finder = ReturnType<typeof cityFinder>;
const finders = new WeakMap<object, { data: CityData; finder: Finder }>();
/** The cities ship with the app. The cache of a person's coordinates lasts only for their session. */
function sharedFinder(data: CityData, scope: object) {
  const existing = finders.get(scope);
  if (existing?.data === data) return existing.finder;
  const nearest = cityFinder(data);
  const known = new Map<string, Found>();
  const finder: Finder = (lat, long) => {
    const position = `${lat},${long}`;
    if (!known.has(position)) known.set(position, nearest(lat, long));
    return known.get(position);
  };
  finders.set(scope, { data, finder });
  return finder;
}
function distance(a: { lat: number; long: number }, b: { lat: number; long: number }) {
  return haversineDistance(
    { latitude: a.lat, longitude: a.long },
    { latitude: b.lat, longitude: b.long },
  );
}
/** Names where a photo was taken: the nearest city, or away from any the person's own place. */
export function placeNamer(
  cities: CityData,
  own: readonly NamedPoint[],
  countryName: (code: string) => string | undefined = () => undefined,
  scope: object = cities,
) {
  const nearest = sharedFinder(cities, scope);
  const known = new Map<string, PhotoPlace>();
  return (lat: number, long: number): PhotoPlace => {
    // About a hundred metres: close enough to share an answer.
    const spot = `${lat.toFixed(3)},${long.toFixed(3)}`;
    const cached = known.get(spot);
    if (cached) return cached;
    const place = name(lat, long);
    known.set(spot, place);
    return place;
  };
  function name(lat: number, long: number): PhotoPlace {
    const found = nearest(lat, long);
    if (found) {
      const detail = countryName(found.city.country);
      const near = found.metres > IN_CITY;
      return {
        key: `${near ? "near:" : ""}${found.city.key}`,
        name: near ? `Near ${found.city.name}` : found.city.name,
        ...(detail ? { detail } : {}),
      };
    }
    let mine: { point: NamedPoint; metres: number } | undefined;
    for (const point of own) {
      const metres = distance(point, { lat, long });
      if (metres <= AT_PLACE && (!mine || metres < mine.metres)) mine = { point, metres };
    }
    if (mine)
      return { key: `own:${mine.point.name}`, name: mine.point.name, detail: "From Places" };
    // Without a name, photos within a kilometre or so still belong together.
    const label = `${Math.abs(lat).toFixed(2)}° ${lat < 0 ? "S" : "N"}, ${Math.abs(long).toFixed(2)}° ${long < 0 ? "W" : "E"}`;
    return { key: `at:${lat.toFixed(2)},${long.toFixed(2)}`, name: label };
  }
}
