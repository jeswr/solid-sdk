// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
/**
 * The integrations registry — every app in docs/integrations-catalog.md,
 * each with its honest status:
 *
 * - Tier A + client id (+ proxy where the platform demands one) → **live**
 * - Tier A unconfigured → **demo** (full UX against recorded fixtures)
 * - Tier B → **approval-needed** (platform review gates any user connect), or **cli-only**
 * - Tier C → **export-file** (no user-grade API; imports the user's official export file)
 *
 * Hosts inject public OAuth configuration through createRegistry().
 * Optional encrypted refresh persistence is host-owned through ./vault + ./oauth;
 * it never changes catalog tiers, readiness, or the data written into a pod.
 */

import type { TwoWayAdapter } from "./core/sync/types.js";
import type { IntegrationAdapter, IntegrationMetadata } from "./core/types.js";
import { discordAdapter } from "./discord/adapter.js";
import { dropboxAdapter } from "./dropbox/adapter.js";
import { facebookAdapter } from "./facebook/adapter.js";
import { fitbitAdapter } from "./fitbit/adapter.js";
import { garminAdapter } from "./garmin/adapter.js";
import { githubAdapter } from "./github/adapter.js";
import { gmailAdapter } from "./gmail/adapter.js";
import { googleCalendarAdapter } from "./google-calendar/adapter.js";
import { googleContactsAddressBookAdapter } from "./google-contacts/adapter.js";
import { googleDriveAdapter } from "./google-drive/adapter.js";
import { googleHealthAdapter } from "./google-health/adapter.js";
import { googlePhotosAdapter } from "./google-photos/adapter.js";
import { instagramAdapter } from "./instagram/adapter.js";
import { linkedinAdapter } from "./linkedin/adapter.js";
import { notionAdapter } from "./notion/adapter.js";
import { pinterestAdapter } from "./pinterest/adapter.js";
import { redditAdapter } from "./reddit/adapter.js";
import { slackAdapter } from "./slack/adapter.js";
import { spotifyAdapter } from "./spotify/adapter.js";
import { stravaAdapter } from "./strava/adapter.js";
import { tiktokAdapter } from "./tiktok/adapter.js";
import { twitchAdapter } from "./twitch/adapter.js";
import { vesyncAdapter } from "./vesync/adapter.js";
import { whoopAdapter } from "./whoop/adapter.js";
import { xTwitterAdapter } from "./x-twitter/adapter.js";
import { youtubeAdapter } from "./youtube/adapter.js";

/** Host scheduling default, exposed on API catalog rows for connection settings UIs. */
export const DEFAULT_CONNECTOR_INTERVAL_MINUTES = 60;
const scheduledMetadata = (a: IntegrationAdapter): IntegrationMetadata => ({
  ...a.metadata,
  defaultIntervalMinutes: a.metadata.defaultIntervalMinutes ?? DEFAULT_CONNECTOR_INTERVAL_MINUTES,
});

/** A renderable catalog row — metadata plus tier-specific honesty fields. */
export interface CatalogEntry extends IntegrationMetadata {
  /** Write-back capability only; the connection still defaults to writeBack=false. */
  readonly twoWay?: {
    readonly writeBackContainers: readonly string[];
    readonly requiredWriteScopes: readonly string[];
  };
  /** Tier B: why it isn't connectable yet. */
  readonly blocker?: string;
  /** Tier C: the official export users will be able to import. */
  readonly exportFormat?: string;
}

/** Public capability projection for host catalogs; no provider ships write-back in CON-A3.1. */
export function catalogEntry(adapter: IntegrationAdapter): CatalogEntry {
  const candidate = adapter as Partial<TwoWayAdapter>;
  const twoWay =
    typeof candidate.applyRemote === "function" &&
    typeof candidate.findByIdempotencyKey === "function" &&
    typeof candidate.deleteRemote === "function" &&
    typeof candidate.toRemote === "function" &&
    Array.isArray(candidate.fieldsForHash) &&
    Array.isArray(candidate.writeBackContainers) &&
    Array.isArray(candidate.requiredWriteScopes);
  return {
    ...scheduledMetadata(adapter),
    ...(adapter.metadata.id === "spotify" ? { exportFormat: "Streaming history ZIP / JSON" } : {}),
    ...(twoWay
      ? {
          twoWay: {
            writeBackContainers: [...(candidate.writeBackContainers ?? [])],
            requiredWriteScopes: [...(candidate.requiredWriteScopes ?? [])],
          },
        }
      : {}),
  };
}

/** What the UI may render for an entry right now. */
export type IntegrationStatus = "live" | "demo" | "approval-needed" | "export-file" | "cli-only";

/** The 9 Tier-A adapters, including WHOOP's OAuth/file hybrid. */
export const ADAPTERS: readonly IntegrationAdapter[] = [
  spotifyAdapter,
  githubAdapter,
  stravaAdapter,
  redditAdapter,
  discordAdapter,
  twitchAdapter,
  notionAdapter,
  dropboxAdapter,
  whoopAdapter,
];

/**
 * The 15 approval-gated Tier-B adapters — real OAuth APIs with working fixture-backed
 * imports, but platform app-review gates any **live** user connect. They are
 * full {@link IntegrationAdapter}s (so the demo import is real), yet
 * {@link statusOf} keeps them `"approval-needed"`: even with a client id, the
 * platform must approve the app before it can touch a real account.
 */
export const TIER_B_ADAPTERS: readonly IntegrationAdapter[] = [
  googleCalendarAdapter,
  googleContactsAddressBookAdapter,
  googleDriveAdapter,
  googlePhotosAdapter,
  gmailAdapter,
  youtubeAdapter,
  googleHealthAdapter,
  garminAdapter,
  instagramAdapter,
  facebookAdapter,
  tiktokAdapter,
  linkedinAdapter,
  xTwitterAdapter,
  slackAdapter,
  pinterestAdapter,
];

/**
 * All runnable adapters: the Node-only VeSync account adapter and the retired Fitbit
 * fixture/demo compatibility oracle are included, but are not new-connection catalog rows.
 */
export const ALL_ADAPTERS: readonly IntegrationAdapter[] = [
  ...ADAPTERS,
  ...TIER_B_ADAPTERS,
  vesyncAdapter,
  fitbitAdapter,
];

const byId = new Map(ALL_ADAPTERS.map((a) => [a.metadata.id, a]));

export function adapterById(id: string): IntegrationAdapter | undefined {
  return byId.get(id);
}

/**
 * Live iff the platform client id is configured AND, for platforms that
 * refuse secretless PKCE, the token proxy is too. Nothing else flips it.
 */
export function isLive(adapter: IntegrationAdapter): boolean {
  if (adapter.metadata.deprecated) return false;
  const oauth = adapter.oauth;
  if (!oauth?.clientId) return false;
  if (oauth.tokenExchange === "proxy" && !oauth.tokenProxyUrl) return false;
  return true;
}

export function statusOf(entry: CatalogEntry): IntegrationStatus {
  if (entry.cliOnly) return "cli-only";
  if (entry.tier === "B") return "approval-needed";
  if (entry.tier === "C") return "export-file";
  const adapter = byId.get(entry.id);
  return adapter && isLive(adapter) ? "live" : "demo";
}

const C = (
  id: string,
  name: string,
  categories: string[],
  whatYouGet: string,
  exportFormat: string,
): CatalogEntry => ({
  id,
  name,
  tier: "C",
  authKind: "export-file",
  scopes: [],
  categories,
  whatYouGet,
  requirements: [],
  exportFormat,
});

/**
 * Tier B — real OAuth APIs exist with working fixture-backed imports, but
 * platform approval gates any **live** user connect. Derived from the adapters'
 * own metadata (single source of truth); the `blocker` is the first
 * requirement, which each adapter states as its specific platform gate.
 */
export const TIER_B: readonly CatalogEntry[] = TIER_B_ADAPTERS.map((a) => ({
  ...catalogEntry(a),
  blocker: a.metadata.requirements[0],
}));

/** Tier C — no user-grade API; the platform's official export file instead. */
export const TIER_C: readonly CatalogEntry[] = [
  C(
    "activity-files",
    "Activity files",
    ["health", "mobility"],
    "Workouts and tracks from exported activity files.",
    "GPX / FIT / TCX / ZIP",
  ),
  C("netflix", "Netflix", ["media"], "Your viewing history into Media.", "Viewing-activity CSV"),
  C(
    "amazon-orders",
    "Amazon orders",
    ["finance"],
    "Your order history into Finance.",
    "Order-history export",
  ),
  C(
    "uber",
    "Uber",
    ["mobility", "finance"],
    "Your trips and receipts into Mobility and Finance.",
    "Data download (ZIP/CSV)",
  ),
  C(
    "apple-health",
    "Apple Health",
    ["health"],
    "Workouts and vitals into Health.",
    "Health export.zip (XML)",
  ),
  C(
    "whatsapp",
    "WhatsApp",
    ["social"],
    "Chat history into Social & interests.",
    "Chat export (TXT)",
  ),
  C(
    "goodreads",
    "Goodreads",
    ["documents"],
    "Your library and reviews into Documents.",
    "Library export CSV",
  ),
  C(
    "steam",
    "Steam",
    ["media", "social"],
    "Your games and playtime into Media and Social.",
    "Account-data export",
  ),
  C(
    "chatgpt",
    "ChatGPT",
    ["documents"],
    "Your conversations into Documents.",
    "Conversations export (JSON)",
  ),
  C(
    "bank-statements",
    "Bank statements",
    ["finance"],
    "Revolut, HSBC UK, Monzo and Starling CSV or OFX/QFX transactions into Finance; HSBC requires explicit format selection and an account label.",
    "Bank CSV / OFX statements",
  ),
  C(
    "google-takeout",
    "Google Takeout",
    ["documents", "media", "calendar", "contacts", "mail", "mobility", "health"],
    "Mail with sender-asserted purchases and reservations from email markup and sender authentication labels, calendar, contacts, Drive files, activity history, location visits and Fit daily metrics from supported Takeout exports; unsupported products are reported.",
    "Takeout archive",
  ),
  C(
    "letterboxd",
    "Letterboxd",
    ["media"],
    "Your film diary, ratings, reviews and watchlist into Media.",
    "Data export (ZIP/CSV)",
  ),
  C("pocket", "Pocket", ["documents"], "Your saved links into Documents.", "Export (CSV/HTML)"),
  C(
    "storygraph",
    "The StoryGraph",
    ["documents"],
    "Your reading log, ratings and reviews into Documents (StoryGraph or Open Library).",
    "Library export CSV",
  ),
  C(
    "telegram",
    "Telegram",
    ["social"],
    "Chat history into Social & interests.",
    "Chat export (JSON)",
  ),
];

/** All new-connection catalog entries, A → B → C, in display order. */
export function allCatalogEntries(): CatalogEntry[] {
  return [
    ...ADAPTERS.map(catalogEntry),
    ...TIER_B,
    { ...scheduledMetadata(vesyncAdapter) },
    ...TIER_C,
  ];
}

/** Public per-source configuration supplied by the host. Tokens stay in SourceAuth. */
export interface ConnectorConfig {
  readonly clientId?: string;
  readonly tokenProxyUrl?: string;
}

/** Public OAuth configuration keyed by catalog id. */
export type ConnectorConfigs = Readonly<Record<string, ConnectorConfig>>;

/** Create an isolated catalog with host-provided OAuth configuration. */
export function createRegistry(config: ConnectorConfigs = {}) {
  const configured = ALL_ADAPTERS.map((adapter): IntegrationAdapter => {
    adapter = { ...adapter, metadata: scheduledMetadata(adapter) };
    const settings = config[adapter.metadata.id];
    if (!settings || !adapter.oauth) return adapter;
    return {
      ...adapter,
      oauth: { ...adapter.oauth, ...settings },
      apiHeaders:
        adapter.metadata.id === "twitch"
          ? { ...adapter.apiHeaders, "client-id": settings.clientId ?? "" }
          : adapter.apiHeaders,
    };
  });
  const byId = new Map(configured.map((adapter) => [adapter.metadata.id, adapter]));
  const tierA = configured.filter((adapter) => adapter.metadata.tier === "A");
  const tierB = configured.filter(
    (adapter) =>
      adapter.metadata.tier === "B" && !adapter.metadata.cliOnly && !adapter.metadata.deprecated,
  );
  return {
    ADAPTERS: tierA,
    TIER_B_ADAPTERS: tierB,
    ALL_ADAPTERS: configured,
    adapterById: (id: string) => byId.get(id),
    allCatalogEntries: (): CatalogEntry[] => [
      ...tierA.map(catalogEntry),
      ...tierB.map((a) => ({ ...catalogEntry(a), blocker: a.metadata.requirements[0] })),
      { ...scheduledMetadata(vesyncAdapter) },
      ...TIER_C,
    ],
    statusOf: (entry: CatalogEntry): IntegrationStatus => {
      if (entry.cliOnly) return "cli-only";
      if (entry.tier === "B") return "approval-needed";
      if (entry.tier === "C") return "export-file";
      const adapter = byId.get(entry.id);
      return adapter && isLive(adapter) ? "live" : "demo";
    },
  };
}
