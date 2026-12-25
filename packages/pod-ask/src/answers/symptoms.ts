// AUTHORED-BY Claude Opus 5.6
/** The symptoms in Health's diary: which, when and how bad. Never what they mean. */
import { clockText, onDay } from "../calendar.js";
import { type Entry, fact } from "../corpus.js";
import { amountOf, capital, clean, listed, quote, result, timesText } from "../phrases.js";
import { type Answerer, asks, during, inPeriod } from "./common.js";

const isSymptom = ({ item }: Entry) => fact(item, "type")?.value === "symptom";
const LAST =
  /^when (?:did|was) (?:i last (?:have|get|had)|the last time i (?:had|got)|my last|my most recent) (?:an? |any |the )?(.+)$/u;
const OFTEN =
  /^how (?:often|many times) (?:do|did|have) i (?:have|had|get|got)(?: an?| any)? (.+)$|^how many (.+?)(?: (?:did|have) i (?:have|had|get|got|been having))?$|^how (?:often|many times) (?:have|did|do|was|am) i (?:been |feel |felt )?(.+?)(?: recently)?$/u;
const BAD = /^how (?:bad|severe|strong) (?:was|is|were) (?:my|the) (?:last |latest )?(.+)$/u;
const HAD = /^(?:have|did) i (?:had|have|get|got) (?:an? |any )?(.+)$/u;
const ALL =
  /^(?:what|which) (?:symptoms|side effects) (?:have|did|do) i (?:have|had|get|got|logged|recorded)$|^(?:what are |show me )?my symptoms$|^(?:have|did) i (?:had|have|get|got|logged|log) (?:any )?symptoms$/u;

const seriousness = ({ item }: Entry) => {
  const severity = fact(item, "severity")?.value;
  return severity ? ` (${clean(severity, 20)})` : "";
};

/** "When did I last have a headache?" */
export const symptoms: Answerer = (context) => {
  const { corpus, reading } = context;
  const { period } = reading;
  const { today } = corpus.calendar;
  const all = corpus.entries
    .filter((entry) => isSymptom(entry) && entry.date)
    .sort((a, b) => (b.date?.at ?? 0) - (a.date?.at ?? 0));
  if (!all.length) return undefined;
  const within = all.filter((entry) => !period || inPeriod(entry.date, period));
  const at = ({ date }: Entry) =>
    `${onDay(date?.day ?? "", today)}${date?.time ? ` at ${clockText(date.time)}` : ""}`;

  if (asks(context, ALL)) {
    const understood = `Symptoms in your diary${during(period)}`;
    if (!within.length)
      return result(
        "not-found",
        `Your health diary has no symptoms${period ? ` ${period.label}` : ""}.`,
        [],
        understood,
      );
    return result(
      "list",
      `Your health diary has ${amountOf(within.length, "symptom")}${period ? ` ${period.label}` : ""}: ${listed(
        within.map(
          (entry) =>
            `${clean(entry.item.title, 60).toLowerCase()} ${at(entry)}${seriousness(entry)}`,
        ),
        6,
      )}.`,
      within,
      understood,
    );
  }

  const text = reading.text.trim().replace(/[\s?.!,]+$/u, "");
  const patterns = [LAST, OFTEN, BAD, HAD];
  const which = text.length > 200 ? -1 : patterns.findIndex((pattern) => pattern.test(text));
  const pattern = patterns[which];
  if (!pattern) return undefined;
  const match = pattern.exec(text);
  const terms = corpus
    .stemsOf(match?.[1] ?? match?.[2] ?? match?.[3] ?? "")
    .filter((term) => term !== "recent" && term !== "recently");
  // "Bloated" is what the diary calls "Bloating".
  const has = (entry: Entry, term: string) =>
    entry.title.has(term) ||
    (term.length > 4 && [...entry.title].some((one) => one.slice(0, 5) === term.slice(0, 5)));
  const named = (entry: Entry) =>
    terms.length > 0 &&
    terms.every((term) => has(entry, term)) &&
    entry.title.size === terms.length;
  const known = all.find(named);
  // "When did I last have a haircut?" is for the others.
  if (!known || !asks(context, pattern)) return undefined;
  const found = within.filter(named);
  const name = clean(known.item.title, 60).toLowerCase();
  const understood = `${capital(name)} in your diary${during(period)}`;
  const [last] = found;
  if (!last)
    return result(
      "not-found",
      `Your health diary has no ${name}${period ? ` ${period.label}` : ""}. The last was ${at(known)}.`,
      [known],
      understood,
    );
  const note = last.item.text ? ` You wrote: ${quote(last.item.text, 160)}` : "";
  return pattern === OFTEN
    ? result(
        "total",
        `Your health diary has ${name} ${timesText(found.length)}${period ? ` ${period.label}` : ""}. The last was ${at(last)}${seriousness(last)}.`,
        found,
        understood,
      )
    : result(
        "fact",
        `${pattern === HAD ? "Yes. " : ""}The last ${name} in your health diary was ${at(last)}${seriousness(last)}.${note}`,
        [last],
        understood,
      );
};
