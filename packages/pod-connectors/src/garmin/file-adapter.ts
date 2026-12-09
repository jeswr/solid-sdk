// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Fable 5.2 (GPX header fallback)
/**
 * Garmin Connect → Health + Mobility (file import).
 *
 * Garmin is Tier B for OAuth (partner-program gated — see `adapter.ts`), but
 * users can already export their own data, so this file adapter complements
 * the OAuth path under the same catalog id — the connect page shows both. Two
 * legacy activity export shapes remain supported alongside the full account ZIP:
 *
 * 1. **Activities.csv** — Garmin Connect → Activities
 *    (connect.garmin.com/modern/activities) → "Export CSV". One summary row
 *    per activity: `Activity Type, Date, Favorite, Title, Distance, Calories,
 *    Time, …` (~35–50 columns; we read the stable leading ones). Note Garmin
 *    only exports the rows currently loaded in the list — scroll to the end
 *    first for full history.
 * 2. **A single GPX or TCX file** — the per-activity export on an activity
 *    page. TCX carries summary laps (time/distance/calories); GPX carries only
 *    the track, so we derive distance (haversine over trackpoints) and
 *    duration (first→last point time) and never invent calories.
 *
 * The recommended full account ZIP is detected by its entries and imported by
 * archive.ts, reusing Takeout's streaming ZIP validation and the bounded JSON reader.
 *
 * Normalisation follows the catalog's vocabulary map (Strava precedent):
 * runs/workouts → `schema:ExerciseAction` (Health); rides/commutes →
 * `schema:TravelAction` (Mobility). Distance/duration/date/calories go through
 * the typed vocab classes — never hand-built triples. The CSV's `Distance`
 * column is in the account's display unit, which the file does not state, so
 * we keep the bare value rather than invent a unit.
 */
import { DataFactory, Store } from "n3";
import { parseCsv } from "../core/csv.js";
import { isoDurationFromSeconds } from "../core/duration.js";
import type {
  FileImportAdapter,
  FileImportContext,
  FileImportOutcome,
  ImportFile,
} from "../core/file-import.js";
import { decodeXmlEntities, extractBlocks, firstTagText } from "../core/mini-xml.js";
import { recordFragment } from "../core/slug.js";
import type { IntegrationMetadata } from "../core/types.js";
import { type ActionThing, CLASSES, ExerciseAction, TravelAction } from "../core/vocab.js";
import { isTravelActivity } from "./activity-kind.js";
import {
  GARMIN_ARCHIVE_LIMITS,
  type GarminArchiveLimits,
  garminInput,
  importGarminArchive,
} from "./archive.js";
import { vocabMap } from "./vocab-map.js";

const ID = "garmin";

const metadata: IntegrationMetadata = {
  id: ID,
  name: "Garmin",
  tier: "B", // the catalog entry is Tier B; this is its export-file path
  authKind: "export-file",
  scopes: [],
  categories: ["health", "mobility"],
  whatYouGet:
    "Your full Garmin export: activities, daily health summaries, sleep, overnight HRV and VO₂max. Workouts go into Health; rides and commutes into Mobility. Unsupported files and metrics are reported.",
  requirements: [],
};

/** Hosts may lower archive limits; defaults are hard ceilings for untrusted inputs. */
export function createGarminFileAdapter(
  options: Partial<GarminArchiveLimits> = {},
): FileImportAdapter {
  const limits = { ...GARMIN_ARCHIVE_LIMITS, ...options };
  for (const key of Object.keys(GARMIN_ARCHIVE_LIMITS) as (keyof GarminArchiveLimits)[]) {
    if (
      !Number.isSafeInteger(limits[key]) ||
      limits[key] < 1 ||
      limits[key] > GARMIN_ARCHIVE_LIMITS[key]
    )
      throw new RangeError(`Invalid Garmin archive limit: ${key}`);
  }
  return {
    vocabMap,
    metadata,
    streaming: true,
    accept:
      ".zip,application/zip,.csv,.gpx,.tcx,text/csv,application/gpx+xml,application/vnd.garmin.tcx+xml",
    fileHint:
      'Recommended: Garmin Account → Data Management → "Export Your Data" and select the full downloaded ZIP; no need to unzip. Garmin Connect → Activities → "Export CSV" (load all rows first), or a single activity exported as GPX or TCX, also work. Nested FIT archives are handled by the activity-files adapter.',
    exportUrl: "https://www.garmin.com/account/datamanagement/",

    async importFile(file: ImportFile, ctx: FileImportContext): Promise<void | FileImportOutcome> {
      ctx.progress({ label: "Reading your Garmin export…", done: 0, total: 2 });
      const input = await garminInput(file, ctx.signal);
      if (input.zip) return importGarminArchive(file, ctx, limits);
      const text = input.text;

      const exercises = new Store();
      const journeys = new Store();
      const exDoc = ctx.resolve(EXERCISE_SLUG);
      const travelDoc = ctx.resolve(TRAVEL_SLUG);
      const sink: ActivitySink = { exercises, journeys, exDoc, travelDoc };

      const kind = detectShape(file.name, text);
      if (kind === "csv") parseActivitiesCsv(text, ctx.maxRows, sink);
      else if (kind === "gpx") parseGpx(text, ctx.maxRows, sink);
      else if (kind === "tcx") parseTcx(text, ctx.maxRows, sink);
      // Unknown shape writes nothing; the runner reports "nothing importable".

      ctx.progress({ label: "Saving to your pod…", done: 1, total: 2 });
      if (exercises.size > 0) {
        await ctx.write({
          slug: EXERCISE_SLUG,
          category: "health",
          forClass: CLASSES.ExerciseAction,
          dataset: exercises,
        });
      }
      if (journeys.size > 0) {
        await ctx.write({
          slug: TRAVEL_SLUG,
          category: "mobility",
          forClass: CLASSES.TravelAction,
          dataset: journeys,
        });
      }
      ctx.progress({ label: "Done", done: 2, total: 2 });
    },
  };
}

export const garminFileAdapter = createGarminFileAdapter();

/** Same doc slugs as the OAuth adapter: one Garmin container, either path. */
const EXERCISE_SLUG = "health/activities.ttl";
const TRAVEL_SLUG = "mobility/journeys.ttl";

interface ActivitySink {
  exercises: Store;
  journeys: Store;
  exDoc: string;
  travelDoc: string;
}

/** One normalised activity, whichever file shape it came from. */
interface Activity {
  name: string;
  type: string;
  start?: Date;
  /** ISO-8601 duration. */
  duration?: string;
  /** Human distance text ("5.43 km") or the bare CSV value (unit unstated). */
  distance?: string;
  /** Human energy text ("345 kcal"). */
  calories?: string;
}

/** Sniff which Garmin export shape this is (extension first, content second). */
export function detectShape(name: string, text: string): "csv" | "gpx" | "tcx" | "unknown" {
  const lower = name.toLowerCase();
  if (lower.endsWith(".csv")) return "csv";
  if (lower.endsWith(".gpx")) return "gpx";
  if (lower.endsWith(".tcx")) return "tcx";
  const head = text.slice(0, 2048).replace(/^\uFEFF/, "");
  if (/<(?:[A-Za-z_][\w.-]{0,63}:)?gpx[\s>]/i.test(head)) return "gpx";
  if (/<TrainingCenterDatabase[\s>]/i.test(head)) return "tcx";
  if (/^["']?Activity Type["']?\s*,/i.test(head)) return "csv";
  return "unknown";
}

export { isTravelActivity } from "./activity-kind.js";

/** Write one activity into the right store as the right typed class. */
function addActivity(a: Activity, sink: ActivitySink): void {
  const key = `${a.name}|${a.type}|${a.start?.toISOString() ?? ""}`;
  const frag = recordFragment(a.name, key);
  const travel = isTravelActivity(a.type);
  const action: ActionThing = travel
    ? new TravelAction(`${sink.travelDoc}#journey-${frag}`, sink.journeys, DataFactory).mark()
    : new ExerciseAction(`${sink.exDoc}#activity-${frag}`, sink.exercises, DataFactory).mark();
  action.name = a.name;
  if (a.start) action.startTime = a.start;
  if (a.duration) action.duration = a.duration;
  if (a.distance) action.distance = a.distance;
  if (a.calories) action.calories = a.calories;
  if (!travel && action instanceof ExerciseAction && a.type) {
    action.exerciseType = a.type;
  }
}

// ---------------------------------------------------------------------------
// Shape 1: Activities.csv ("Export CSV" on the activities list)
// ---------------------------------------------------------------------------

function parseActivitiesCsv(text: string, maxRows: number, sink: ActivitySink): void {
  const { rows } = parseCsv(text);
  let count = 0;
  for (const row of rows) {
    if (count >= maxRows) break;
    const type = (row["Activity Type"] ?? "").trim();
    const title = (row.Title ?? "").trim();
    if (!type && !title) continue; // not an activity row
    addActivity(
      {
        name: title || type || "Activity",
        type,
        start: parseGarminCsvDate(row.Date ?? ""),
        duration: parseClockDuration(row.Time ?? ""),
        // Garmin emits Distance in the account's display unit and the CSV
        // does not say which — keep the bare number, never invent a unit.
        distance: cleanNumber(row.Distance ?? ""),
        calories: formatCalories(row.Calories ?? ""),
      },
      sink,
    );
    count++;
  }
}

/** Garmin's `YYYY-MM-DD HH:MM:SS` (no offset stated — treat as UTC, the Fitbit precedent). */
export function parseGarminCsvDate(raw: string): Date | undefined {
  const m = raw.trim().match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return undefined;
  const [, y, mo, d, h, mi, s] = m;
  const date = new Date(`${y}-${mo}-${d}T${h}:${mi}:${s ?? "00"}Z`);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

/** `hh:mm:ss(.f)` or `mm:ss` clock time → ISO-8601 duration; junk → undefined. */
export function parseClockDuration(raw: string): string | undefined {
  const m = raw.trim().match(/^(\d{1,3}):(\d{2})(?::(\d{2}))?(?:\.\d+)?$/);
  if (!m) return undefined;
  const [, a, b, c] = m;
  const seconds =
    c !== undefined ? Number(a) * 3600 + Number(b) * 60 + Number(c) : Number(a) * 60 + Number(b);
  return isoDurationFromSeconds(seconds);
}

/** A strictly numeric cell (allowing `1,234.5`) → normalised text; else undefined. */
export function cleanNumber(raw: string): string | undefined {
  const t = raw.trim();
  if (!/^\d{1,3}(?:,\d{3})*(?:\.\d+)?$|^\d+(?:\.\d+)?$/.test(t)) return undefined;
  const n = Number.parseFloat(t.replace(/,/g, ""));
  if (!Number.isFinite(n) || n <= 0) return undefined;
  return String(n);
}

function formatCalories(raw: string): string | undefined {
  const n = cleanNumber(raw);
  return n === undefined ? undefined : `${n} kcal`;
}

// ---------------------------------------------------------------------------
// Shape 2a: a single-activity GPX export (track only — no summary fields)
// ---------------------------------------------------------------------------

/**
 * Element paths (outermost first) under which a `<time>` is the file's own time. Names are
 * GPX names: the root's namespace prefix, when it has one, is dropped (see `gpxName`).
 */
const HEADER_TIME_PARENTS = new Set(["", "gpx", "gpx/metadata", "metadata"]);
/**
 * Open elements the header scan follows. A header time sits at depth 1 or 2 and real headers
 * nest a few levels below that (`metadata/author/link/text`); the bound keeps the scan's
 * memory constant however deep a (hostile) file nests.
 */
export const MAX_GPX_HEADER_DEPTH = 32;
/** A start or end tag's name at the scan position: optional prefix, then the local name. */
const TAG_NAME = /<(\/?)((?:[A-Za-z_][\w.-]*:)?([A-Za-z_][\w.-]*))/y;
const QUOTE = 34;
const APOSTROPHE = 39;

/** Offset just past the next `close` at or after `from`, or the file length when there is none. */
function after(xml: string, close: string, from: number): number {
  const end = xml.indexOf(close, from);
  return end < 0 ? xml.length : end + close.length;
}

/**
 * Offset just past the `>` that ends the tag or declaration scanned from `from`. A `>` inside
 * a quoted value does not end it; in a declaration (DOCTYPE) neither does one inside the
 * `[...]` internal subset or a comment there. -1 when it never ends.
 */
function markupClose(xml: string, from: number, declaration: boolean): number {
  let quote = 0;
  let depth = 0;
  for (let i = from; i < xml.length; i++) {
    const c = xml.charCodeAt(i);
    if (quote) {
      if (c === quote) quote = 0;
    } else if (c === QUOTE || c === APOSTROPHE) quote = c;
    else if (c === 62 /* > */) {
      if (depth <= 0) return i + 1;
    } else if (!declaration) continue;
    else if (c === 91 /* [ */) depth++;
    else if (c === 93 /* ] */) depth--;
    else if (c === 60 /* < */ && xml.startsWith("<!--", i)) i = after(xml, "-->", i + 4) - 1;
  }
  return -1;
}
/** As `markupClose`, but the file length when the markup never ends. */
function markupEnd(xml: string, from: number, declaration: boolean): number {
  const end = markupClose(xml, from, declaration);
  return end < 0 ? xml.length : end;
}

/**
 * The namespace prefix (with its colon) of a root `<prefix:gpx>` start tag, or `""`. A file
 * that binds the GPX namespace to a prefix writes every GPX element with it (`<gpx:trk>`);
 * elements under any other prefix are extensions and never GPX elements.
 */
function gpxPrefix(name: string, local: string): string {
  return local === "gpx" ? name.slice(0, name.length - local.length) : "";
}
/** An element's GPX name: its local name when it carries the root's prefix, else its full name. */
function gpxName(name: string, local: string, prefix: string | undefined): string {
  return prefix && name.startsWith(prefix) ? local : name;
}

/**
 * The file's own time: the text of the first `<time>` that is a child of `<gpx>` (GPX 1.0) or
 * of `<metadata>` (GPX 1.1) and comes before the first track, waypoint or route. `undefined`
 * when there is none, or when that element holds markup.
 *
 * The header is read as markup, in one pass with no nested quantifier. Comments, CDATA
 * sections, processing instructions, declarations (DOCTYPE) and quoted attribute values are
 * skipped, so text inside them is neither a time nor the end of the header. A `<time>` under
 * any other element (a stray `<trkpt>`, `<extensions>`) is not the file's time. The header
 * ends at the first `<trk>`, `<wpt>` or `<rte>` start tag, in any case and with any namespace
 * prefix (`<gpx:trk>`); `<trkpt>`/`<rtept>` are not `<trk>`/`<rte>`. When the root is written
 * with a namespace prefix (`<gpx:gpx>`), `<gpx:metadata>` and `<gpx:time>` are the header's
 * elements, with or without that prefix. An end tag that does not
 * close the open element makes the header unreadable: no time is taken from it, and neither
 * is one from a header that nests more than `MAX_GPX_HEADER_DEPTH` elements. A
 * `<metadata>` after the first track is not schema-valid GPX and is deliberately not
 * supported.
 */
export function gpxHeaderTime(xml: string): string | undefined {
  const open: string[] = [];
  /** The GPX names of the open elements, for the header-path check. */
  const path: string[] = [];
  let prefix: string | undefined;
  let at = xml.indexOf("<");
  while (at >= 0) {
    let next = at + 1; // a "<" that starts no markup is text
    if (xml.startsWith("<!--", at)) next = after(xml, "-->", at + 4);
    else if (xml.startsWith("<![CDATA[", at)) next = after(xml, "]]>", at + 9);
    else if (xml.startsWith("<?", at)) next = after(xml, "?>", at + 2);
    else if (xml.startsWith("<!", at)) next = markupEnd(xml, at + 2, true);
    else {
      TAG_NAME.lastIndex = at;
      const tag = TAG_NAME.exec(xml);
      if (tag) {
        const [whole, closing, name, local] = tag as unknown as [string, string, string, string];
        next = markupEnd(xml, at + whole.length, false);
        if (closing) {
          if (open.pop() !== name) return undefined;
          path.pop();
        } else if (/^(?:trk|wpt|rte)$/i.test(local)) return undefined;
        else {
          // The first start tag is the root: only it can bind the GPX prefix.
          prefix ??= gpxPrefix(name, local);
          if (xml[next - 2] !== "/") {
            const key = gpxName(name, local, prefix);
            // Only a short path can match: never join a deep (hostile) one.
            if (key === "time" && path.length <= 2 && HEADER_TIME_PARENTS.has(path.join("/"))) {
              const end = xml.indexOf("<", next);
              if (end < 0 || !xml.startsWith(`</${name}>`, end)) return undefined;
              return decodeXmlEntities(xml.slice(next, end)).trim();
            }
            if (open.length >= MAX_GPX_HEADER_DEPTH) return undefined;
            open.push(name);
            path.push(key);
          }
        }
      }
    }
    at = xml.indexOf("<", next);
  }
  return undefined;
}

/** One `name="value"` or `name='value'` attribute at the scan position. */
const ATTRIBUTE = /\s*([A-Za-z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;
/** What the attribute scan steps over when no attribute starts here: one word or quoted run. */
const NOT_ATTRIBUTE = /\s*(?:[^\s"'>]+|"[^"]*"|'[^']*')?/y;
const MARKUP_CHARS: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
};
/** Text that the block reader must see as text: no character of it can start or end markup. */
const inert = (text: string, chars: RegExp) =>
  text.replace(chars, (c) => MARKUP_CHARS[c] as string);

/**
 * The attributes in `xml[from, to)`, re-written as ` name="value"` with inert values. The
 * range is a tag's own text, so its quotes pair up and no unquoted `>` is in it: neither
 * pattern reads past the tag, and each step consumes whole quoted runs.
 */
function gpxAttributes(xml: string, from: number, to: number, out: string[]): void {
  let at = from;
  while (at < to) {
    ATTRIBUTE.lastIndex = at;
    const attr = ATTRIBUTE.exec(xml);
    if (attr) {
      out.push(" ", attr[1] as string, '="', inert(attr[2] ?? (attr[3] as string), /[<>"]/g), '"');
      at = ATTRIBUTE.lastIndex;
    } else {
      // Step over what was read, so a tag of any size is scanned a bounded number of times.
      NOT_ATTRIBUTE.lastIndex = at;
      NOT_ATTRIBUTE.exec(xml);
      at = Math.max(NOT_ATTRIBUTE.lastIndex, at + 1);
    }
  }
}

/**
 * The GPX file reduced to what the track reader may see: its elements and their text, in one
 * linear pass. Comments, processing instructions and declarations (DOCTYPE, with its internal
 * subset) are dropped, so a `<trk>` written inside one is not a track. A CDATA section becomes
 * the text it holds, and a `<` or `>` in it or in an attribute value becomes a character
 * reference, so neither starts nor ends a tag. An element written with the root's namespace
 * prefix (`<gpx:trk>` under `<gpx:gpx>`) is renamed to its GPX name; one under any other
 * prefix keeps its name and so is never read as a GPX element. Every tag in the result is
 * complete: markup that never ends (an unterminated comment, CDATA section, declaration or
 * tag) hides the rest of the file, as a parser would refuse it.
 */
export function gpxElements(xml: string): string {
  const out: string[] = [];
  let prefix: string | undefined;
  let text = 0;
  let at = xml.indexOf("<");
  while (at >= 0) {
    out.push(xml.slice(text, at));
    let next: number;
    if (xml.startsWith("<!--", at)) next = hiddenEnd(xml, "-->", at + 4);
    else if (xml.startsWith("<![CDATA[", at)) {
      next = hiddenEnd(xml, "]]>", at + 9);
      if (next >= 0) out.push(inert(xml.slice(at + 9, next - 3), /[&<>]/g));
    } else if (xml.startsWith("<?", at)) next = hiddenEnd(xml, "?>", at + 2);
    else if (xml.startsWith("<!", at)) next = markupClose(xml, at + 2, true);
    else {
      TAG_NAME.lastIndex = at;
      const tag = TAG_NAME.exec(xml);
      if (tag) {
        const [whole, closing, name, local] = tag as unknown as [string, string, string, string];
        next = markupClose(xml, at + whole.length, false);
        if (next >= 0) {
          // The first start tag is the root: only it can bind the GPX prefix.
          if (!closing) prefix ??= gpxPrefix(name, local);
          out.push("<", closing, gpxName(name, local, prefix));
          if (closing) out.push(">");
          else {
            const selfClosing = xml.charCodeAt(next - 2) === 47; /* / */
            gpxAttributes(xml, at + whole.length, next - (selfClosing ? 2 : 1), out);
            out.push(selfClosing ? "/>" : ">");
          }
        }
      } else {
        // A "<" that starts no markup is text.
        out.push("&lt;");
        next = at + 1;
      }
    }
    if (next < 0) return out.join("");
    text = next;
    at = xml.indexOf("<", next);
  }
  out.push(xml.slice(text));
  return out.join("");
}

/** Offset just past the next `close` at or after `from`, or -1 when the markup never ends. */
function hiddenEnd(xml: string, close: string, from: number): number {
  const end = xml.indexOf(close, from);
  return end < 0 ? -1 : end + close.length;
}

function parseGpx(source: string, maxPoints: number, sink: ActivitySink): void {
  const headerTime = parseIsoDate(gpxHeaderTime(source));
  const xml = gpxElements(source);
  for (const trk of extractBlocks(xml, "trk", 50)) {
    const name = firstTagText(trk.inner, "name") ?? "Garmin activity";
    const type = firstTagText(trk.inner, "type") ?? "";

    let first: Date | undefined;
    let last: Date | undefined;
    let metres = 0;
    let prev: { lat: number; lon: number } | undefined;
    let points = 0;
    for (const pt of extractBlocks(trk.inner, "trkpt", maxPoints)) {
      points++;
      const when = parseIsoDate(firstTagText(pt.inner, "time"));
      if (when) {
        first ??= when;
        last = when;
      }
      const lat = Number.parseFloat(pt.attrs.lat ?? "");
      const lon = Number.parseFloat(pt.attrs.lon ?? "");
      if (
        Number.isFinite(lat) &&
        Number.isFinite(lon) &&
        Math.abs(lat) <= 90 &&
        Math.abs(lon) <= 180
      ) {
        if (prev) metres += haversineMetres(prev.lat, prev.lon, lat, lon);
        prev = { lat, lon };
      }
    }
    if (points === 0) continue; // an empty <trk> is not an activity

    // Metadata fallback: only the file header (GPX 1.1 <metadata><time>, GPX 1.0 top-level
    // <time>). A later track's point time is never this track's start.
    const start = first ?? headerTime;
    const seconds = first && last ? (last.getTime() - first.getTime()) / 1000 : undefined;
    addActivity(
      {
        name,
        type,
        start,
        duration:
          seconds !== undefined && seconds > 0 ? isoDurationFromSeconds(seconds) : undefined,
        distance: metres > 0 ? `${(metres / 1000).toFixed(2)} km` : undefined,
        // GPX has no calories — never invent them.
      },
      sink,
    );
  }
}

// ---------------------------------------------------------------------------
// Shape 2b: a single-activity TCX export (summary laps)
// ---------------------------------------------------------------------------

function parseTcx(xml: string, maxRows: number, sink: ActivitySink): void {
  for (const activity of extractBlocks(xml, "Activity", maxRows)) {
    const sport = activity.attrs.Sport ?? "";
    const id = firstTagText(activity.inner, "Id");
    let seconds = 0;
    let metres = 0;
    let kcal = 0;
    for (const lap of extractBlocks(activity.inner, "Lap", maxRows)) {
      // Lap summary fields precede <Track>; cut it off so trackpoint
      // DistanceMeters/Calories can never shadow the lap totals.
      /* v8 ignore next -- @preserve: split always returns at least one element, so [0] is defined */
      const summary = lap.inner.split(/<Track[\s>]/)[0] ?? "";
      seconds += positiveFloat(firstTagText(summary, "TotalTimeSeconds")) ?? 0;
      metres += positiveFloat(firstTagText(summary, "DistanceMeters")) ?? 0;
      kcal += positiveFloat(firstTagText(summary, "Calories")) ?? 0;
    }
    addActivity(
      {
        name:
          firstTagText(activity.inner, "Name") ?? (sport ? `Garmin ${sport}` : "Garmin activity"),
        type: sport,
        start: parseIsoDate(id),
        duration: seconds > 0 ? isoDurationFromSeconds(seconds) : undefined,
        distance: metres > 0 ? `${(metres / 1000).toFixed(2)} km` : undefined,
        calories: kcal > 0 ? `${Math.round(kcal)} kcal` : undefined,
      },
      sink,
    );
  }
}

// ---------------------------------------------------------------------------

function parseIsoDate(raw: string | undefined): Date | undefined {
  if (!raw) return undefined;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(raw.trim())) return undefined;
  const d = new Date(raw.trim());
  return Number.isNaN(d.getTime()) ? undefined : d;
}

function positiveFloat(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const n = Number.parseFloat(raw);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/** Great-circle distance between two WGS-84 points, in metres. */
function haversineMetres(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6_371_000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
