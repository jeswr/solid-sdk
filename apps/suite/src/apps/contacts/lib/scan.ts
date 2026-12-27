// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
/** What the text in a scanned code means for an address book. Nothing here opens an address. */
import { phoneToStore, secureContactUrl, shownPhone } from "./form-schema";
import { duplicateContacts, previewContacts, readContacts } from "./import-export";
import type { ContactData, Snapshot } from "./model";
import type { PhoneRegion } from "./phone";

/** More than the largest QR code holds, which is 7,089 digits. */
const MAX_TEXT = 8000;
const MAX_LINK = 2000;
const MAX_NAME = 500;
/** The part of a code shown back to the person. */
const MAX_SHOWN = 80;

export type Scanned =
  /** `more` counts the other people in the same code, who are left out. */
  | { kind: "person"; data: ContactData; more: number; labels?: readonly string[]; photo?: string }
  /** Not a person. `message` says what the code holds instead. */
  | { kind: "other"; message: string };

const other = (message: string): Scanned => ({ kind: "other", message });
const DAMAGED = other(
  "This code should hold a contact, but it can't be read. It may be cut short or damaged.",
);

/** Text from a code as one short line, without characters that could disguise it. */
function shown(text: string): string {
  const line = text.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim();
  const letters = [...line];
  return letters.length > MAX_SHOWN ? `${letters.slice(0, MAX_SHOWN).join("")}…` : line;
}

/** A vCard's first person, read as an imported file would be. */
function person(vcard: string, region: PhoneRegion | undefined): Scanned {
  const source = readContacts(vcard, region);
  const people = source.cards.filter((card) => !card.details.members);
  const [row] = previewContacts({ ...source, cards: people.slice(0, 1) }, [], region).rows;
  // Empty lists and names say nothing about anyone.
  if (!row || !/[:[]"[^"]/.test(JSON.stringify(row.data))) return DAMAGED;
  return {
    kind: "person",
    data: row.data,
    more: people.length - 1,
    labels: row.labels,
    ...(row.photo && { photo: row.photo }),
  };
}

const oneLine = (value: string) => value.replace(/[\r\n]+/g, " ").trim();
/** A value as vCard text, so that it can't start a line of its own. */
const text = (value: string) =>
  value
    .trim()
    .replace(/[\\;,]/g, "\\$&")
    .replace(/\r\n|\r|\n/g, "\\n");
const card = (lines: readonly string[]) =>
  ["BEGIN:VCARD", "VERSION:3.0", ...lines, "END:VCARD", ""].join("\r\n");

/** Splits where `mark` isn't escaped with a backslash. The escapes stay. */
function split(value: string, mark: "," | ";"): string[] {
  const parts = [""];
  for (const [piece] of value.matchAll(/\\[\s\S]|[\s\S]/g))
    if (piece === mark) parts.push("");
    else parts[parts.length - 1] += piece;
  return parts;
}
const plain = (value: string) => value.replace(/\\([\s\S])/g, "$1").trim();
/** The fields of a MECARD or MATMSG code, in order: `N:Fern,Ada;TEL:…;;`. */
const fields = (body: string) =>
  split(body, ";").flatMap((part) => {
    const at = part.indexOf(":");
    return at > 0 ? [[part.slice(0, at).trim().toUpperCase(), part.slice(at + 1)] as const] : [];
  });

/** MECARD, which many phones write, as the vCard it stands for. */
function meCard(body: string): string {
  const lines: string[] = [];
  for (const [name, value] of fields(body)) {
    const whole = plain(value);
    if (!whole) continue;
    if (name === "N") {
      const [family = "", ...given] = split(value, ",").map(plain);
      const first = given.filter(Boolean).join(" ");
      lines.push(`FN:${text(first ? `${first} ${family}` : family)}`);
      if (first) lines.push(`N:${text(family)};${text(first)};;;`);
    } else if (name === "ADR") {
      const parts = split(value, ",").map(plain);
      // PO box, room, street, town, region, postcode and country, or just an address.
      lines.push(
        parts.length === 7
          ? `ADR:${parts.map(text).join(";")}`
          : `ADR:;;${text(parts.filter(Boolean).join(", "))};;;;`,
      );
    } else if (name === "TEL" || name === "EMAIL" || name === "URL")
      lines.push(`${name}:${oneLine(whole)}`);
    else if (["NOTE", "BDAY", "NICKNAME", "ORG", "TITLE"].includes(name))
      lines.push(`${name}:${text(whole)}`);
  }
  return card(lines);
}

/** Someone known only by an email address or a phone number, whose name is still to be typed. */
function reachable(line: "EMAIL" | "TEL", value: string, region: PhoneRegion | undefined): Scanned {
  const found = person(card([`${line}:${oneLine(value)}`]), region);
  if (found.kind !== "person" || !found.data[line === "EMAIL" ? "emails" : "phones"]?.length)
    return other(
      line === "EMAIL"
        ? "This code holds an email address that isn't complete."
        : "This code holds a phone number that isn't complete.",
    );
  return { ...found, data: { ...found.data, name: "" } };
}
function decoded(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** A Solid account, or this suite's own link to add someone. */
function linked(value: string, origin: string, region: PhoneRegion | undefined): Scanned {
  if (value.length > MAX_LINK || !URL.canParse(value))
    return other("This code holds a web address that can't be read.");
  const url = new URL(value);
  const elsewhere = other(
    `This code holds a web address, not a person: ${shown(url.host)}. Contacts hasn't opened it.`,
  );
  if (url.origin === origin && url.pathname.replace(/\/+$/, "") === "/contacts/new") {
    const webId = url.searchParams.get("webid") ?? "";
    const name = (url.searchParams.get("name") ?? "").trim().slice(0, MAX_NAME);
    const email = url.searchParams.get("email") ?? "";
    const data: ContactData = { name };
    if (isAccount(webId)) data.webId = webId;
    const reached = email ? reachable("EMAIL", email, region) : undefined;
    if (reached?.kind === "person" && reached.data.emails) data.emails = reached.data.emails;
    return data.webId || data.emails || name ? { kind: "person", data, more: 0 } : elsewhere;
  }
  // Phones and posters write HTTPS:// in capitals, which makes a smaller code.
  const account = /^https?:/.test(value) ? value : url.href;
  return isAccount(account)
    ? { kind: "person", data: { name: "", webId: account }, more: 0 }
    : elsewhere;
}
/** An address of someone, not of a page: it ends in a name such as #me. */
const isAccount = (value: string) =>
  value.length <= MAX_LINK && secureContactUrl(value) && /#[\p{L}\p{N}_][^/]*$/u.test(value);

/** What other codes begin with, and what they are for. */
const OTHER_CODES: readonly [RegExp, string][] = [
  [/^WIFI:/i, "This code is for joining a Wi-Fi network, not for a person."],
  [/^BEGIN:(?:VCALENDAR|VEVENT)/i, "This code holds a calendar event, not a person."],
  [/^geo:/i, "This code holds a place on a map, not a person."],
  // A secret, so it isn't shown.
  [/^otpauth(?:-migration)?:/i, "This code is for an authenticator app, not for a person."],
];

/** Reads a code's text. `origin` is this suite's own, for links that it makes itself. */
export function readScan(
  code: string,
  { origin, region }: { origin: string; region?: PhoneRegion | undefined },
): Scanned {
  const value = code.replace(/^\uFEFF/, "").trim();
  if (!value) return other("This code is empty.");
  if (value.length > MAX_TEXT) return other("This code holds too much to be one person.");
  if (/^BEGIN:VCARD/i.test(value)) return person(value, region);
  if (/^MECARD:/i.test(value)) return person(meCard(value.slice(7)), region);
  if (/^https?:/i.test(value)) return linked(value, origin, region);
  const mail = /^mailto:([^?,]*)/i.exec(value)?.[1];
  if (mail !== undefined) return reachable("EMAIL", decoded(mail), region);
  if (/^MATMSG:/i.test(value))
    return reachable(
      "EMAIL",
      plain(fields(value.slice(7)).find(([name]) => name === "TO")?.[1] ?? ""),
      region,
    );
  const phone = /^(?:tel|sms|smsto):([^?:]*)/i.exec(value)?.[1];
  if (phone !== undefined) return reachable("TEL", decoded(phone), region);
  if (/^[^\s@:/]+@[^\s@:/]+\.[^\s@:/]+$/.test(value)) return reachable("EMAIL", value, region);
  for (const [start, message] of OTHER_CODES) if (start.test(value)) return other(message);
  if (/^[a-z][a-z\d+.-]*:\S+$/i.test(value))
    return other("This code opens another app. It doesn't hold a person.");
  return other(`This code holds text, not a person: “${shown(value)}”`);
}

/** The people in the address book who may be this one. */
export function alreadyKnown(
  data: ContactData,
  people: readonly Snapshot<ContactData>[],
  region?: PhoneRegion,
): Snapshot<ContactData>[] {
  const sameEmail = new Set(
    duplicateContacts(
      data,
      people.map((known) => known.data),
      false,
    ),
  );
  // Compare both sides as the form stores them, including the extension. A local number may
  // have been stored before the address book knew which country it belonged to.
  const number = (value: string) => phoneToStore(shownPhone(value), { region });
  const phones = new Set(data.phones?.map(number));
  phones.delete(undefined);
  return people.filter(
    (known) =>
      sameEmail.has(known.data) ||
      (!!data.webId && known.data.webId === data.webId) ||
      (phones.size > 0 && known.data.phones?.some((phone) => phones.has(number(phone)))),
  );
}
