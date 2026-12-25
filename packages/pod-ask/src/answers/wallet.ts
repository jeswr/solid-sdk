// AUTHORED-BY Claude Opus 5.6
/** Cards, tickets and papers: which there are, and which run out soon. */
import { addMonths, longDay } from "../calendar.js";
import { type Entry, fact } from "../corpus.js";
import {
  bookingType,
  clean,
  happening,
  isOver,
  listed,
  quote,
  result,
  titleOf,
} from "../phrases.js";
import { type Answerer, asks, during } from "./common.js";

const expiry = ({ item }: Entry) => fact(item, "expires")?.value.slice(0, 10) ?? "";
/** A card or paper says who gave it out; a payment or an event does not. */
const isCard = ({ item }: Entry) =>
  item.kind === "other" && !!fact(item, "issued by", "holder") && !!fact(item, "type");

const SOON =
  /^(?:do i have|have i got|are there|is there|is) (?:any(?:thing)?|some(?:thing)?)(?: (?:of )?(?:my )?(?:cards?|documents?|papers?|memberships?|tickets?|things?|policies|policy|ids?|credentials|certificates?))?(?: in my wallet)?(?: (?:that (?:is|are|will)|which (?:is|are)))? ?(?:about to |going to |due to )?(?:expir(?:es?|ing|ed)|run(?:s|ning)? out|end(?:s|ing)?)(?: soon)?$|^(?:what|which)(?: (?:of )?(?:my )?(?:cards?|documents?|papers?|memberships?|tickets?|things?|policies|certificates?))?(?: do i have)?(?: that)?(?: is| are| will)? ?(?:about to |going to )?(?:expir(?:es?|ing|ed)|run(?:s|ning)? out|need(?:s)? (?:renewing|to be renewed))(?: soon| next| first)?$|^what do i (?:need|have) to renew(?: soon)?$|^(?:have|are) any of my (?:cards?|documents?|papers?|memberships?) (?:about to expire|expired|expiring)(?: soon)?$/u;
/** "Do I have any documents expiring soon?" */
export const expiring: Answerer = (context) => {
  const { corpus, reading } = context;
  // "What expires in January?" is a plain question about dates, which another answer has.
  if (
    !/\b(?:any\w*|soon|next|first|about|renew\w*|due)\b/u.test(context.reading.full) ||
    !asks(context, SOON)
  )
    return undefined;
  const { today } = corpus.calendar;
  const { period, full } = reading;
  const all = corpus.entries
    .filter((entry) => /^\d{4}-\d\d-\d\d$/u.test(expiry(entry)))
    .sort((a, b) => expiry(a).localeCompare(expiry(b)));
  if (!all.length) return undefined;
  const gone = all.filter((entry) => expiry(entry) < today);
  const expired = /\bexpired\b/u.test(full);
  const ahead = all.filter((entry) => expiry(entry) >= today);
  const limit = period?.to ?? addMonths(today, 3);
  const found = expired
    ? gone.filter(
        (entry) =>
          (!period?.from || expiry(entry) >= period.from) &&
          (!period?.to || expiry(entry) <= period.to),
      )
    : ahead.filter(
        (entry) => expiry(entry) <= limit && (!period?.from || expiry(entry) >= period.from),
      );
  const said = (entry: Entry) =>
    `${quote(titleOf(entry.item), 80)} (${longDay(expiry(entry), today)})`;
  const range = period ? period.label : "in the next three months";
  const understood = `Cards and papers that ${expired ? "have expired" : "expire"}${expired ? during(period) : ` ${range}`}`;
  const old = !expired && gone.length ? ` Already past: ${listed(gone.map(said))}.` : "";
  // "Which one first?" asks for one of them.
  const [soonest] = ahead;
  if (soonest && !expired && !period && /\b(?:first|next|soonest)\b/u.test(full))
    return result(
      "fact",
      `${quote(titleOf(soonest.item), 80)} expires on ${longDay(expiry(soonest), today)}.${old}`,
      [soonest, ...(old ? gone : [])],
      "The next card or paper to expire",
    );
  if (found.length)
    return result(
      "list",
      `${expired ? "These have expired" : `These run out ${range}`}: ${listed(found.map(said), 6)}.${old}`,
      [...found, ...(old ? gone : [])],
      understood,
    );
  const [next] = ahead;
  return result(
    old || (next && !expired) ? "fact" : "not-found",
    `${expired ? "None of your cards and papers has expired" : `None of your cards and papers runs out ${range}`}.${next ? ` The next one is ${said(next)}.` : ""}${old}`,
    [...(next ? [next] : []), ...(old ? gone : [])],
    understood,
  );
};

const TYPES: readonly (readonly [RegExp, RegExp, string])[] = [
  [/\btickets?\b/u, /ticket|pass$/iu, "tickets"],
  [/\bmembership/u, /member/iu, "memberships"],
  [/\bloyalty\b|\bpoints cards?\b|\bstore cards?\b/u, /loyalty/iu, "loyalty cards"],
  [/\binsurances?\b|\bpolic(?:y|ies)\b/u, /insurance/iu, "insurance policies"],
  [
    /\bcertificates?\b|\bqualifications?\b|\bcredentials?\b/u,
    /certificate|credential/iu,
    "certificates",
  ],
  [
    /\bids?\b|\bidentity\b|\bidentification\b|\bofficial documents\b/u,
    /passport|identity|licen[cs]e|residence/iu,
    "identity papers",
  ],
  [/\bcards?\b/u, /card|member|licen[cs]e/iu, "cards"],
];
/** "What tickets do I have?", "What's in my wallet?" */
export const inWallet: Answerer = (context) => {
  const { corpus, reading } = context;
  if (reading.period || reading.past) return undefined;
  if (
    !asks(
      context,
      /^what (?:is|do i have|have i got) in my wallet$|^(?:what|which) (?:kinds? of )?(?:(?:loyalty|membership|store|points|identity|library|official|insurance) )*(?:tickets?|cards?|memberships?|polic(?:y|ies)|insurances?|certificates?|qualifications?|credentials|ids?|identification|documents)(?: (?:do i have|have i got|am i (?:carrying|holding)))(?: in my wallet)?$|^(?:show me |list )(?:all )?my (?:(?:loyalty|membership) )?(?:tickets|cards|memberships|certificates)$/u,
    )
  )
    return undefined;
  const { full } = reading;
  // "What documents do I have?" means what was written, unless it says which.
  if (/\bdocuments\b/u.test(full) && !/\bofficial\b|\bwallet\b/u.test(full)) return undefined;
  const cards = corpus.entries.filter(isCard);
  if (!cards.length) return undefined;
  const [, type, name] =
    /\bwallet\b/u.test(full) && !/\bcards?\b|\btickets?\b/u.test(full)
      ? []
      : (TYPES.find(([word]) => word.test(full)) ?? []);
  const { today } = corpus.calendar;
  const found = cards
    .filter(({ item }) => !type || type.test(fact(item, "type")?.value ?? ""))
    .sort((a, b) => a.item.title.localeCompare(b.item.title));
  const journeys =
    name === "tickets"
      ? corpus.entries
          .filter((entry) => ["flight", "train", "bus", "ferry"].includes(bookingType(entry.item)))
          .flatMap((entry) => {
            const span = entry.spans.find((one) => !isOver(one, corpus));
            return span ? [{ entry, span }] : [];
          })
          .sort((a, b) => a.span.start.at - b.span.start.at)
      : [];
  const what = name ?? "cards and papers";
  if (!found.length && !journeys.length)
    return result("not-found", `Your wallet has no ${what}.`, [], `The ${what} in your wallet`);
  const parts = found.map((entry) => {
    const ends = expiry(entry);
    const kind = clean(fact(entry.item, "type")?.value ?? "", 40).replace(/-/gu, " ");
    const extra = [
      type || entry.item.title.toLowerCase().includes(kind) ? "" : kind,
      ends ? `${ends < today ? "expired" : "until"} ${longDay(ends, today)}` : "",
    ].filter(Boolean);
    return `${quote(titleOf(entry.item), 80)}${extra.length ? ` (${extra.join(", ")})` : ""}`;
  });
  return result(
    "list",
    `${found.length ? `Your wallet has ${listed(parts, 12)}.` : ""}${journeys.length ? ` You have booked: ${journeys.map(({ entry, span }) => happening(entry, span, corpus)).join(" ")}` : ""}`.trim(),
    [...found, ...journeys.map(({ entry }) => entry)],
    `The ${what} in your wallet`,
    journeys,
  );
};
