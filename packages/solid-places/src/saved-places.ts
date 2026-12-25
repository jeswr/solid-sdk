// AUTHORED-BY Claude Opus 5.6
import { missingLists } from "./model.js";
import {
  haversine,
  IMPORT_LIMITS,
  type ImportedJourney,
  type ImportedPlace,
  instant,
  key,
  mode,
  numeric,
  type Obj,
  obj,
  type TimelineImport,
  text,
  type UnplacedPlace,
} from "./values.js";

/** Collects saved places and tracks under the same limits and identity rules as a Timeline. */
function collector() {
  const places = new Map<string, ImportedPlace>();
  const journeys = new Map<string, ImportedJourney>();
  let records = 0;
  let skipped = 0;
  return {
    next() {
      if (++records > IMPORT_LIMITS.records)
        throw new RangeError("This file has too many records (maximum 50,000)");
    },
    skip: () => void skipped++,
    place(
      point: Point | undefined,
      name?: string,
      address?: string,
      notes?: string,
      lists: string[] = [],
    ) {
      // Some exports write 0,0 for a place without a known position.
      if (!point || (point[0] === 0 && point[1] === 0)) return void skipped++;
      const label = name ?? `Place near ${point[0].toFixed(5)}, ${point[1].toFixed(5)}`;
      const id = key([
        "coordinates",
        point[0].toFixed(5),
        point[1].toFixed(5),
        label.toLowerCase(),
      ]);
      const twin = places.get(id);
      if (twin) {
        if (lists.length) {
          const known = twin.data.lists ?? [];
          twin.data.lists = [...known, ...missingLists(known, lists)];
        }
        return;
      }
      places.set(id, {
        id,
        data: {
          name: label,
          latitude: point[0],
          longitude: point[1],
          category: "other",
          saved: true,
          ...(address ? { address } : {}),
          ...(notes ? { notes } : {}),
          ...(lists.length ? { lists } : {}),
        },
      });
    },
    journey(data: ImportedJourney["data"]) {
      const id = key([
        "journey",
        data.startTime.toISOString(),
        data.endTime.toISOString(),
        data.startLatitude,
        data.startLongitude,
        data.endLatitude,
        data.endLongitude,
        data.activityType,
      ]);
      journeys.set(id, { id, data });
    },
    result: (): TimelineImport => ({
      places: [...places.values()],
      visits: [],
      journeys: [...journeys.values()],
      skipped,
      traces: 0,
    }),
  };
}
type Point = [number, number];
function point(latitude: unknown, longitude: unknown): Point | undefined {
  const lat = numeric(latitude);
  const lon = numeric(longitude);
  return lat === undefined || lon === undefined || Math.abs(lat) > 90 || Math.abs(lon) > 180
    ? undefined
    : [lat, lon];
}
const NOTES = 10_000;
const ADDRESS = 1000;
const URL_LENGTH = 2048;

/** Points of a GeoJSON FeatureCollection, including Google Takeout's "Saved Places.json". */
export function parseGeoJsonPlaces(root: Obj): TimelineImport {
  if (!Array.isArray(root.features)) throw new TypeError("This GeoJSON file has no features");
  const found = collector();
  for (const entry of root.features) {
    found.next();
    const feature = obj(entry);
    const geometry = obj(feature.geometry);
    const properties = obj(feature.properties);
    const location = obj(properties.location ?? properties.Location);
    const position = Array.isArray(geometry.coordinates) ? geometry.coordinates : [];
    found.place(
      geometry.type === "Point" ? point(position[1], position[0]) : undefined,
      text(location.name) ??
        text(location["Business Name"]) ??
        text(properties.name) ??
        text(properties.title) ??
        text(properties.Title),
      text(location.address, ADDRESS) ??
        text(location.Address, ADDRESS) ??
        text(properties.address, ADDRESS),
      text(properties.description, NOTES) ??
        text(properties.notes, NOTES) ??
        text(properties.Comment, NOTES),
    );
  }
  return found.result();
}

const BARE = /[^",\r\n]*/y;
const END = /[ \t]*(,|\r\n|\n|\r|$)/y;
const COLUMNS = 64;
/**
 * A comma, quotes and line breaks may stand inside quotes, where a quote is written twice. Each
 * character is passed once, whatever is wrong with the file.
 */
function* csvRows(source: string): Generator<string[]> {
  const broken = () => new TypeError("This file is not valid CSV");
  const take = (pattern: RegExp) => {
    pattern.lastIndex = at;
    const found = pattern.exec(source);
    if (!found) throw broken();
    at = pattern.lastIndex;
    return found;
  };
  let row: string[] = [];
  let at = source.startsWith("\uFEFF") ? 1 : 0;
  while (at < source.length || row.length) {
    let cell: string;
    if (source[at] === '"') {
      const from = at + 1;
      let close = source.indexOf('"', from);
      while (close >= 0 && source[close + 1] === '"') close = source.indexOf('"', close + 2);
      if (close < 0) throw broken();
      cell = source.slice(from, close).replaceAll('""', '"');
      at = close + 1;
    } else [cell] = take(BARE);
    const [, end] = take(END);
    // The rest of a row that is too long says nothing a list of places has.
    if (row.length < COLUMNS) row.push(cell);
    if (end === ",") continue;
    yield row;
    row = [];
    if (!end) return;
  }
}
/**
 * The position in a map link. Google writes that of the place as !3d…!4d…, and before it the
 * middle of the screen as /@….
 */
const PLACE = /!3d([+-]?\d{1,3}\.\d+)!4d([+-]?\d{1,3}\.\d+)/i;
const LINKED =
  /(?:\/@|\/search\/|[?&](?:q|query|ll)=)([+-]?\d{1,3}\.\d+)(?:,|%2C)([+-]?\d{1,3}\.\d+)/i;
/** The names of lists, each once whatever its capitals. "Saved" is the star, which is no list. */
const listsOf = (names: readonly string[]) =>
  missingLists(
    ["Saved"],
    names.flatMap((item) => text(item.replace(/\s+/g, " "), 60) ?? []),
  );

/**
 * One list of saved places as Google Takeout writes it: Title, Note, URL, Tags and Comment. The
 * list, called what the file is called, and the tags become lists of the person's own. Google seldom says
 * where a place is; one without a position is handed back as `unplaced`.
 */
export function parseCsvPlaces(source: string, filename: string): TimelineImport {
  const found = collector();
  const unplaced = new Map<string, UnplacedPlace>();
  // A browser calls a second download of the same file "Want to go (1).csv".
  const list = filename
    .replace(/^.*[\\/]/, "")
    .replace(/\.csv$/i, "")
    .replace(/ ?\([1-9]\)$/, "");
  let columns: Map<string, number> | undefined;
  let before = 0;
  for (const cells of csvRows(source)) {
    if (!columns) {
      const names = cells.map((cell) => cell.trim().toLowerCase());
      // A list with a description has it above the names of the columns.
      if (names.includes("url") || (names.includes("latitude") && names.includes("longitude")))
        columns = new Map(names.map((name, index) => [name, index]));
      else if (++before > 10) break;
      continue;
    }
    if (!cells.some((cell) => cell.trim())) continue;
    found.next();
    const read = (name: string) => cells[columns?.get(name) ?? -1];
    // The first column has the name in every language, whatever it is called.
    const name = text(read("title") ?? read("name") ?? cells[0]);
    const url = read("url") ?? "";
    const link = PLACE.exec(url) ?? LINKED.exec(url);
    const at = point(link?.[1] ?? read("latitude"), link?.[2] ?? read("longitude"));
    const lists = listsOf([list, ...(read("tags") ?? "").split(",")]);
    const words = [read("note"), read("comment")].map((value) => text(value, NOTES / 2));
    const notes = text(words.filter(Boolean).join("\n"), NOTES);
    if (at) found.place(at, name, text(read("address"), ADDRESS), notes, lists);
    else if (name) {
      // Two places can have one name; their links tell them apart.
      const address = text(url, URL_LENGTH);
      const id = key([name.toLowerCase(), address]);
      const twin = unplaced.get(id);
      const known = twin?.lists ?? [];
      unplaced.set(id, {
        name,
        ...(notes || twin?.notes ? { notes: notes ?? twin?.notes } : {}),
        lists: [...known, ...missingLists(known, lists)],
        ...(address ? { url: address } : {}),
      });
    } else found.skip();
  }
  if (!columns) throw new TypeError("This file has no list of places: it needs a URL column");
  return { ...found.result(), unplaced: [...unplaced.values()] };
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
function decode(value: string): string {
  return value.replace(
    /&(?:#(\d{1,7})|#x([\da-f]{1,6})|(amp|lt|gt|quot|apos));/gi,
    (whole, decimal?: string, hex?: string, name?: string) => {
      if (name) return ENTITIES[name.toLowerCase()] as string;
      const code = decimal ? Number(decimal) : Number.parseInt(hex as string, 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    },
  );
}
interface XmlHandlers {
  open(name: string, attributes: ReadonlyMap<string, string>): void;
  text(value: string): void;
  close(name: string): void;
}
const TAG =
  /<(\/?)([A-Za-z_][\w.-]*(?::[\w.-]+)?)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/y;
const local = (name: string) => name.slice(name.indexOf(":") + 1).toLowerCase();
/**
 * One forward pass over the XML that GPX and KML files use. It resolves no external or declared
 * entities: a document type declaration is refused.
 */
function readXml(source: string, handlers: XmlHandlers) {
  const broken = () => new TypeError("This file is not valid XML");
  const after = (terminator: string, from: number) => {
    const end = source.indexOf(terminator, from);
    if (end < 0) throw broken();
    return end;
  };
  const open: string[] = [];
  let at = 0;
  while (at < source.length) {
    const next = source.indexOf("<", at);
    const end = next < 0 ? source.length : next;
    if (end > at) handlers.text(decode(source.slice(at, end)));
    if (next < 0) break;
    if (source.startsWith("<!--", next)) at = after("-->", next) + 3;
    else if (source.startsWith("<![CDATA[", next)) {
      const close = after("]]>", next);
      handlers.text(source.slice(next + 9, close));
      at = close + 3;
    } else if (source.startsWith("<?", next)) at = after("?>", next) + 2;
    else {
      TAG.lastIndex = next;
      const tag = TAG.exec(source);
      if (!tag) throw broken();
      const [whole, closing, qualified, attributes, empty] = tag as unknown as string[];
      const name = local(qualified as string);
      if (closing) {
        if (open.pop() !== name) throw broken();
        handlers.close(name);
      } else {
        const values = new Map<string, string>();
        for (const [, label, quoted, single] of (attributes as string).matchAll(
          /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g,
        ))
          values.set(local(label as string), decode((quoted ?? single) as string));
        handlers.open(name, values);
        if (empty) handlers.close(name);
        else open.push(name);
      }
      at = next + (whole as string).length;
    }
  }
  if (open.length) throw broken();
}
/** Notes in KML are often HTML; keep the words. */
const plain = (value: string) => value.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
const FIELDS = new Set(["name", "desc", "cmt", "description", "address", "type", "coordinates"]);

/** GPX waypoints and timed tracks, or the point placemarks of a KML file. */
export function parseXmlPlaces(source: string): TimelineImport {
  const found = collector();
  let format: string | undefined;
  /** The waypoint, track or placemark being read; its fields are its direct children. */
  let item: { kind: string; depth: number; at?: Point | undefined; geometry?: string } | undefined;
  let fields = new Map<string, string>();
  let field: string | undefined;
  let depth = 0;
  let points = 0;
  let track: { at: Point; time?: Date }[] = [];
  let stamp: string | undefined;
  const finish = () => {
    if (item?.kind === "trk") {
      const timed = track.filter((entry) => entry.time);
      const first = timed[0];
      const last = timed.at(-1);
      if (!first?.time || !last?.time || last.time < first.time) return found.skip();
      let distance = 0;
      for (let index = 1; index < track.length; index++)
        distance += haversine(
          (track[index - 1] as { at: Point }).at,
          (track[index] as { at: Point }).at,
        );
      return found.journey({
        startTime: first.time,
        endTime: last.time,
        startLatitude: first.at[0],
        startLongitude: first.at[1],
        endLatitude: last.at[0],
        endLongitude: last.at[1],
        activityType: mode(fields.get("type")),
        distance,
        source: "manual",
      });
    }
    let at = item?.at;
    if (item?.kind === "placemark") {
      const [longitude, latitude] = (fields.get("coordinates") ?? "").trim().split(",");
      at = item.geometry === "point" ? point(latitude, longitude) : undefined;
    }
    const notes = fields.get("desc") ?? fields.get("description") ?? fields.get("cmt");
    found.place(
      at,
      text(fields.get("name")),
      text(fields.get("address"), ADDRESS),
      notes ? text(plain(notes), NOTES) : undefined,
    );
  };
  readXml(source, {
    open(name, attributes) {
      depth++;
      if (!format) {
        if (name !== "gpx" && name !== "kml")
          throw new TypeError("Choose a GPX or KML file, or a Google Timeline export");
        format = name;
        return;
      }
      if (!item) {
        if (name === (format === "gpx" ? "wpt" : "placemark") || name === "trk") {
          found.next();
          item = { kind: name, depth, at: point(attributes.get("lat"), attributes.get("lon")) };
          fields = new Map();
          track = [];
        }
        return;
      }
      if (name === "trkpt") {
        if (++points > IMPORT_LIMITS.points)
          throw new RangeError("This file has too many track points");
        const at = point(attributes.get("lat"), attributes.get("lon"));
        if (at) track.push({ at });
      } else if (name === "time") stamp = "";
      else if (name === "point" || name === "linestring" || name === "polygon")
        item.geometry ??= name;
      if (FIELDS.has(name) && (depth === item.depth + 1 || name === "coordinates")) field = name;
    },
    text(value) {
      if (stamp !== undefined) stamp += value;
      else if (field) fields.set(field, (fields.get(field) ?? "") + value);
    },
    close(name) {
      if (name === "time" && stamp !== undefined) {
        const time = instant(stamp.trim());
        const last = track.at(-1);
        if (time && last) last.time ??= time;
        stamp = undefined;
      } else if (name === field) field = undefined;
      if (item && depth === item.depth) {
        finish();
        item = undefined;
      }
      depth--;
    },
  });
  if (!format) throw new TypeError("This file is not valid XML");
  return found.result();
}
