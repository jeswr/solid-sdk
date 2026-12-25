// AUTHORED-BY Claude Opus 5.6
import { birthdayOrUndefined } from "@jeswr/solid-task-model/contacts";
import type { VCardDetail } from "./types";

/** Any full date in a leap year will do to name a day that has no year. */
const LEAP_YEAR = "2000";
const written = (date: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-GB", { ...options, month: "long", timeZone: "UTC" }).format(
    new Date(`${date}T00:00:00Z`),
  );

/**
 * A date from an address book: `date` (`YYYY-MM-DD`) when it is a whole one, and how to write it
 * for a person. A day without a year (`monthDay`, `--MM-DD`) comes as `--0102`, or in 1604 from
 * an iPhone.
 */
export function readDate(value: string): { date?: string; monthDay?: string; text: string } {
  const raw = value.trim();
  const [, year, month, day] = /^(\d{4}|-)-?(\d{2})-?(\d{2})(?:[T ].*)?$/.exec(raw) ?? [];
  const known = year !== undefined && year !== "-" && year !== "1604";
  const date = birthdayOrUndefined(`${known ? year : LEAP_YEAR}-${month}-${day}`);
  if (!date) return { text: raw };
  return known
    ? { date, text: written(date, { day: "numeric", year: "numeric" }) }
    : { monthDay: `--${month}-${day}`, text: written(date, { day: "numeric" }) };
}

const sentence = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

const GENERIC =
  /^(?:|other|custom|home|work|business|cell|mobile|iphone|phone|fax|pager|main|voice|email|pref|internet)$/;

/** What a type says that the ones below hold, or that says nothing about the phone or email. */
const HELD = new Set(
  (
    "work business workfax home homefax cell mobile iphone fax pager text video textphone " +
    "voice phone email pref internet other custom msg x400"
  ).split(" "),
);
/**
 * The types a contact can keep of a phone or email, as the model names them. `own` is a name the
 * person gave it, such as "Summer house", which no type can hold.
 */
export function channelTypes(
  types: readonly string[],
  label = "",
): { types: string[]; own?: string } {
  const words = label.toLowerCase().split(/[ _]/);
  const own = !words.every((word) => GENERIC.test(word));
  const said = new Set([
    ...types.flatMap((type) => (own && type === label.toLowerCase() ? [] : type.split(/[ _]/))),
    ...(own ? [] : words),
  ]);
  const any = (...names: string[]) => names.some((name) => said.has(name));
  const found = [
    any("work", "business", "workfax") && "work",
    any("home", "homefax") && "home",
    any("cell", "mobile", "iphone") && "mobile",
    any("fax", "workfax", "homefax") && "fax",
    any("pager") && "pager",
    any("text") && "text",
    any("video") && "video",
    any("textphone") && "textphone",
  ].filter((type) => type !== false);
  // "Main", or a car phone: nothing here can say so, and the note can.
  const unusual = own ? undefined : [...said].find((word) => word && !HELD.has(word));
  if (unusual) return { types: found, own: sentence(unusual) };
  return { types: found, ...(own ? { own: sentence(label) } : {}) };
}

/** What the types say about a phone or email, such as "Work mobile", or undefined for nothing. */
export function channelName(
  channel: "phone" | "email",
  types: readonly string[],
  label = "",
): string | undefined {
  const words = label.toLowerCase().split(/[ _]/);
  // The person's own name for it says more than a type.
  if (!words.every((word) => GENERIC.test(word))) return `${sentence(label)} (${channel})`;
  const said = new Set([...types.flatMap((type) => type.split(/[ _]/)), ...words]);
  const any = (...names: string[]) => names.some((name) => said.has(name));
  const place = any("work", "business") ? "work " : any("home") ? "home " : "";
  const device = any("fax", "workfax", "homefax")
    ? "fax"
    : any("pager")
      ? "pager"
      : any("cell", "mobile")
        ? "mobile"
        : "";
  if (channel === "phone" && device)
    return sentence(place || device !== "mobile" ? `${place}${device}` : "mobile phone");
  if (place) return sentence(`${place}${channel}`);
  return any("main") ? `Main ${channel}` : undefined;
}

const NAMES: Record<string, string> = {
  "X-ABDATE": "Date",
  "X-ABRELATEDNAMES": "Related person",
  "X-ABADR": "Address",
  "X-MS-CARDPICTURE": "Business card",
  "X-SOCIALPROFILE": "Profile",
  "X-SKYPE-USERNAME": "Skype",
  "X-GOOGLE-TALK": "Google Talk",
  AGENT: "Assistant",
  GEO: "Location",
  IMPP: "Messaging",
  KEY: "Security key",
  LANG: "Language",
  RELATED: "Related person",
  ROLE: "Role",
  TZ: "Time zone",
};
/** These are named by what they are of: "Spouse: Jo", "Twitter: https://…". */
const NAMED_BY_TYPE = new Set([
  "X-ABDATE",
  "X-ABRELATEDNAMES",
  "X-SOCIALPROFILE",
  "DATE",
  "IMPP",
  "OTHER",
  "RELATED",
]);
const DATES = new Set(["X-ABDATE", "X-ANNIVERSARY", "ANNIVERSARY", "DATE", "BDAY"]);

/** The name and value of a detail as a line in a note. */
export function describeDetail({ name, value, types, label }: VCardDetail): [string, string] {
  const type = types.find((type) => !/^(?:pref|internet|other|home|work)$/.test(type));
  const own = label ?? (NAMED_BY_TYPE.has(name) ? type : undefined);
  const chosen =
    own && !/^(?:other|custom)$/i.test(own)
      ? own
      : (NAMES[name] ?? name.replace(/^X-/, "").replace(/[-_]+/g, " "));
  return [
    // A property's name is all capitals; what a person wrote, or a column's title, mostly isn't.
    sentence(/^[A-Z ]{4,}$/.test(chosen) ? chosen.toLowerCase() : chosen),
    DATES.has(name) ? readDate(value).text : value.replace(/^(?:x-apple|xmpp|skype|aim):/i, ""),
  ];
}
