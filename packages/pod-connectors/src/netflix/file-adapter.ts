// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Fable 5.2 (date check)
/**
 * Netflix → Media (Tier-C file import).
 *
 * Netflix's "Download all" gives a `NetflixViewingHistory.csv` with two
 * columns: `Title,Date` (e.g. `"The Crown: Season 1: Smoke and Mirrors",
 * 01/02/2021`). We parse it natively (no dependency) and write each row as a
 * `schema:WatchAction` — the same class Twitch's live adapter uses, so the data
 * lands beside it under Media.
 *
 * The date format is the locale-dependent `M/D/YYYY` (or `D/M/YYYY`) Netflix
 * emits. The whole file decides which: one date with a number above 12 settles it, then what an
 * earlier file stored for the same viewings. When neither does, it is month first, as Netflix
 * writes it in the United States, and the person is told. `startTime` is set only for a date
 * that exists.
 */

import { DataFactory, Store } from "n3";
import {
  type DateOrder,
  dateIn,
  dateOrderWarning,
  fileOrder,
  type NumericDate,
  otherOrder,
  readsTwoWays,
  shownOrder,
} from "../core/date-order.js";
import type {
  FileImportAdapter,
  FileImportContext,
  FileImportOutcome,
  ImportFile,
} from "../core/file-import.js";
import { csvRows } from "../core/file-stream.js";
import { recordFragment } from "../core/slug.js";
import type { IntegrationMetadata } from "../core/types.js";
import { CLASSES, WatchAction } from "../core/vocab.js";
import { vocabMap } from "./vocab-map.js";

const ID = "netflix";
const SLUG = "media/viewing-history.ttl";
/** Netflix's own order in the United States. */
const DEFAULT_ORDER = "month-first";

const metadata: IntegrationMetadata = {
  id: ID,
  name: "Netflix",
  tier: "C",
  authKind: "export-file",
  scopes: [],
  categories: ["media"],
  whatYouGet: "Your viewing history, saved as watch records in Media.",
  requirements: [],
};

export const netflixFileAdapter: FileImportAdapter = {
  vocabMap,
  metadata,
  paged: true,
  accept: ".csv,text/csv",
  fileHint:
    "Netflix → Account → Download your personal information. From the export, select NetflixViewingHistory.csv (Title, Date).",
  exportUrl: "https://www.netflix.com/viewingactivity",

  async importFile(
    file: ImportFile,
    ctx: FileImportContext,
  ): Promise<FileImportOutcome | undefined> {
    ctx.progress({ label: "Reading your viewing history…", done: 0, total: 1 });

    const doc = ctx.resolve(SLUG);
    const store = new Store();
    let count = 0;
    const dated: Dated[] = [];
    for await (const row of csvRows(file, ctx.skip)) {
      if (count >= ctx.maxRows) break;
      const title = row.Title ?? row.title;
      if (!title) continue;
      const raw = row.Date ?? row.date ?? "";
      const frag = recordFragment(title, `${title}|${row.Date ?? ""}`);
      const watch = new WatchAction(`${doc}#watch-${frag}`, store, DataFactory).mark();
      watch.name = title;
      const date = numericDate(raw);
      if (date) dated.push({ watch, raw, date });
      count++;
    }
    const { order, unsettled } = await orderOf(dated, ctx);
    for (const { watch, date } of dated) {
      const when = readDate(date, order);
      if (when) watch.startTime = when;
    }

    ctx.progress({ label: "Saving to your pod…", done: 1, total: 1 });
    // Never empty an earlier import: a file with nothing in it is the wrong file.
    if (!store.size) return;
    await ctx.write({
      slug: SLUG,
      category: "media",
      forClass: CLASSES.WatchAction,
      dataset: store,
      // Another file (an earlier period, another profile) adds to what is stored.
      writeMode: "merge",
    });
    return unsettled && { warnings: [dateOrderWarning(unsettled.raw, unsettled.date, order)] };
  },
};

interface Dated {
  readonly watch: WatchAction;
  readonly raw: string;
  readonly date: NumericDate;
}

/** One order for the whole file, and a date to show the person when nothing settles it. */
async function orderOf(
  dated: readonly Dated[],
  ctx: FileImportContext,
): Promise<{ order: DateOrder; unsettled?: Dated }> {
  const shown = fileOrder(dated.map(({ date }) => date));
  if (shown) return { order: shown };
  const open = dated.filter(({ date }) => readsTwoWays(date));
  const [unsettled] = open;
  if (!unsettled) return { order: DEFAULT_ORDER };
  const stored = await ctx.read(SLUG);
  const agreeing = (order: DateOrder) =>
    open.filter(
      ({ watch, date }) =>
        stored &&
        new WatchAction(watch.value, stored, DataFactory).startTime?.getTime() ===
          dateIn(date, order)?.getTime(),
    ).length;
  const [usual, other] = [agreeing(DEFAULT_ORDER), agreeing(otherOrder(DEFAULT_ORDER))];
  if (usual || other) return { order: other > usual ? otherOrder(DEFAULT_ORDER) : DEFAULT_ORDER };
  return { order: DEFAULT_ORDER, unsettled };
}

function numericDate(raw: string): NumericDate | undefined {
  const m = raw.trim().match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
  if (!m) return undefined;
  const year = Number(m[3]);
  return { first: Number(m[1]), second: Number(m[2]), year: year < 100 ? year + 2000 : year };
}

/** A date that fits only one order is read in that one, whatever the rest of the file says. */
const readDate = (date: NumericDate, order: DateOrder) => dateIn(date, shownOrder(date) ?? order);

/**
 * Parse one of Netflix's `M/D/YYYY` or `D/M/YYYY` dates by itself. A file's own dates are read
 * together instead (see `orderOf`), so pass the order they show. Undefined for a date that does
 * not exist, such as 31 February: we never invent a time.
 */
export function parseNetflixDate(raw: string, order: DateOrder = DEFAULT_ORDER): Date | undefined {
  const date = numericDate(raw);
  return date && readDate(date, order);
}
