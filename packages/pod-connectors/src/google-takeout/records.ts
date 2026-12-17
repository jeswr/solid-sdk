// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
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
 *    `timestampMs`) from 2000 to 2099. A time that is not a real calendar time
 *    (`2026-02-30`, `T24:00:00`) is not usable. Anything else is skipped and counted.
 *    Points are grouped by device (`deviceTag`, else `deviceId`, else one unnamed device) and
 *    each device is reduced on its own. Within a device Takeout provides time order. Hold
 *    back two points so a pair of future clock readings cannot discard the rest of the file.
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
 * cut its first stay short; the importer then continues the stored stay it falls inside
 * (`adoptStoredEdges`). Ids carry no device. Resolve simultaneous starts by duration and
 * coordinates, counting the others as skipped.
 *
 * Coverage: a pair of bad timestamps at either end must not widen the deletion window.
 * Intersect the trimmed device windows and the months each device actually observed.
 * A known start or a uniquely matched cut can also be reconciled at the edges.
 */
import type { DatasetCore } from "@rdfjs/types";
import { Container } from "@solid/object";
import { DataFactory, Store } from "n3";
import type { FileImportContext } from "../core/file-import.js";
import type { NormalisedDoc } from "../core/types.js";
import { SCHEMA } from "../core/vocab.js";
import { placeVisit } from "./products.js";
import { JsonArrayScanner, type JsonMember } from "./records-scanner.js";
import { PlaceVisit } from "./vocab.js";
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
/** Devices reduced separately in one file; records of any further device are skipped. */
export const MAX_RAW_LOCATION_DEVICES = 64;
const ISO = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
const KEYS = new Set([
  "latitudeE7",
  "longitudeE7",
  "timestamp",
  "timestampMs",
  "accuracy",
  "deviceTag",
  "deviceId",
]);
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
  if (typeof timestamp === "string") {
    const match = ISO.exec(timestamp);
    if (!match) return Number.NaN;
    // `Date.parse` rolls 30 February and 24:00 forward; a real time survives this round trip.
    const day = Number(match[3]);
    const hour = Number(match[4]);
    const check = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, day, hour));
    return check.getUTCDate() === day && check.getUTCHours() === hour
      ? Date.parse(timestamp)
      : Number.NaN;
  }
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
  /** In start order, one per start time; at most `maxStays`. */
  readonly stays: readonly Stay[];
  /**
   * Unusable or out-of-order records, records past the record or device cap, stays past the
   * cap and stays dropped because another device's stay starts in the same millisecond.
   */
  readonly skipped: number;
  /** Intersection of all devices' third through third-last kept fixes. */
  readonly window: readonly [first: number, last: number];
  /** Last covered millisecond per observed month, including contiguous months only. */
  readonly coveredUntil?: ReadonlyMap<string, number>;
  /** Stays beginning at one of their device's first three kept fixes. */
  readonly heads: readonly Stay[];
  /** Stays still open or closed by one of their device's last two kept fixes. */
  readonly tails: readonly Stay[];
}

interface Device {
  readonly deriver: StayDeriver;
  last: number;
  readonly held: Point[];
  earlier?: Point;
  readonly first: number[];
  readonly recent: number[];
  readonly closed: (Stay | undefined)[];
  /** At most 1,200 entries under the fixed point date limits. */
  readonly months: Set<number>;
  nextMonth: number;
}

/** The device never leaves this module: it only separates the tracks. */
function deviceKey(member: JsonMember): string {
  const tag = member.deviceTag ?? member.deviceId;
  return typeof tag === "number" || typeof tag === "string" ? `${typeof tag}:${tag}` : "";
}

/**
 * Stream one `Records.json` entry. Nothing is handed on until the ZIP reader has verified the
 * entry's size and CRC (`final`), so a truncated or corrupt file imports nothing: `complete`
 * then receives `undefined`. Memory is the scanner's fixed state, a fixed state for each of
 * at most `MAX_RAW_LOCATION_DEVICES` devices, and the stays found so far.
 */
export function recordsSink(
  limits: { readonly maxStays: number; readonly maxRecords: number },
  complete: (result: RecordsResult | undefined) => Promise<void>,
): EntrySink {
  const stays: Stay[] = [];
  const heads = new Set<Stay>();
  const tails = new Set<Stay>();
  const devices = new Map<string, Device>();
  let failed = false;
  let records = 0;
  let skipped = 0;
  const keep = (stay: Stay | undefined, device: Device) => {
    if (!stay) return;
    if (stays.length >= limits.maxStays) {
      skipped++;
      return;
    }
    stays.push(stay);
    if (device.first.includes(stay.start)) heads.add(stay);
    return stay;
  };
  const accept = (device: Device, point: Point) => {
    device.last = point.time;
    if (point.poor) return;
    if (point.time >= device.nextMonth) {
      const date = new Date(point.time);
      device.months.add(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
      device.nextMonth = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
    }
    if (device.first.length < 3) device.first.push(point.time);
    device.recent.push(point.time);
    if (device.recent.length > 3) device.recent.shift();
    const stay = device.deriver.add(point.latitude, point.longitude, point.time);
    device.closed.push(keep(stay, device));
    if (device.closed.length > 2) device.closed.shift();
  };
  const deviceFor = (key: string): Device | undefined => {
    let device = devices.get(key);
    if (!device && devices.size < MAX_RAW_LOCATION_DEVICES) {
      device = {
        deriver: new StayDeriver(),
        last: Number.NEGATIVE_INFINITY,
        held: [],
        first: [],
        recent: [],
        closed: [],
        months: new Set(),
        nextMonth: 0,
      };
      devices.set(key, device);
    }
    return device;
  };
  const scanner = new JsonArrayScanner("locations", KEYS, (member) => {
    const point = records++ < limits.maxRecords ? recordPoint(member) : undefined;
    const device = point && deviceFor(deviceKey(member as JsonMember));
    // Earlier than a point already accepted: this record alone is out of order.
    if (!point || !device || point.time < device.last) {
      skipped++;
      return;
    }
    const held = device.held;
    // A fix before both pending points may be one early outlier or the first good
    // fix after two future outliers. Wait for the next point to disambiguate.
    if (device.earlier) {
      if (device.earlier.time <= point.time && point.time < (held[0] as Point).time) {
        held.length = 0;
        held.push(device.earlier);
        skipped += 2;
      } else skipped++;
      device.earlier = undefined;
    }
    if (held.length === 2 && point.time < (held[0] as Point).time) {
      device.earlier = point;
      return;
    }
    if (held.length && point.time < (held[held.length - 1] as Point).time) {
      held.pop();
      skipped++;
    }
    held.push(point);
    if (held.length > 2) accept(device, held.shift() as Point);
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
      let first = Number.NEGATIVE_INFINITY;
      let last = Number.POSITIVE_INFINITY;
      let months: Set<number> | undefined;
      for (const device of devices.values()) {
        if (device.earlier) skipped++;
        for (const point of device.held) accept(device, point);
        for (const stay of [...device.closed, keep(device.deriver.end(), device)])
          if (stay) tails.add(stay);
        first = Math.max(first, device.first[2] ?? Number.POSITIVE_INFINITY);
        last = Math.min(last, device.recent[0] ?? Number.NEGATIVE_INFINITY);
        if (!months) months = device.months;
        else for (const slug of months) if (!device.months.has(slug)) months.delete(slug);
      }
      const window: RecordsResult["window"] =
        devices.size && first <= last
          ? [first, last]
          : [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
      // Months are inserted chronologically. A missing month interrupts coverage even
      // when the stored stay began in a month the export did observe.
      const coveredUntil = new Map<string, number>();
      let following: number | undefined;
      let until = last;
      for (const start of [...(months ?? [])].reverse()) {
        const date = new Date(start);
        const end = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
        if (following !== end) until = Math.min(end - 1, last);
        if (start <= last && first <= until) coveredUntil.set(staySlug(start), until);
        following = start;
      }
      // Give equal-duration ties the same winner even when the device blocks are reversed.
      stays.sort(
        (a, b) =>
          a.start - b.start ||
          b.end - a.end ||
          a.latitude - b.latitude ||
          a.longitude - b.longitude,
      );
      const unique = stays.filter((stay, i) => stay.start !== stays[i - 1]?.start);
      skipped += stays.length - unique.length;
      await complete({
        stays: unique,
        skipped,
        window,
        coveredUntil,
        heads: unique.filter((stay) => heads.has(stay)),
        tails: unique.filter((stay) => tails.has(stay)),
      });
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
const STAY_ROOT = "location/takeout/Records/";
/** The document of the UTC month `months` after the month of `time`. */
export const staySlug = (time: number, months = 0) => {
  const date = new Date(time);
  const month = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1));
  return `${STAY_ROOT}${month.getUTCFullYear()}-${two(month.getUTCMonth() + 1)}.ttl`;
};

/**
 * The stays one stored month document holds, by subject. A `#stay-` subject that cannot be
 * read as a stay (edited by hand, another writer) maps to `undefined`.
 */
export function storedStays(
  existing: DatasetCore,
  document: string,
): Map<string, Stay | undefined> {
  const prefix = `${document}#stay-`;
  const found = new Map<string, Stay | undefined>();
  for (const { subject } of existing) {
    if (subject.termType !== "NamedNode" || !subject.value.startsWith(prefix)) continue;
    if (found.has(subject.value)) continue;
    let stay: Stay | undefined;
    try {
      const [start, end, latitude, longitude] = new PlaceVisit(
        subject.value,
        existing,
        DataFactory,
      ).stored();
      if ([start, end, latitude, longitude].every(Number.isFinite))
        stay = { start, end, latitude, longitude };
    } catch {
      // A missing or malformed value: not a stay this module can reason about.
    }
    found.set(subject.value, stay);
  }
  return found;
}

/**
 * Subjects of stored stays this file must not remove: every `#stay-` subject except a
 * readable stay that lies wholly inside the file's window or starts when a stay this file
 * derived starts (`derived`: the file accounts for that id even at its edges, for example
 * when it leaves the stay out for a semantic visit). Any other stay that starts before the
 * window or ends after it is outside what the file can speak for.
 */
export function staysToKeep(
  existing: DatasetCore,
  document: string,
  window: readonly [first: number, last: number],
  derived: ReadonlySet<number> = new Set(),
  retired?: ReadonlyMap<number, Stay>,
): string[] {
  const keep: string[] = [];
  for (const [subject, stay] of storedStays(existing, document)) {
    if (!stay) {
      keep.push(subject);
      continue;
    }
    // A replacement may be in another month. Only retire the suffix actually read before
    // the merge, never a concurrent extension or correction.
    const old = retired?.get(stay.start);
    if (
      old
        ? old.end !== stay.end || old.latitude !== stay.latitude || old.longitude !== stay.longitude
        : !derived.has(stay.start) && (stay.start < window[0] || stay.end > window[1])
    )
      keep.push(subject);
  }
  return keep;
}

/**
 * A stay can span any number of months. Inspect only direct, canonical month children of
 * this container, plus the adjacent documents for writers that don't return listings.
 * The point date range bounds this set even for an untrusted listing.
 */
async function edgeMonths(
  heads: readonly Stay[],
  tails: readonly Stay[],
  ctx: Pick<FileImportContext, "resolve" | "releaseRead">,
  read: (slug: string) => Promise<DatasetCore | undefined>,
): Promise<Set<string>> {
  const slugs = new Set<string>();
  for (const head of heads) {
    slugs.add(staySlug(head.start));
    slugs.add(staySlug(head.start, -1));
  }
  for (const tail of tails) slugs.add(staySlug(tail.start));
  if (!slugs.size) return slugs;
  const base = ctx.resolve(STAY_ROOT);
  const listing = await read(STAY_ROOT);
  ctx.releaseRead?.(STAY_ROOT);
  if (listing) {
    const latest = staySlug(Math.max(...heads.map((h) => h.start), ...tails.map((t) => t.end)));
    for (const child of new Container(base, listing, DataFactory).contains) {
      const name = child.value.slice(base.length);
      if (!child.value.startsWith(base) || !/^20\d{2}-(?:0[1-9]|1[0-2])\.ttl$/.test(name)) continue;
      if (STAY_ROOT + name <= latest) slugs.add(STAY_ROOT + name);
    }
  }
  return slugs;
}

/**
 * Match cuts in either import order. Each edge and each stored stay must have exactly
 * one partner. Identifiers carried by the file itself never belong to another device's
 * cut. Keep only one candidate (or an ambiguity marker) per edge while scanning.
 */
export async function adoptStoredEdges(
  result: Pick<RecordsResult, "stays" | "heads" | "tails" | "window">,
  ctx: Pick<FileImportContext, "resolve" | "releaseRead">,
  read: (slug: string) => Promise<DatasetCore | undefined>,
  retired?: Map<number, Stay>,
): Promise<Stay[]> {
  const { heads, tails, stays, window } = result;
  const own = new Set(stays.map((stay) => stay.start));
  const exact = new Set<number>();
  const same = new Map<number, Stay>();
  const candidates = new Map<Stay, Stay | null>();
  for (const slug of await edgeMonths(heads, tails, ctx, read)) {
    const existing = await read(slug);
    let used = false;
    if (existing)
      for (const old of storedStays(existing, ctx.resolve(slug)).values()) {
        if (!old || staySlug(old.start) !== slug) continue;
        if (own.has(old.start)) {
          exact.add(old.start);
          if (tails.some((tail) => tail.start === old.start && tail.end < old.end)) {
            same.set(old.start, old);
            used = true;
          }
          continue;
        }
        const near = (stay: Stay) =>
          metresBetween(old.latitude, old.longitude, stay.latitude, stay.longitude) <=
          STAY_RADIUS_METRES;
        const matches = heads.filter(
          (head) =>
            old.start < window[0] && old.start < head.start && head.start <= old.end && near(head),
        );
        // An older export can supply the missing prefix of a suffix stored by a newer export.
        // Only join when the caller can reconcile that superseded identifier after the merge.
        if (retired)
          for (const tail of tails)
            if (
              tail.start < old.start &&
              old.start <= tail.end &&
              tail.end <= old.end &&
              near(tail)
            )
              matches.push(tail);
        for (const edge of matches) {
          const unique = matches.length === 1 && !candidates.has(edge);
          candidates.set(edge, unique ? old : null);
          if (unique && old.start < edge.start) used = true;
        }
      }
    // Retain conditional writes for adopted data. Don't cache the whole history.
    if (!used) ctx.releaseRead?.(slug);
  }
  const adopted = stays.map((stay) => {
    const longer = same.get(stay.start);
    const match = candidates.get(stay);
    // An exact start is stronger evidence than a spatial match with a second device.
    if (!match || exact.has(stay.start)) return longer ?? stay;
    if (match.start < stay.start) return { ...match, end: Math.max(match.end, stay.end) };
    retired?.set(match.start, match);
    return { ...stay, end: Math.max(match.end, longer?.end ?? stay.end) };
  });
  return adopted.sort((a, b) => a.start - b.start);
}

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
  months?: Iterable<string>,
): Generator<NormalisedDoc> {
  const empty = new Set(months);
  const visits = union(semanticVisits);
  let visit = 0;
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
    const next = staySlug(stay.start);
    if (next !== slug) {
      if (slug) yield doc();
      slug = next;
      empty.delete(slug);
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
  if (slug) yield doc();
  // No stay starts here, but a complete export may still account for earlier stays.
  for (slug of empty) {
    dataset = new Store();
    yield doc();
  }
}
