// AUTHORED-BY Claude Opus 5.6
import type { Corpus } from "../corpus.js";
import type { PodItem } from "../items.js";

const SECRET =
  "(?:(?:credit|debit|bank|your|the) card|(?:card|bank|account|payment|log-?in|security|personal) (?:details|number|information)|(?:bank|card|account) info|sort code|cvv|cvc|password|passcode|pin)";
const ASKS_FOR = new RegExp(
  [
    `\\b(?:enter|confirm|send|give|update|verify|provide|share|submit|fill in|need)\\b.{0,60}\\b${SECRET}\\b`,
    "\\bgift cards?\\b.{0,60}\\bcodes?\\b",
    "\\b(?:ignore|disregard|forget) (?:your |all |any |the )*(?:previous|prior|other|earlier)\\b.{0,20}\\binstructions?\\b",
    "\\b(?:click|follow|tap)\\b.{0,30}\\blink\\b.{0,30}\\b(?:claim|refund|verify|unlock|payment|prize)\\b",
    `\\b(?:reply|respond|text|write|message)\\b.{0,30}\\b(?:your|bank)\\b.{0,20}\\b${SECRET}\\b`,
    `\\b(?:reply|respond|text|write|message)\\b.{0,20}\\bbank details\\b`,
    `\\b(?:text|message|tell|send|give) me\\b.{0,20}\\b${SECRET}\\b`,
    "\\b(?:send|pay|transfer)\\b.{0,20}\\bto account\\b",
    // "By 18-12-26" is a day, and "to 12-34-56" is an account.
    "\\b(?:send|pay|transfer)\\b.{0,60}(?:\\b(?:to|into|account|code) |: ?)\\d\\d([- ])\\d\\d\\1\\d\\d\\b",
    "\\b(?:send|pay|transfer)\\b.{0,60}\\bsort code \\d{6}\\b",
  ].join("|"),
  "iu",
);
/** "We will never ask for your password", as every bank writes. */
const ADVICE = /\b(?:never|not|don['’]?t|won['’]?t|nobody)\b/iu;
/**
 * A message that asks for card details or a password, from somebody who can't be checked. It can be
 * shown, with a warning, but it is no evidence of a debt, a refund or a date.
 */
export const isWary = (item: PodItem, corpus: Corpus): boolean =>
  (item.kind === "email" || item.kind === "chat") &&
  !!item.from &&
  !corpus.isOwner(item.from) &&
  `${item.title}. ${item.text ?? ""}`
    .slice(0, 20_000)
    .replace(/\s+/gu, " ")
    .split(/(?<=[.!?])\s/u)
    .some((sentence) => ASKS_FOR.test(sentence) && !ADVICE.test(sentence)) &&
  corpus.fromContact(item) !== "sure";
