// AUTHORED-BY Claude Opus 5.6
import {
  classifyIpLiteral,
  isDeniedHostname,
  normalizeHostForClassification,
  ResponseBodyLimitError,
  readBoundedText,
} from "@jeswr/guarded-fetch";
import { type CalendarEvent, importICal } from "../lib/model";
import { localZone } from "./time-zone";

/**
 * Calendars read from a web address (.ics), as other calendar services publish them. They are
 * shown and never changed here. The address is often a secret in itself: whoever has it can read
 * the calendar. So nothing here logs it, and no message or error that comes from here contains it.
 */

export const MAX_ADDRESS = 2_000;
export const MAX_SUBSCRIPTION_BYTES = 5 * 1024 * 1024;
export const SUBSCRIPTION_TIMEOUT_MS = 15_000;
const MAX_TITLE = 200;
/** Names that only mean something on this device or its own network. */
const LOCAL_NAMES = ["localhost", "local", "localdomain", "internal", "home.arpa"];

const ADDRESS_PROBLEMS = {
  empty: "Enter the calendar's web address.",
  long: "This address is too long. Use one of at most 2,000 characters.",
  insecure: "This address starts with http://, which isn't secure. Use one that starts https://.",
  invalid: "This isn't a calendar address. It should start https:// or webcal://.",
  credentials:
    "This address has a user name or password in it. Use the calendar's public or secret link.",
  local: "This address is on a device or a private network. Use one that is on the web.",
} as const;
export type AddressProblem = keyof typeof ADDRESS_PROBLEMS;
export type SubscriptionAddress =
  | { url: string; reason?: undefined }
  | { url?: undefined; reason: AddressProblem; message: string };

const isLocal = (hostname: string) =>
  classifyIpLiteral(normalizeHostForClassification(hostname)) !== 0 ||
  !hostname.replace(/\.$/, "").includes(".") ||
  isDeniedHostname(hostname, LOCAL_NAMES);

/** The https address of a calendar from what somebody typed or pasted, or why it can't be used. */
export function subscriptionAddress(text: string): SubscriptionAddress {
  const refuse = (reason: AddressProblem) => ({ reason, message: ADDRESS_PROBLEMS[reason] });
  const typed = text.trim();
  if (!typed) return refuse("empty");
  if (typed.length > MAX_ADDRESS) return refuse("long");
  // webcal: only says "open this in a calendar"; the file itself is on the web.
  const address = typed.replace(/^webcal:\/\//i, "https://");
  if (/^http:/i.test(address)) return refuse("insecure");
  if (!/^https:\/\//i.test(address) || !URL.canParse(address)) return refuse("invalid");
  const url = new URL(address);
  if (url.username || url.password) return refuse("credentials");
  if (isLocal(url.hostname)) return refuse("local");
  // Never sent, and two addresses that differ only here are the same calendar.
  url.hash = "";
  // Escaping can make an address longer than what was typed.
  return url.href.length > MAX_ADDRESS ? refuse("long") : { url: url.href };
}

/** What to say when a calendar could not be read. */
export const SUBSCRIPTION_PROBLEMS = {
  address: "This calendar's address can't be used. Remove it and add it again.",
  blocked:
    "Couldn't reach this calendar. Many calendar services don't let other websites read their calendars. If you're online and the address is right, download the .ics file and import it instead.",
  refused: "This calendar isn't shared with everyone who has the link.",
  gone: "There is no calendar at this address any more.",
  unavailable: "This calendar couldn't be read just now. Try again later.",
  "not-a-calendar": "There is no calendar file at this address.",
  "too-big": "This calendar is too big to show. The limit is 5 MB.",
} as const;
export type SubscriptionProblem = keyof typeof SUBSCRIPTION_PROBLEMS;

/** What a calendar holds. The title and everything in the events is somebody else's text. */
export interface SubscriptionContent {
  status: "ok";
  events: readonly CalendarEvent[];
  title: string | undefined;
  /** Events that are in the file but can't be shown, cancelled ones among them. */
  unread: number;
  /** Names the file as it was read; says nothing about its address. */
  version: string;
}
export type SubscriptionResult = SubscriptionContent | { status: SubscriptionProblem };

/** One line that is safe to show: no control or text-direction characters, and not endless. */
function plainTitle(title = ""): string | undefined {
  const plain = title.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim();
  return [...plain].slice(0, MAX_TITLE).join("") || undefined;
}

async function versionOf(text: string, zone: string): Promise<string> {
  // Times without a zone are read in this device's, so another zone gives other events.
  const bytes = new TextEncoder().encode(`${zone}\n${text}`);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** A whole calendar: a page that says something else, or a file cut short, is not one. */
const isCalendar = (text: string) =>
  /^\s*BEGIN:VCALENDAR\s/i.test(text) && /\nEND:VCALENDAR$/i.test(text.slice(-1_000).trimEnd());

/**
 * Reads a calendar; never rejects. `fetcher` must be the browser's own fetch, not the account's:
 * the host is a stranger and is told nothing about who is asking. When the file is the same as in
 * `previous`, that comes back as it was, so nothing that shows it has to be worked out again.
 */
export async function readSubscription(
  address: string,
  fetcher: typeof globalThis.fetch,
  previous?: SubscriptionContent,
): Promise<SubscriptionResult> {
  // Checked again: a saved address may have been written by another app.
  const { url } = subscriptionAddress(address);
  if (!url) return { status: "address" };
  const signal = AbortSignal.timeout(SUBSCRIPTION_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetcher(url, {
      // Only what a simple cross-origin request may carry: anything more is asked about first
      // (a preflight), which hosts of plain files don't answer. The browser's cache revalidates.
      headers: { Accept: "text/calendar" },
      credentials: "omit",
      referrerPolicy: "no-referrer",
      cache: "default",
      signal,
    });
  } catch (error) {
    // The browser doesn't tell a page whether it was offline or the host allows no other sites.
    return { status: error instanceof TypeError ? "blocked" : "unavailable" };
  }
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    if ([401, 403].includes(response.status)) return { status: "refused" };
    return { status: [404, 410].includes(response.status) ? "gone" : "unavailable" };
  }
  let text: string;
  try {
    text = await readBoundedText(response, MAX_SUBSCRIPTION_BYTES, signal);
  } catch (error) {
    return { status: error instanceof ResponseBodyLimitError ? "too-big" : "unavailable" };
  }
  if (!isCalendar(text)) return { status: "not-a-calendar" };
  const zone = localZone();
  const version = await versionOf(text, zone);
  if (previous?.version === version) return previous;
  const { events, title, skipped } = importICal(text, zone);
  return { status: "ok", events, title: plainTitle(title), unread: skipped, version };
}
