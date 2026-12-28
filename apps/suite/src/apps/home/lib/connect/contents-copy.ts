// AUTHORED-BY Claude Opus 5.6
/** What a file holds, said the way a person would count it. */
import type { FilePreview, PreviewKind } from "@jeswr/pod-connectors";
import { MAIL_CLASSES } from "@jeswr/pod-connectors/mail";
import { NS } from "@jeswr/suite-vocab";
import { formatDay, formatDays } from "@/lib/dates";
import { listCopy } from "./copy";

type Noun = readonly [one: string, many: string];
const SCHEMA = NS.SCHEMA;
const NOUNS: Readonly<Record<string, Noun>> = {
  [`${SCHEMA}WatchAction`]: ["title you watched", "titles you watched"],
  [`${SCHEMA}Movie`]: ["film", "films"],
  [`${SCHEMA}Book`]: ["book", "books"],
  [`${SCHEMA}Invoice`]: ["order", "orders"],
  [`${SCHEMA}TravelAction`]: ["trip", "trips"],
  [`${SCHEMA}ExerciseAction`]: ["workout", "workouts"],
  [`${SCHEMA}Message`]: ["message", "messages"],
  [`${SCHEMA}VideoGame`]: ["game", "games"],
  [`${SCHEMA}TextDigitalDocument`]: ["activity record", "activity records"],
  [`${SCHEMA}DigitalDocument`]: ["file", "files"],
  [`${SCHEMA}ImageObject`]: ["photo", "photos"],
  [`${SCHEMA}VideoObject`]: ["video", "videos"],
  [`${SCHEMA}SocialMediaPosting`]: ["post", "posts"],
  [`${SCHEMA}Event`]: ["event", "events"],
  [`${SCHEMA}Place`]: ["place", "places"],
  [MAIL_CLASSES.EmailMessage]: ["email", "emails"],
  [`${NS.VCARD}Individual`]: ["contact", "contacts"],
  [`${NS.FOAF}Group`]: ["community", "communities"],
  [`${NS.BOOKMARK}Bookmark`]: ["saved link", "saved links"],
  [`${NS.MEDIA}PlaybackEvent`]: ["play", "plays"],
  [`${NS.HEALTH}Observation`]: ["reading", "readings"],
};
/** Where a service has its own word for something. */
const OWN_NOUNS: Readonly<Record<string, Readonly<Record<string, Noun>>>> = {
  "google-takeout": { [`${SCHEMA}WatchAction`]: ["video you watched", "videos you watched"] },
  letterboxd: { [`${SCHEMA}WatchAction`]: ["film you watched", "films you watched"] },
  uber: { [`${SCHEMA}Invoice`]: ["receipt", "receipts"] },
  chatgpt: { [`${SCHEMA}TextDigitalDocument`]: ["conversation", "conversations"] },
  reddit: {
    [`${SCHEMA}SocialMediaPosting`]: ["saved post or comment", "saved posts and comments"],
  },
};
/** Names that say nothing by themselves: a reading is called after what it measures. */
const UNNAMED: ReadonlySet<string> = new Set([`${NS.HEALTH}Observation`]);
const MAX_NAME = 60;

/** What holds other things together, or is kept for the importer alone: nobody would count these. */
export const UNCOUNTED: ReadonlySet<string> = new Set([
  MAIL_CLASSES.Conversation,
  MAIL_CLASSES.SiocThread,
  MAIL_CLASSES.Folder,
  `${NS.FEDCON}EmailMarkupState`,
]);

/** A date without a time is midnight UTC, so the day is read there too. */
const dayOf = (date: Date) => date.toISOString().slice(0, 10);
function span({ from, to }: PreviewKind): string {
  if (!from || !to) return "";
  const [first, last] = [dayOf(from), dayOf(to)];
  return ` (${first === last ? formatDay(first) : formatDays(first, last)})`;
}
const short = (name: string) =>
  name.length > MAX_NAME ? `${name.slice(0, MAX_NAME - 1).trimEnd()}…` : name;
function examples({ forClass, items, names }: PreviewKind, adapterId: string): string {
  if (!names.length || UNNAMED.has(forClass)) return "";
  // Google writes "Watched" before the title of every video.
  const said =
    adapterId === "google-takeout" && forClass === `${SCHEMA}WatchAction`
      ? names.map((name) => name.replace(/^Watched (?=\S)/, ""))
      : names;
  const quoted = listCopy(said.map((name) => `“${short(name)}”`));
  return names.length < items ? `, such as ${quoted}` : `: ${quoted}`;
}

/** One line for each kind of thing. Kinds without a name of their own are counted together. */
export function contentsCopy({ kinds, skipped, unread }: FilePreview, adapterId: string): string[] {
  const lines: string[] = [];
  let other = 0;
  for (const kind of kinds) {
    if (UNCOUNTED.has(kind.forClass)) continue;
    const noun = OWN_NOUNS[adapterId]?.[kind.forClass] ?? NOUNS[kind.forClass];
    if (!noun) {
      other += kind.items;
      continue;
    }
    const count = kind.items.toLocaleString("en-GB");
    lines.push(
      `${count} ${noun[kind.items === 1 ? 0 : 1]}${span(kind)}${examples(kind, adapterId)}`,
    );
  }
  if (other)
    lines.push(
      `${other.toLocaleString("en-GB")} ${lines.length ? "other " : ""}${other === 1 ? "item" : "items"}`,
    );
  if (skipped)
    lines.push(
      `${skipped.toLocaleString("en-GB")} that can't be read, so ${skipped === 1 ? "it is" : "they are"} left out`,
    );
  if (unread)
    lines.push(
      `${unread.toLocaleString("en-GB")} ${unread === 1 ? "file" : "files"} that can't be read, so ${unread === 1 ? "it is" : "they are"} left out`,
    );
  return lines;
}
