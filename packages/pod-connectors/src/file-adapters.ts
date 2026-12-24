// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
/**
 * The **file-import** adapter registry — the export-file analogue of the
 * OAuth `ADAPTERS` list in `registry.ts`. Each of the 15 Tier-C catalog entries
 * has a parser that turns the platform's official data export into pod RDF.
 *
 * OAuth entries may ALSO appear here (Spotify, Garmin, WHOOP, Strava and Reddit): the file
 * adapter complements the OAuth adapter under the same catalog id and the
 * connect page shows both paths, including when live API access is gated.
 */
import { activityFilesAdapter } from "./activity-files/file-adapter.js";
import { amazonOrdersFileAdapter } from "./amazon-orders/file-adapter.js";
import { appleHealthFileAdapter } from "./apple-health/file-adapter.js";
import { bankStatementsFileAdapter } from "./bank-statements/file-adapter.js";
import { chatgptFileAdapter } from "./chatgpt/file-adapter.js";
import type { FileImportAdapter } from "./core/file-import.js";
import { garminFileAdapter } from "./garmin/file-adapter.js";
import { goodreadsFileAdapter } from "./goodreads/file-adapter.js";
import { googleTakeoutFileAdapter } from "./google-takeout/file-adapter.js";
import { letterboxdFileAdapter } from "./letterboxd/file-adapter.js";
import { netflixFileAdapter } from "./netflix/file-adapter.js";
import { pocketFileAdapter } from "./pocket/file-adapter.js";
import { redditFileAdapter } from "./reddit/file-adapter.js";
import { spotifyFileAdapter } from "./spotify/file-adapter.js";
import { steamFileAdapter } from "./steam/file-adapter.js";
import { storygraphFileAdapter } from "./storygraph/file-adapter.js";
import { stravaFileAdapter } from "./strava/file-adapter.js";
import { telegramFileAdapter } from "./telegram/file-adapter.js";
import { uberFileAdapter } from "./uber/file-adapter.js";
import { whatsappFileAdapter } from "./whatsapp/file-adapter.js";
import { whoopFileAdapter } from "./whoop/file-adapter.js";

/** The 15 Tier-C file-import adapters plus the Spotify, Garmin, WHOOP, Strava and Reddit hybrids. */
export const FILE_ADAPTERS: readonly FileImportAdapter[] = [
  spotifyFileAdapter,
  activityFilesAdapter,
  netflixFileAdapter,
  amazonOrdersFileAdapter,
  uberFileAdapter,
  appleHealthFileAdapter,
  whatsappFileAdapter,
  goodreadsFileAdapter,
  steamFileAdapter,
  chatgptFileAdapter,
  bankStatementsFileAdapter,
  googleTakeoutFileAdapter,
  letterboxdFileAdapter,
  pocketFileAdapter,
  storygraphFileAdapter,
  telegramFileAdapter,
  garminFileAdapter,
  whoopFileAdapter,
  stravaFileAdapter,
  redditFileAdapter,
];

const byId = new Map(FILE_ADAPTERS.map((a) => [a.metadata.id, a]));

/** The file-import adapter for a catalog id, including OAuth/file hybrids, if one exists. */
export function fileAdapterById(id: string): FileImportAdapter | undefined {
  return byId.get(id);
}
