// AUTHORED-BY Claude Fable 5.2
/**
 * Takeout `Records.json` (raw Location History points) → stays.
 *
 * The raw track is never stored. Points are read as a stream, reduced to stays by the rule
 * below, and only the stays are written, through the same `PlaceVisit` mapping as Semantic
 * Location History visits.
 *
 * Stay rule (deterministic, one pass, constant state per stay):
 * 1. A record is a usable point when it has numeric `latitudeE7`/`longitudeE7` inside
 *    ±90°/±180° and a time (`timestamp`, strict ISO 8601 with an offset, or the older
 *    `timestampMs`) from 2000 to 2099. Anything else is skipped and counted. A point earlier
 *    than the one before it is skipped and counted too: the rule needs time order, which
 *    Takeout provides.
 * 2. A usable point whose `accuracy` is above 100 m is dropped (not counted as skipped: it is
 *    a valid record that cannot place the device within the stay radius). A missing or
 *    non-numeric `accuracy` is treated as unknown and kept.
 * 3. A stay is a run of consecutive kept points, each within 150 m of the mean of the points
 *    already in the run and at most 60 minutes after the previous one. The first point that
 *    breaks either condition ends the run and starts the next.
 * 4. A run is written only when its last point is at least 15 minutes after its first.
 *
 * Why these numbers: the radius has to exceed the worst accepted fix error (100 m), or a
 * stationary phone would split its own stay; 150 m is still well under the distance covered
 * in 15 minutes of walking. The 60-minute gap stops a stay from spanning a period with no
 * data (phone off, no signal): nothing shows where the device was then. A stay is therefore
 * "the device stayed within about 150 m for at least 15 minutes"; it is not a named place and
 * may be a long queue. The position is the mean of the run, rounded to 4 decimals (about
 * 11 m), which does not overstate what fixes of 10–100 m accuracy support.
 *
 * Identifiers: a stay is `location/takeout/Records/<YYYY-MM>.ttl#stay-<start>`, where the
 * month and `<start>` are the UTC time of the run's first point. The first point of a run does
 * not move when the run grows, so re-importing the same export, or a later export that
 * continues the history, addresses the same stays (the last stay of the earlier export keeps
 * its id and gets its later end time). An export that begins later (history auto-delete) can
 * cut its first stay short, giving that one stay a new id; later stays line up again at the
 * next stay boundary.
 */
import { DataFactory, Store } from "n3";
import type { FileImportContext } from "../core/file-import.js";
import type { NormalisedDoc } from "../core/types.js";
import { SCHEMA } from "../core/vocab.js";
import { placeVisit } from "./products.js";
import { JsonArrayScanner, type JsonMember } from "./records-scanner.js";
import type { EntrySink } from "./zip-reader.js";

export const STAY_RADIUS_METRES = 150;
export const STAY_MIN_MS = 15 * 60_000;
export const STAY_MAX_GAP_MS = 60 * 60_000;
export const MAX_ACCURACY_METRES = 100;
/** Streamed, so not bound by the 64 MiB whole-entry cap; the 16 GiB run cap still applies. */
export const MAX_RAW_LOCATION_BYTES = 2 * 1024 * 1024 * 1024;
export const MAX_RAW_LOCATION_RECORDS = 10_000_000;
/** Imported semantic visits retained (two numbers each) to compare with derived stays. */
export const MAX_SEMANTIC_VISITS = 1_000_000;
const MIN_TIME = Date.UTC(2000, 0, 1);
const MAX_TIME = Date.UTC(2100, 0, 1);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
const KEYS = new Set(["latitudeE7", "longitudeE7", "timestamp", "timestampMs", "accuracy"]);
export const STAY_DESCRIPTION = "Stay derived from Location History raw points";

export interface Stay {
  /** Epoch milliseconds of the first and last point. */
  readonly start: number;
  readonly end: number;
  readonly latitude: number;
  readonly longitude: number;
}

interface Point {
  readonly latitude: number;
  readonly longitude: number;
  readonly time: number;
  readonly poor: boolean;
}

function pointTime(member: JsonMember): number {
  const { timestamp, timestampMs } = member;
  if (typeof timestamp === "string")
    return ISO.test(timestamp) ? Date.parse(timestamp) : Number.NaN;
  if (typeof timestampMs === "string")
    return /^\d{1,16}$/.test(timestampMs) ? Number(timestampMs) : Number.NaN;
  return typeof timestampMs === "number" ? timestampMs : Number.NaN;
}

/** `undefined` for a record that cannot be used: wrong types, out of range, bad time. */
export function recordPoint(member: JsonMember | undefined): Point | undefined {
  if (!member) return undefined;
  const { latitudeE7, longitudeE7, accuracy } = member;
  if (typeof latitudeE7 !== "number" || typeof longitudeE7 !== "number") return undefined;
  const latitude = latitudeE7 / 1e7;
  const longitude = longitudeE7 / 1e7;
  const time = pointTime(member);
  // NaN fails every comparison, so an unparseable time or coordinate is rejected here.
  if (
    !(Math.abs(latitude) <= 90) ||
    !(Math.abs(longitude) <= 180) ||
    !Number.isInteger(time) ||
    time < MIN_TIME ||
    time >= MAX_TIME
  )
    return undefined;
  return {
    latitude,
    longitude,
    time,
    poor: typeof accuracy === "number" && accuracy > MAX_ACCURACY_METRES,
  };
}

const RADIANS = Math.PI / 180;
/** Great-circle distance in metres (haversine, mean Earth radius). */
export function metresBetween(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const lat = (bLat - aLat) * RADIANS;
  const lng = (bLng - aLng) * RADIANS;
  const h =
    Math.sin(lat / 2) ** 2 +
    Math.cos(aLat * RADIANS) * Math.cos(bLat * RADIANS) * Math.sin(lng / 2) ** 2;
  return 2 * 6_371_008.8 * Math.asin(Math.min(1, Math.sqrt(h)));
}
/** Into [-180, 180): keeps a run that straddles the antimeridian in one frame. */
const wrap = (degrees: number) => ((((degrees + 180) % 360) + 360) % 360) - 180;
// `+ 0` turns -0 into 0 so a literal never reads "-0".
const round4 = (value: number) => Math.round(value * 1e4) / 1e4 + 0;

/** Rule steps 3 and 4. Feed kept points in time order; each call may close one stay. */
export class StayDeriver {
  private count = 0;
  private first = 0;
  private last = 0;
  private origin = 0;
  private latitudes = 0;
  private offsets = 0;

  add(latitude: number, longitude: number, time: number): Stay | undefined {
    if (this.count) {
      const offset = wrap(longitude - this.origin);
      if (
        time - this.last <= STAY_MAX_GAP_MS &&
        metresBetween(
          this.latitudes / this.count,
          this.origin + this.offsets / this.count,
          latitude,
          this.origin + offset,
        ) <= STAY_RADIUS_METRES
      ) {
        this.count++;
        this.last = time;
        this.latitudes += latitude;
        this.offsets += offset;
        return undefined;
      }
    }
    const closed = this.end();
    this.count = 1;
    this.first = time;
    this.last = time;
    this.origin = longitude;
    this.latitudes = latitude;
    this.offsets = 0;
    return closed;
  }

  /** Close the open run, if it qualifies. */
  end(): Stay | undefined {
    const count = this.count;
    this.count = 0;
    if (!count || this.last - this.first < STAY_MIN_MS) return undefined;
    return {
      start: this.first,
      end: this.last,
      latitude: round4(this.latitudes / count),
      longitude: round4(wrap(this.origin + this.offsets / count)),
    };
  }
}

export interface RecordsResult {
  /** In start order; at most `maxStays`. */
  readonly stays: readonly Stay[];
  /** Unusable or out-of-order records, records past the cap and stays past the cap. */
  readonly skipped: number;
}

/**
 * Stream one `Records.json` entry. Nothing is handed on until the ZIP reader has verified the
 * entry's size and CRC (`final`), so a truncated or corrupt file imports nothing: `complete`
 * then receives `undefined`. Memory is the scanner's fixed state plus the stays found so far.
 */
export function recordsSink(
  limits: { readonly maxStays: number; readonly maxRecords: number },
  complete: (result: RecordsResult | undefined) => Promise<void>,
): EntrySink {
  const stays: Stay[] = [];
  const deriver = new StayDeriver();
  let failed = false;
  let records = 0;
  let skipped = 0;
  let last = Number.NEGATIVE_INFINITY;
  const keep = (stay: Stay | undefined) => {
    if (!stay) return;
    if (stays.length >= limits.maxStays) skipped++;
    else stays.push(stay);
  };
  const scanner = new JsonArrayScanner("locations", KEYS, (member) => {
    const point = records++ < limits.maxRecords ? recordPoint(member) : undefined;
    if (!point || point.time < last) {
      skipped++;
      return;
    }
    last = point.time;
    if (!point.poor) keep(deriver.add(point.latitude, point.longitude, point.time));
  });
  return {
    async push(bytes, final) {
      if (!failed)
        try {
          scanner.push(bytes);
          if (final) scanner.end();
        } catch {
          // The scanner only throws its fixed grammar and limit errors.
          failed = true;
          stays.length = 0;
        }
      if (!final) return;
      if (failed) {
        await complete(undefined);
        return;
      }
      keep(deriver.end());
      await complete({ stays, skipped });
    },
  };
}

/** Sorted, disjoint union of `[start, end]` pairs given as a flat array. */
function union(pairs: readonly number[]): number[] {
  const order = Array.from({ length: pairs.length / 2 }, (_, i) => i * 2).sort(
    (a, b) => (pairs[a] as number) - (pairs[b] as number),
  );
  const merged: number[] = [];
  for (const i of order) {
    const start = pairs[i] as number;
    const end = pairs[i + 1] as number;
    const top = merged.length - 1;
    if (top > 0 && start <= (merged[top] as number))
      merged[top] = Math.max(merged[top] as number, end);
    else merged.push(start, end);
  }
  return merged;
}

const two = (value: number) => String(value).padStart(2, "0");

/**
 * One document per UTC month of stay starts, in order, built lazily (one month in memory).
 * A stay that overlaps an imported semantic visit in time (`start < visitEnd` and
 * `visitStart < end`) is left out: the semantic visit is Google's own, named account of the
 * same period. A month whose stays are all left out still yields its (empty) document, so
 * reconciliation removes stays an earlier import derived for it.
 */
export function* stayDocuments(
  stays: readonly Stay[],
  semanticVisits: readonly number[],
  ctx: Pick<FileImportContext, "resolve">,
): Generator<NormalisedDoc> {
  const visits = union(semanticVisits);
  let visit = 0;
  let month = "";
  let slug = "";
  let dataset = new Store();
  const doc = (): NormalisedDoc => ({
    slug,
    category: "mobility",
    forClass: `${SCHEMA}Place`,
    dataset,
  });
  for (const stay of stays) {
    const start = new Date(stay.start);
    const next = `${start.getUTCFullYear()}-${two(start.getUTCMonth() + 1)}`;
    if (next !== month) {
      if (month) yield doc();
      month = next;
      slug = `location/takeout/Records/${month}.ttl`;
      dataset = new Store();
    }
    while (visit < visits.length && (visits[visit + 1] as number) <= stay.start) visit += 2;
    if (visit < visits.length && (visits[visit] as number) < stay.end) continue;
    placeVisit(
      `${ctx.resolve(slug)}#stay-${start.toISOString().replace(/[-:.]/g, "")}`,
      dataset,
      DataFactory,
      {
        description: STAY_DESCRIPTION,
        latitude: stay.latitude,
        longitude: stay.longitude,
        start,
        end: new Date(stay.end),
      },
    );
  }
  if (month) yield doc();
}
