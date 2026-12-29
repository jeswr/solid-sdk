// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2
// AUTHORED-BY Claude Opus 5.6
import { type createRegistry, exportGuideFor, fileAdapterById } from "@jeswr/pod-connectors";
import { EMAIL_MARKUP_TYPES, SCHEMA as MAIL_SCHEMA } from "@jeswr/pod-connectors/mail";
import { NS } from "@jeswr/suite-vocab";
import { classificationForSourceClass } from "../model/classify";
import { summaryFor } from "./service-copy";

export { DEMO_CONNECTOR } from "@jeswr/suite-vocab";

/**
 * What a person can do with a service on this site:
 *   connect   sign in to it from here;
 *   import    add a file they downloaded from it;
 *   token     read it live with an access key they create themselves;
 *   setup     nothing real yet, because this site has not been set up for it;
 *   soon      nothing yet, because the service has not approved it;
 *   elsewhere it only works outside the browser.
 */
export type ConnectorStatus = "connect" | "import" | "token" | "setup" | "soon" | "elsewhere";
export interface ConnectorEntry {
  id: string;
  name: string;
  whatYouGet: string;
  domains: string[];
  status: ConnectorStatus;
  /** An export file from the service can be added, whatever else works. */
  acceptsFile: boolean;
  /** Invented examples can be added to see what an import looks like. */
  hasSample: boolean;
}
export const worksNow = ({ status }: Pick<ConnectorEntry, "status">): boolean =>
  status === "connect" || status === "import" || status === "token";

/** Services whose own access keys work from a browser without any set-up by this site. */
export const TOKEN_SERVICES: readonly string[] = ["github"];

// IntegrationMetadata exposes categories, not classes. Keep this host-side bridge
// beside Home's taxonomy; these are the classes written by the current adapters.
const schema = (...names: string[]) => names.map((name) => NS.SCHEMA + name);
const mailClasses = [
  `${MAIL_SCHEMA}EmailMessage`,
  ...EMAIL_MARKUP_TYPES.map((type) => MAIL_SCHEMA + type),
];
const classes: Readonly<Record<string, readonly string[]>> = {
  spotify: schema("MusicRecording", "MusicPlaylist", "ListenAction"),
  github: [...schema("SoftwareSourceCode"), `${NS.FOAF}OnlineAccount`],
  strava: schema("ExerciseAction", "TravelAction"),
  "activity-files": schema("ExerciseAction", "TravelAction"),
  reddit: [...schema("SocialMediaPosting"), `${NS.FOAF}Group`],
  discord: [`${NS.FOAF}OnlineAccount`, `${NS.FOAF}Group`],
  twitch: schema("WatchAction"),
  notion: schema("TextDigitalDocument", "Dataset"),
  dropbox: schema("DigitalDocument"),
  "google-calendar": schema("Event"),
  "google-contacts": [`${NS.VCARD}AddressBook`],
  "google-drive": schema("DigitalDocument"),
  "google-photos": schema("ImageObject"),
  gmail: mailClasses,
  youtube: schema("VideoObject", "MusicPlaylist"),
  fitbit: schema("ExerciseAction"),
  "google-health": schema("ExerciseAction", "PropertyValue"),
  garmin: schema("ExerciseAction", "TravelAction"),
  whoop: [...schema("ExerciseAction"), `${NS.HEALTH}Observation`, `${NS.HEALTH}VitalSign`],
  instagram: schema("ImageObject", "SocialMediaPosting"),
  facebook: [...schema("SocialMediaPosting"), `${NS.FOAF}Group`],
  tiktok: schema("VideoObject", "SocialMediaPosting"),
  linkedin: schema("Organization"),
  "x-twitter": schema("SocialMediaPosting"),
  slack: schema("Organization"),
  pinterest: schema("ImageObject", "SocialMediaPosting"),
  netflix: schema("WatchAction"),
  "amazon-orders": schema("Invoice"),
  uber: schema("TravelAction", "Invoice"),
  "apple-health": schema("ExerciseAction"),
  whatsapp: schema("Message"),
  goodreads: schema("Book"),
  steam: [...schema("VideoGame"), `${NS.FOAF}OnlineAccount`],
  chatgpt: schema("TextDigitalDocument"),
  "bank-statements": schema("Invoice"),
  letterboxd: schema("WatchAction", "Movie"),
  pocket: [`${NS.BOOKMARK}Bookmark`],
  storygraph: schema("Book"),
  telegram: schema("Message"),
  "google-takeout": [
    ...schema(
      "TextDigitalDocument",
      "WatchAction",
      "Event",
      "DigitalDocument",
      "TravelAction",
      "ExerciseAction",
    ),
    `${NS.VCARD}AddressBook`,
    ...mailClasses,
  ],
};

const accountSources: Readonly<Record<string, readonly string[]>> = {
  github: ["https://github.com/"],
  discord: ["https://discord.com/"],
  steam: ["https://steamcommunity.com/"],
};

/** Where Home lists what a service brings, or only the classes given. */
export function destinationsFor(
  id: string,
  only?: readonly string[],
): { domain: string; label: string }[] {
  const destinations = new Map<string, { domain: string; label: string }>();
  for (const iri of only ?? classes[id] ?? ["unknown"]) {
    const { domain, dataType } = classificationForSourceClass(iri, accountSources[id] ?? []);
    const label = dataType ? `${domain.label} › ${dataType.label}` : domain.label;
    destinations.set(label, { domain: domain.id, label });
  }
  return [...destinations.values()];
}

export function catalogue(
  registry: ReturnType<typeof createRegistry>,
  showComingSoon = false,
): ConnectorEntry[] {
  return registry
    .allCatalogEntries()
    .filter(
      (entry) => entry.cliOnly || entry.tier !== "B" || showComingSoon || fileAdapterById(entry.id),
    )
    .map((entry) => {
      const live = registry.statusOf(entry);
      const acceptsFile = !!fileAdapterById(entry.id);
      const status: ConnectorStatus =
        live === "live"
          ? "connect"
          : acceptsFile
            ? "import"
            : TOKEN_SERVICES.includes(entry.id)
              ? "token"
              : live === "cli-only"
                ? "elsewhere"
                : live === "demo"
                  ? "setup"
                  : "soon";
      return {
        id: entry.id,
        name: entry.name,
        whatYouGet: summaryFor(entry.id) ?? entry.whatYouGet,
        domains: [...new Set(destinationsFor(entry.id).map(({ domain }) => domain))],
        status,
        acceptsFile,
        hasSample: live === "demo",
      };
    })
    .sort((a, b) => a.name.replace(/^The /, "").localeCompare(b.name.replace(/^The /, ""), "en"));
}

export function filterCatalogue(
  entries: readonly ConnectorEntry[],
  domains: readonly string[],
  search: string,
): ConnectorEntry[] {
  const query = search.trim().toLowerCase();
  return entries.filter(
    (entry) =>
      (!domains.length || domains.some((id) => entry.domains.includes(id))) &&
      `${entry.name} ${entry.whatYouGet} ${exportGuideFor(entry.id)?.recognisedAs ?? ""}`
        .toLowerCase()
        .includes(query),
  );
}
