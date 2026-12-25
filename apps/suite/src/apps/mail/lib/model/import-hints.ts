// AUTHORED-BY Claude Opus 5.6
import type { Email } from "postal-mime";

/** What is known about a message besides its own text. */
export interface MailHints {
  /** The line that starts the message in a mailbox file: "From sender Mon Dec 21 10:00:00 2026". */
  separator?: string | undefined;
  /** The person's own addresses, lower case: what one of them wrote was sent, not received. */
  own?: ReadonlySet<string> | undefined;
  /** The folder a mailbox file is named after, such as Sent. */
  folder?: string | undefined;
  /** Saved by itself, so it was open already. */
  opened?: boolean | undefined;
  /** Another message already has the name this one gives itself, so it goes by its content. */
  renamed?: boolean | undefined;
}
const FOLDERS: readonly [RegExp, string][] = [
  [/^(?:sent|sent (?:items|mail|messages))$/, "Sent"],
  [/^(?:drafts?)$/, "Drafts"],
  [/^(?:trash|bin|deleted|deleted (?:items|messages))$/, "Trash"],
  [/^(?:junk|spam|junk (?:e-?mail|mail))$/, "Spam"],
  [/^(?:archives?|all mail)$/, "Archive"],
];
/** The folder that a mailbox file's name stands for, as mail apps name their files. */
export function folderNamed(file: string): string | undefined {
  const name = file
    .replace(/\.[a-z]+$/i, "")
    .replace(/[-_ ]*(?:\(\d+\)|\d+)$/, "")
    .replace(/[-_]/g, " ")
    .toLowerCase()
    .trim();
  return FOLDERS.find(([pattern]) => pattern.test(name))?.[1];
}

const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
const valid = (date: Date) => (Number.isFinite(date.getTime()) ? date : undefined);
/** The time in a mailbox separator, which is written in UTC unless it names another offset. */
function separatorDate(line: string): Date | undefined {
  const found =
    /\b([A-Z][a-z]{2}) +(\d{1,2}) +(\d{1,2}):(\d{2})(?::(\d{2}))?(?: +([+-]\d{4}|[A-Z]{1,5}))? +(\d{4})(?: +([+-]\d{4}))?/.exec(
      line,
    );
  if (!found) return undefined;
  const [, month = "", day, hours, minutes, seconds = "0", zone, year, after] = found;
  const at = MONTHS.indexOf(month.toLowerCase());
  if (at < 0) return undefined;
  const offset = /^([+-])(\d{2})(\d{2})$/.exec(after ?? zone ?? "");
  const shift = offset
    ? (offset[1] === "-" ? -1 : 1) * (Number(offset[2]) * 60 + Number(offset[3]))
    : 0;
  return valid(
    new Date(
      Date.UTC(
        Number(year),
        at,
        Number(day),
        Number(hours),
        Number(minutes) - shift,
        Number(seconds),
      ),
    ),
  );
}
const header = (email: Email, name: string) =>
  email.headers.find(({ key }) => key === name)?.value ?? "";
const ZONE = /[+-]\d\d:?\d\d\b|\b(?:UTC?|GMT|[ECMP][SD]T)\b|\dZ\b/i;
/**
 * When a message was sent: its own Date, or else when the last server received it, or else the
 * time in the mailbox file. A message with none of them is kept without a date.
 */
export function sentDate(email: Email, separator?: string): Date | undefined {
  const written = email.date ? valid(new Date(email.date)) : undefined;
  const line = header(email, "date");
  // A date that doesn't name its zone means the same moment on every computer.
  if (written && !ZONE.test(line)) return valid(new Date(`${line} +0000`)) ?? written;
  if (written) return written;
  for (const { key, value } of email.headers) {
    if (key !== "received") continue;
    const received = valid(new Date(value.slice(value.lastIndexOf(";") + 1).trim()));
    if (value.includes(";") && received) return received;
  }
  return separator === undefined ? undefined : separatorDate(separator);
}

/** Thunderbird's own marks, a hexadecimal number in the mailbox file. */
const MOZILLA = { read: 0x1, starred: 0x4, deleted: 0x8 };
/** Where a message without Gmail's labels goes, and whether it was read. */
export function filing(
  email: Email,
  hints: MailHints & { own: ReadonlySet<string> },
): { labels: string[]; read: boolean } {
  const isOwn = (address: string | undefined) => !!address && hints.own.has(address.toLowerCase());
  const marks = /^\s*[0-9a-f]{4,8}\s*$/i.test(header(email, "x-mozilla-status"))
    ? Number.parseInt(header(email, "x-mozilla-status"), 16)
    : undefined;
  const marked = (mark: number) => marks !== undefined && (marks & mark) !== 0;
  const sent = hints.folder === "Sent" || isOwn(email.from?.address);
  const recipients = [...(email.to ?? []), ...(email.cc ?? [])].flatMap((to) => to.group ?? [to]);
  const labels = [
    ...(marked(MOZILLA.deleted)
      ? ["Trash"]
      : hints.folder && hints.folder !== "Sent"
        ? [hints.folder]
        : // A note to oneself was sent and received.
          !sent || recipients.some((to) => isOwn(to.address) && hints.folder === undefined)
          ? ["Inbox"]
          : []),
    ...(sent ? ["Sent"] : []),
    ...(marked(MOZILLA.starred) ? ["Starred"] : []),
  ];
  return {
    labels,
    read:
      marked(MOZILLA.read) || /R/.test(header(email, "status")) || sent || hints.opened === true,
  };
}
