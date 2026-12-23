// AUTHORED-BY Claude Opus 5.6
/**
 * Strava bulk export → Health + Mobility.
 *
 * Settings → My Account → Download your account gives a ZIP whose `activities.csv`
 * has one row per activity. Each row becomes the same record, at the same address, as the live
 * Strava import writes, so an activity that arrives both ways is stored once.
 *
 * The header repeats two names: the first "Elapsed Time" and "Distance" repeat what the site
 * shows (kilometres or miles, depending on the account), the second are seconds and metres.
 * Only the second Distance is used, and a file without it keeps no distance rather than one in
 * an unknown unit. Dates are UTC. The route files under `activities/` are not read here: the
 * activity-files adapter imports GPX, FIT and TCX.
 *
 * Only an English header is recognised; Strava translates it to the account's language.
 */
import { Store } from "n3";
import { archiveFiles, entryFile, isZipSignature, leadingBytes } from "../core/archive-member.js";
import { utcDate } from "../core/calendar-date.js";
import { MAX_CSV_COLUMNS, parseCsv, parseCsvRows } from "../core/csv.js";
import { cappedText, exportDate, finiteNumber, MAX_TITLE_CHARS } from "../core/export-fields.js";
import type { FileImportAdapter, FileImportOutcome, ImportFile } from "../core/file-import.js";
import { csvRecords, fileText } from "../core/file-stream.js";
import { CLASSES } from "../core/vocab.js";
import { type ActivityCollections, addActivity, RIDES_SLUG, WORKOUTS_SLUG } from "./adapter.js";
import { vocabMap } from "./vocab-map.js";

export const stravaFileAdapter: FileImportAdapter = {
  vocabMap,
  metadata: {
    id: "strava",
    name: "Strava",
    tier: "A",
    authKind: "export-file",
    scopes: [],
    categories: ["health", "mobility"],
    whatYouGet: "Your activities: workouts go into Health, rides and commutes into Mobility.",
    requirements: [],
  },
  accept: ".zip,application/zip,.csv,text/csv",
  streaming: true,
  fileHint:
    "Strava → Settings → My Account → Get Started → Request download. Select the ZIP from the email, or the activities.csv inside it.",
  exportUrl: "https://www.strava.com/account",

  async importFile(file, ctx): Promise<FileImportOutcome> {
    ctx.progress({ label: "Reading your activities…", done: 0, total: 1 });
    const collections: ActivityCollections = {
      workouts: new Store(),
      rides: new Store(),
      workoutsDoc: ctx.resolve(WORKOUTS_SLUG),
      ridesDoc: ctx.resolve(RIDES_SLUG),
    };
    const source = await activitiesFile(file);
    let columns: ReturnType<typeof activityColumns> | undefined;
    let width = 0;
    let rows = 0;
    const warnings: string[] = [];
    for await (const record of csvRecords(fileText(source), ctx.skip)) {
      ctx.signal?.throwIfAborted();
      if (!columns) {
        const { headers } = parseCsv(record);
        columns = activityColumns(headers);
        width = headers.length;
        continue;
      }
      if (rows >= ctx.maxRows) {
        warnings.push(`Only the first ${ctx.maxRows} activities were added.`);
        break;
      }
      rows++;
      const cells = parseCsvRows(record, ",", Math.min(width, MAX_CSV_COLUMNS), ctx.skip)[0];
      if (!cells) continue;
      const id = cells[columns.id]?.trim() ?? "";
      if (!/^[1-9]\d{0,14}$/.test(id)) {
        ctx.skip();
        continue;
      }
      const number = (column: number) => finiteNumber(cells[column]);
      const seconds = number(columns.movingTime) ?? number(columns.elapsedTime);
      addActivity(collections, {
        id: Number(id),
        name: cappedText(cells[columns.name], MAX_TITLE_CHARS),
        sport_type: sportType(cells[columns.type]),
        start_date: parseStravaDate(cells[columns.date])?.toISOString(),
        moving_time: seconds === undefined || seconds < 0 ? undefined : Math.round(seconds),
        distance: number(columns.metres),
      });
    }
    ctx.progress({ label: "Saving workouts and rides…", done: 1, total: 1 });
    if (collections.workouts.size)
      await ctx.write({
        slug: WORKOUTS_SLUG,
        category: "health",
        forClass: CLASSES.ExerciseAction,
        dataset: collections.workouts,
        writeMode: "merge",
      });
    if (collections.rides.size)
      await ctx.write({
        slug: RIDES_SLUG,
        category: "mobility",
        forClass: CLASSES.TravelAction,
        dataset: collections.rides,
        writeMode: "merge",
      });
    return { warnings };
  },
};

/** `activities.csv` at the top of the export, or inside the one folder it was unpacked to. */
export const isActivitiesCsv = (name: string): boolean =>
  /^(?:[^/]+\/)?activities\.csv$/.test(name);

async function activitiesFile(file: ImportFile): Promise<ImportFile> {
  if (!isZipSignature(await leadingBytes(file, 4))) return file;
  const entry = (await archiveFiles(file)).find(({ name }) => isActivitiesCsv(name));
  if (!entry) throw new Error("That ZIP has no activities.csv in it.");
  return entryFile(file, entry);
}

/** Column positions; a column the export does not have is -1, which reads as no value. */
function activityColumns(headers: readonly string[]) {
  const names = headers.map((header) => header.trim().toLowerCase());
  const id = names.indexOf("activity id");
  const date = names.indexOf("activity date");
  const type = names.indexOf("activity type");
  if (id < 0 || date < 0 || type < 0)
    throw new Error("That file is not a Strava activities.csv with English column names.");
  const metres = names.lastIndexOf("distance");
  return {
    id,
    date,
    type,
    name: names.indexOf("activity name"),
    movingTime: names.lastIndexOf("moving time"),
    elapsedTime: names.lastIndexOf("elapsed time"),
    metres: metres === names.indexOf("distance") ? -1 : metres,
  };
}

/** The export writes the API's `EBikeRide` as "E-Bike Ride". */
function sportType(raw: string | undefined): string | undefined {
  return cappedText(raw, 64)?.replace(/[\s-]/g, "") || undefined;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** `Oct 5, 2023, 6:12:33 AM` or `5 Oct 2023, 06:12:33`, both UTC; anything else is no date. */
export function parseStravaDate(raw: string | undefined): Date | undefined {
  const match = raw
    ?.trim()
    .match(
      /^(?:([A-Za-z]{3})[a-z]* (\d{1,2})|(\d{1,2}) ([A-Za-z]{3})[a-z]*),? (\d{4}),? (\d{1,2}):(\d{2}):(\d{2})(?:\s?([AP])M)?$/i,
    );
  if (!match) return undefined;
  const [, monthFirst, dayAfter, dayFirst, monthAfter, year, hour, minute, second, half] = match;
  let hours = Number(hour);
  if (half) {
    if (hours < 1 || hours > 12) return undefined;
    hours = (hours % 12) + (half.toLowerCase() === "p" ? 12 : 0);
  }
  return exportDate(
    utcDate(
      Number(year),
      MONTHS.indexOf(String(monthFirst ?? monthAfter).toLowerCase()) + 1,
      Number(dayAfter ?? dayFirst),
      hours,
      Number(minute),
      Number(second),
    ),
  );
}
