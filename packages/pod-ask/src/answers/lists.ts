// AUTHORED-BY Claude Opus 5.6
/** Lists and counts of one kind of thing, whether something is done, and all about a topic. */
import { longDay, onDay } from "../calendar.js";
import { type Corpus, type Entry, fact, type Span } from "../corpus.js";
import type { PodItemKind } from "../items.js";
import { measured } from "../measures.js";
import {
  amountOf,
  appName,
  assignee,
  briefly,
  capital,
  clean,
  dueOf,
  either,
  isOver,
  listed,
  quote,
  result,
  titleOf,
} from "../phrases.js";
import { stem, stemmed, stems, words } from "../words.js";
import {
  type Answerer,
  about,
  type Context,
  during,
  having,
  inPeriod,
  nameWords,
  occurrence,
  overlaps,
  STILL_TO_DO,
  typed,
} from "./common.js";
import { detailOf } from "./facts.js";
import { excerptOf, wrote } from "./passage.js";

const TASK_TALK =
  /\btasks?\b|\btodos?\b|\bnot (?:i |we |yet )*done\b|\boverdue\b|\bchores?\b|\bneeds? doing\b|\b(?:need|have|want|got|supposed|left|still) to (?:do|finish)\b|\bwhat should i do\b|\bwhat (?:else )?do (?:i|we) (?:still )?(?:need|have) to (?:buy|pay|get|order|book|send|sort|call)\b|\b(?:is|are|what is) (?:left|due|outstanding)\b|\bdue\b|\bdeadlines?\b|\bworking on\b|\b(?:finish|finished|completed?|get done|got done)\b/u;

/** What is asked for is not done yet, whatever else the question says about finishing. */
const OPEN =
  /\b(?:unfinished|incomplete|outstanding|left|still|(?:needs?|have|has|had|got|must|should|supposed) (?:\w+ )?(?:to|doing)|(?:must|should) (?:i|we)|to (?:be )?(?:do|done|finish|finished|complete|completed)|not (?:i |we |yet )*(?:done|finish|finished|complete|completed))\b/gu;
const DONE =
  /\b(?:finish|finished|completed?|done|get done|got done|ticked off|did (?:i|we) do|closed)\b/gu;

export const tasks: Answerer = ({ corpus, reading, claims }) => {
  const { full, period, mentions } = reading;
  if (!TASK_TALK.test(full) || (reading.kind && reading.kind.one !== "task")) return undefined;
  if (/\bwhen\b|\bwhere\b|\bwhat time\b|\bhow long\b/u.test(full)) return undefined;
  // Books and films are finished too.
  if (/\b(?:books|films|movies|shows|series|games) (?:have|did) (?:i|we)\b/u.test(full))
    return undefined;
  const drop = stemmed(
    "task todo overdue due chore complet finish outstand open priority high urgent important low medium assign unfinish incomplet deadlin late list supposed job date tick clos mention",
  );
  const { now, today } = corpus.calendar;
  const notLate = claims.says(/\bnot (?:yet )?(?:overdue|late|past due)\b/gu);
  const open = claims.says(OPEN);
  const finishing = claims.says(DONE);
  // "Are all my tasks done?" is answered by those that are not.
  const whether =
    finishing && !open && /^(?:is|are|have i) (?:\w+ )*?(?:all|every\w*)\b/u.test(full);
  claims.says(/\bevery\w*\b/gu);
  const done = finishing && !open && !whether;
  const overdue = !notLate && !done && claims.says(/\b(?:overdue|late|past due|missed)\b/gu);
  claims.says(
    /\b(?:tasks?|todos?|chores?|due|jobs?|list|deadlines?|supposed|open|assigned|my|make|or|and|(?<=an? |have |by )date)\b/gu,
  );
  claims.period();
  const undated = claims.says(
    /\b(?:no|without a?n?|(?:do|does|have) not (?:have|got) (?:an? |any )?) ?(?:due )?(?:date|deadline)s?\b/gu,
  );
  const withDate =
    !undated && claims.says(/\b(?:have|has|with) an? (?:due )?(?:date|deadline)\b/gu);
  const level = claims.says(/\b(?:high(?:est)? priority|urgent|important|top priority)\b/gu)
    ? "high"
    : claims.says(/\blow(?:est)? priority\b/gu)
      ? "low"
      : claims.says(/\bmedium priority\b/gu)
        ? "medium"
        : "";
  const inName = nameWords(corpus, reading);
  const working = claims.says(/\bworking on\b/gu);
  const kept = (term: string) =>
    (!drop.has(term) || inName.has(term)) && !(working && term === "work");
  const terms = reading.terms.filter(kept);
  const people = mentions.flatMap(({ people }) => people);
  const names = new Set(people.map(({ tokens }) => tokens.join(" ")));
  const isTheirs = ({ item }: Entry) =>
    names.has(corpus.person(assignee(item, corpus) ?? "")?.tokens.join(" ") ?? "");
  const forThem =
    mentions.length > 0 &&
    /\b(?:assigned|for|does|did|has|have|is|are|on)\b/u.test(full) &&
    corpus.entries.some((entry) => entry.item.kind === "task" && isTheirs(entry));
  if (working && mentions.length && !forThem) return undefined;
  const notTheirs = forThem && claims.says(/\bnot (?:assigned to|for)\b/gu);
  const personal =
    /\b(?:do|must|should|can|did|have) (?:i|we)\b|\b(?:i|we) (?:not )?(?:need|have|must|should|am|finish\w*|complet\w*|did)\b|\bmy (?:tasks?|todos?|list)\b|\b(?:to|for) me\b|\bam i working on\b/u.test(
      full,
    );
  const late = (entry: Entry) =>
    !!entry.due && (entry.due.time ? entry.due.at < now.at : entry.due.day < today);
  const subject = forThem ? terms : reading.subject.filter(kept);
  claims.terms(subject);
  if (forThem) claims.terms(mentions.flatMap(({ stems }) => stems));
  const related = having(corpus, subject, ["task"]).map(({ entry }) => entry);
  // Tasks of that name or project come before those that only have the words in their notes.
  const filed = claims.says(/\bmentions?\b/gu)
    ? []
    : related.filter(({ title, side }) =>
        subject.every((term) => title.has(term) || side.has(term)),
      );
  const found = (filed.length ? filed : related)
    .filter((entry) => !!entry.item.done === done)
    .filter((entry) => !forThem || isTheirs(entry) !== notTheirs)
    .filter((entry) => !personal || forThem || !assignee(entry.item, corpus))
    .filter((entry) => !overdue || late(entry))
    .filter((entry) => !notLate || !late(entry))
    .filter((entry) => !undated || !entry.due)
    .filter((entry) => !withDate || !!entry.due)
    .filter(({ item }) => {
      if (!level) return true;
      const priority = fact(item, "priority")?.value.toLowerCase() ?? "";
      return priority === level || (level === "high" && priority === "urgent");
    })
    .filter((entry) => !period || inPeriod(done ? entry.date : entry.due, period))
    .sort((a, b) =>
      done
        ? (b.date?.at ?? 0) - (a.date?.at ?? 0)
        : (a.due?.at ?? Number.POSITIVE_INFINITY) - (b.due?.at ?? Number.POSITIVE_INFINITY) ||
          a.item.title.localeCompare(b.item.title),
    );
  const topic = subject.length ? about(reading, subject) : "";
  const person = forThem ? either([...new Set(people.map(({ name }) => clean(name, 80)))]) : "";
  const whose = person ? `${notTheirs ? " not" : ""} for ${person}` : "";
  const state = overdue ? "overdue" : done ? "finished" : "open";
  const kind = level ? `${level}-priority ` : "";
  const understood = `${capital(state)} ${kind}tasks${whose}${topic}${overdue ? ", due before now" : ""}${notLate ? ", not overdue" : ""}${undated ? ", with no date" : ""}${!overdue && period ? `, ${done ? "" : "due "}${period.label}` : ""}`;
  if (!found.length) {
    // "Has Bob finished the labels?": what he wrote about them says more than having no task.
    const [told] =
      forThem && !notTheirs && done && subject.length && /^(?:has|have|did|is|are)\b/u.test(full)
        ? corpus.entries
            .filter(
              ({ item }) =>
                (item.kind === "chat" || item.kind === "email") &&
                names.has(corpus.person(item.from ?? "")?.tokens.join(" ") ?? "") &&
                subject.every((term) => stems(item.text ?? "").includes(term)),
            )
            .sort((a, b) => (b.date?.at ?? 0) - (a.date?.at ?? 0))
        : [];
    if (told) return result("excerpt", wrote(told, subject, corpus), [told], understood);
    if (!related.length && subject.length) return undefined;
    // "What have I finished this week?", when only somebody else has.
    const others =
      done && personal && !forThem && !/\bhow many\b/u.test(full)
        ? (filed.length ? filed : related)
            .filter(
              (entry) =>
                entry.item.done &&
                !!assignee(entry.item, corpus) &&
                (!period || inPeriod(entry.date, period)),
            )
            .sort((a, b) => (b.date?.at ?? 0) - (a.date?.at ?? 0))
        : [];
    if (others.length)
      return result(
        "list",
        `No finished tasks of your own${topic}${period ? ` ${period.label}` : ""}. Others finished ${listed(
          others.map(
            (entry) =>
              `${quote(titleOf(entry.item), 100)} (${assignee(entry.item, corpus)}${entry.date ? `, ${longDay(entry.date.day, today)}` : ""})`,
          ),
          5,
        )}.`,
        others,
        understood,
      );
    return result(
      "not-found",
      overdue
        ? `No ${kind}tasks${whose}${topic} are overdue.`
        : `No ${state} ${kind}tasks${whose}${topic}${period ? `${done ? "" : " are due"} ${period.label}` : ""}.`,
      [],
      understood,
    );
  }
  const parts = found.map((entry) => {
    const theirs = forThem && !notTheirs ? undefined : assignee(entry.item, corpus);
    const date = done
      ? entry.date
        ? onDay(entry.date.day, today).replace(/^(yesterday|today).*/u, "$1")
        : ""
      : entry.due
        ? dueOf(entry, corpus)
        : "";
    const detail = [date, theirs ? `for ${theirs}` : ""].filter(Boolean).join(", ");
    return `${quote(titleOf(entry.item), 100)}${detail ? ` (${detail})` : ""}`;
  });
  const passed = !!period?.to && period.to < today && !done;
  const verb = found.length === 1 ? (passed ? "was" : "is") : passed ? "were" : "are";
  const amount = amountOf(found.length, `${kind}task`);
  const during = period ? ` ${period.label}` : "";
  const lead = done
    ? personal && !forThem
      ? `You finished ${amount}${topic}${during}`
      : `${capital(amount)}${whose}${topic} ${verb} finished${during}`
    : overdue
      ? `${capital(amount)}${whose}${topic} ${verb} overdue`
      : `${capital(amount)}${whose}${topic} ${verb} ${period ? `due${during}` : notLate ? "still to do and not overdue" : "still to do"}`;
  return measured(
    result(
      /\bhow many\b/u.test(full) ? "total" : "list",
      `${whether ? "Not yet. " : ""}${lead}: ${listed(parts, 5)}.`,
      found,
      understood,
    ),
    { amount: found.length, exact: true },
  );
};

const AUXILIARY = new Set(
  "have has had did do does i we you he she they already yet ever been my our the a an to for of on in with it is are was were any not".split(
    " ",
  ),
);
/** "Have I booked the flat?" is a question about a task, and so is "Is the gate mended?". */
export const done: Answerer = ({ corpus, reading, claims }) => {
  const { full, mentions } = reading;
  if (
    !/^(?:have|has|did|do (?:i|we) still|is|are|am i|was|were)\b/u.test(full) ||
    /\bhow\b|\bfree\b|\bbusy\b/u.test(full)
  )
    return undefined;
  // "Do we still need the pump?" is about having it, and only a task to get it says so.
  const needs = STILL_TO_DO.test(full) && /\bstill need (?!to\b)/u.test(full);
  const finished = claims.says(/\b(?:done|finished|sorted|completed?)\b/gu);
  claims.says(/\b(?:still|need|yet)\b/gu);
  const terms = words(reading.text)
    .filter(
      (word) =>
        !AUXILIARY.has(word) && !["done", "finished", "still", "need", "sorted"].includes(word),
    )
    .map((word) => stem(word === "got" ? "get" : word));
  if (!terms.length) return undefined;
  const last = terms.at(-1);
  const names = new Set(mentions.flatMap(({ stems }) => stems));
  const found = having(corpus, terms, ["task"])
    // Named by its title. One word is only a name when it is the whole of it: "Pack".
    .filter(
      ({ entry: { title }, score }) =>
        score > 0.85 &&
        terms.some((term) => title.has(term) && !names.has(term)) &&
        (terms.length > 1 || finished || title.size === 1),
    )
    .filter(
      ({ entry: { item } }) => !needs || /^(?:buy|get|order|pick up|fetch)\b/iu.test(item.title),
    )
    // "Has the map launched?" is not about the cake for the launch, in the project of that map.
    .filter(({ entry: { item, title } }) => {
      const project = new Set(stems(item.group ?? ""));
      return (
        finished ||
        terms.includes([...title][0] as string) ||
        !terms.some((term) => !title.has(term) && project.has(term))
      );
    })
    // "Is the open day on Sunday?" is not about a task that has "open day" in it.
    .filter(
      ({ entry: { title } }) =>
        finished || !/^(?:is|are|am|was|were)\b/u.test(full) || [...title][0] === last,
    )
    .sort(
      (a, b) =>
        b.score - a.score ||
        a.entry.title.size - b.entry.title.size ||
        Number(!!a.entry.item.done) - Number(!!b.entry.item.done),
    );
  const [first] = found;
  if (!first) return undefined;
  // "Did Maya book the flat?" is not answered by "Choose a flat", which has the label "Book".
  const act = terms.find((term) => !names.has(term));
  const { item, date } = first.entry;
  const theirs = mentions.some(({ people }) =>
    people.some(({ name }) => name === corpus.person(assignee(item, corpus) ?? "")?.name),
  );
  // A task of their own that is still open does say "not yet", whatever it calls the thing to do.
  if (!finished && names.size && act && !first.entry.title.has(act) && (item.done || !theirs))
    return undefined;
  // "Did Bob order the cake?" is not answered by a task of somebody else.
  if (!theirs && [...names].some((term) => !first.entry.title.has(term))) return undefined;
  const name = quote(titleOf(item));
  const person = assignee(item, corpus);
  claims.terms(terms);
  const { today } = corpus.calendar;
  // The same thing done once before, such as the hotel for last year's trip.
  const before = item.done
    ? undefined
    : found.find(
        ({ entry }) =>
          entry.item.done && entry.item.title.toLowerCase() === item.title.toLowerCase(),
      )?.entry;
  const left = STILL_TO_DO.test(full);
  // "Pay Ruth" is done, and "Pay Ruth for December" is not.
  const open = item.done
    ? found.find(
        ({ entry }) =>
          !entry.item.done && entry.item.title.toLowerCase().startsWith(item.title.toLowerCase()),
      )?.entry
    : undefined;
  const text = item.done
    ? `${left ? "No" : "Yes"}, ${name} is done${date ? `. ${person ? "It was finished" : "You finished it"} ${onDay(date.day, today)}` : ""}.${open ? ` But ${quote(titleOf(open.item))} is still open${open.due ? ` and is ${dueOf(open, corpus)}` : ""}.` : ""}`
    : `${left ? "Yes" : "Not yet"}. ${name} is still open${first.entry.due ? ` and is ${dueOf(first.entry, corpus)}` : ""}${person ? `. It is for ${person}` : ""}.${before?.date ? ` An earlier one of the same name was finished ${onDay(before.date.day, today)}.` : ""}`;
  return result(
    "fact",
    text,
    [first.entry, ...(before ? [before] : []), ...(open ? [open] : [])],
    `Whether a task${about(reading)} is done`,
  );
};

const dateFor = (entry: Entry, corpus: Corpus, past: boolean) =>
  occurrence(entry, corpus, past)?.start ??
  entry.due ??
  entry.date ??
  corpus.calendar.read(entry.item.modified);

/** "Which contacts have a phone number?", and which have none. */
function withDetail(
  corpus: Corpus,
  { labels, noun }: { labels: readonly string[]; noun: string },
  claims: Context["claims"],
) {
  const none = claims.says(/\b(?:no|without|not have)\b/gu);
  claims.says(
    /\b(?:e-?mail|phone|mobile|postal|home|addresse?s?|number|birthday|organisation)\b/gu,
  );
  const found = corpus.entries
    .filter(({ item }) => item.kind === "contact" && !fact(item, ...labels) === none)
    .sort((a, b) => a.item.title.localeCompare(b.item.title));
  const what = `${none ? "no" : "an"} ${noun}`.replace(/^an (?![aeio])/u, "a ");
  const names = found.map(({ item }) => clean(item.title, 80));
  return result(
    found.length ? "list" : "not-found",
    found.length
      ? `${capital(amountOf(found.length, "contact"))} ${found.length === 1 ? "has" : "have"} ${what}: ${listed(names, 8)}.`
      : `None of your contacts has ${what}.`,
    found,
    `Contacts with ${what}`,
  );
}

/** "Which notes mention Lisbon?", "How many contacts do I have?" */
export const list: Answerer = ({ corpus, reading, claims }) => {
  const { full, kind, period, past } = reading;
  if (!kind) return undefined;
  const many = /\bhow many\b|\bnumber of\b|\bcount\b/u.test(full);
  const yes = /^(?:do|have|has|is|are|did|am) /u.test(full);
  // "Did Maya pay for the flights?" does not ask whether there are any.
  const exists =
    /^(?:(?:do|have) (?:i|we) (?:have|got)|(?:is|are) there|am i on|is .+ in my)\b/u.test(full);
  if (
    !many &&
    !yes &&
    !/\b(?:which|what|list|show|find|any|all|open)\b/u.test(full) &&
    reading.full.split(" ").length > 4
  )
    return undefined;
  if (yes && !exists) return undefined;
  const filler = stemmed("count total sav own contain called call nam number upcom");
  claims.says(
    /\b(?:mention(?:ed)?|made|make|take|took|count|total|saved|contain\w*|call(?:ed)?|named?|number|upcoming|own)\b/gu,
  );
  claims.period();
  if (kind.kinds.some((name) => name === "journal" || name === "note"))
    claims.says(/\b(?:write|wrote|written|say|said)\b/gu);
  // Every place in the pod is one that the owner has been to.
  const visited =
    kind.kinds.includes("place") && claims.says(/\bvisit(?:ed)?\b/gu) ? stem("visit") : undefined;
  const media = kind.kinds.includes("media");
  const terms = reading.subject.filter(
    (term) =>
      term !== visited &&
      !(media && term === stem("take")) &&
      (!filler.has(term) || kind.term === term),
  );
  const time = kind.kinds.some((name) => ["event", "booking", "trip"].includes(name));
  const upcoming = time && !past && !period && !many;
  const before = time && past && !period;
  if (before) claims.says(/\b(?:last|previous|recent|most recent|recently)\b/gu);
  /** The times that it takes place in the period, and for the past only those that have begun. */
  const held = ({ spans }: Entry) =>
    spans.filter(
      (span) =>
        (!period || overlaps(span, period)) && (!past || span.start.at <= corpus.calendar.now.at),
    );
  const found = having(corpus, terms, kind.kinds)
    .map(({ entry }) => entry)
    .filter((entry) => {
      if (period && time) return held(entry).length > 0;
      if (period)
        return entry.spans.length
          ? entry.spans.some((span) => overlaps(span, period))
          : inPeriod(entry.due ?? entry.date ?? corpus.calendar.read(entry.item.modified), period);
      const span = occurrence(entry, corpus, false);
      if (before) return entry.spans.some(({ start }) => start.at <= corpus.calendar.now.at);
      return !upcoming || !!(span && !isOver(span, corpus));
    });
  const at = (entry: Entry) =>
    (period ? entry.spans.find((span) => overlaps(span, period))?.start : undefined) ??
    dateFor(entry, corpus, past);
  found.sort(
    (a, b) =>
      ((at(a)?.at ?? 0) - (at(b)?.at ?? 0)) * (time && !past ? 1 : -1) ||
      a.item.title.localeCompare(b.item.title),
  );
  const wanted = kind.one === "contact" ? detailOf(full) : undefined;
  if (wanted) return withDetail(corpus, wanted, claims);
  if (kind.one === "contact") found.sort((a, b) => a.item.title.localeCompare(b.item.title));
  // One flight in Trips and in Calendar is one flight.
  const unique = time
    ? found.filter(
        (entry, index) =>
          !found.some(
            (other, position) =>
              position !== index &&
              other.item.kind !== entry.item.kind &&
              entry.item.kind === "event" &&
              at(other)?.day === at(entry)?.day &&
              [...entry.title].some((term) => other.title.has(term)),
          ),
      )
    : found;
  const topical = terms.filter((term) => term !== kind.term);
  const subject = topical.length ? about(reading, topical) : "";
  const understood = `${capital(upcoming ? `upcoming ${kind.many}` : kind.many)}${subject}${during(period)}`;
  if (!unique.length) {
    const any = corpus.entries.some(({ item }) => kind.kinds.includes(item.kind));
    // Recipes may be kept as notes, and a word that is nowhere has its own answer.
    if (terms.length && (!any || !terms.every((term) => corpus.knows(term)))) return undefined;
    if (upcoming && terms.length) return undefined;
    return result(
      "not-found",
      `I found no ${upcoming && any ? `${kind.one} coming up` : before && any ? `past ${kind.many}` : kind.many}${subject}${during(period).replace(/^, /u, " ")} in your pod.`,
      [],
      understood,
    );
  }
  const { today } = corpus.calendar;
  // A stand-up on three days of a week is three meetings.
  const times = unique
    .flatMap((entry): { entry: Entry; span?: Span }[] => {
      const spans = time && period ? held(entry) : [occurrence(entry, corpus, past)];
      return spans.map((span) => ({ entry, ...(span ? { span } : {}) }));
    })
    .sort((a, b) => (time && period ? (a.span as Span).start.at - (b.span as Span).start.at : 0));
  const parts = times.map(({ entry, span }) => {
    if (span && time)
      return briefly(entry, span, period?.from !== undefined && period.from === period.to, today);
    return kind.one === "contact" ? clean(entry.item.title, 80) : quote(titleOf(entry.item), 80);
  });
  // Photos are also kept together, and the album is what a person looks for.
  const albums =
    kind.term === "photo" && topical.length
      ? having(corpus, topical, ["media"])
          .map(({ entry }) => entry)
          .filter(({ item }) => fact(item, "type")?.value === "album")
      : [];
  const total = amountOf(times.length, kind.one, kind.many);
  const lead = `${yes ? "Yes. " : ""}${yes || many || !subject ? "You have " : ""}${yes || many || !subject ? total : capital(total)}${upcoming ? " coming up" : ""}${subject ? (yes || many ? subject : ` ${unique.length === 1 ? "mentions" : "mention"} ${about(reading, topical).replace(/^ about /u, "")}`) : ""}${during(period).replace(/^, /u, " ")}`;
  return measured(
    result(
      many ? "total" : "list",
      `${times.length > 30 && many ? `${lead}.` : `${lead}: ${listed(parts, 5)}.`}${
        albums.length
          ? ` There ${albums.length === 1 ? "is an album" : "are albums"} too: ${listed(albums.map(({ item }) => quote(titleOf(item), 80)))}.`
          : ""
      }`,
      [...unique, ...albums],
      understood,
    ),
    { amount: times.length, exact: true },
  );
};

const NOUNS: Partial<Record<PodItemKind, readonly [string, string?]>> = {
  event: ["event"],
  task: ["task"],
  contact: ["contact"],
  note: ["note"],
  document: ["document"],
  sheet: ["spreadsheet"],
  slides: ["presentation"],
  chat: ["message"],
  email: ["email"],
  transaction: ["payment"],
  booking: ["booking"],
  trip: ["trip"],
  journal: ["journal entry", "journal entries"],
  place: ["place"],
  recipe: ["recipe"],
  bookmark: ["bookmark"],
  media: ["photo, video or song", "photos, videos and songs"],
  health: ["health record"],
};

const READABLE = new Set<PodItemKind>(["note", "document", "sheet", "slides", "recipe", "journal"]);

/** "Tell me about Lisbon", or only "Lisbon". */
export const topic: Answerer = ({ corpus, reading, claims }) => {
  const { full, period } = reading;
  const bare =
    full.split(" ").length <= 3 &&
    !/^(?:what|when|where|who|why|how|which|is|are|do|did|can)\b/u.test(full);
  if (
    !bare &&
    !/\btell me\b|\b(?:any|every)thing (?:about|on)\b|\bwhat (?:do|have) (?:i|you|we) (?:know|have|got) (?:about|on)\b|\bwhat about\b|\bsummar\w+\b|\binformation (?:about|on)\b|^(?!did\b).*\bmentions?\b/u.test(
      full,
    )
  )
    return undefined;
  claims.says(/\b(?:know|summar\w+|information|mentions?)\b/gu);
  claims.period();
  const terms = reading.subject.filter(
    (term) => !["know", "summary", "summaris", "information"].includes(term),
  );
  if (!terms.length) return undefined;
  const hits = having(corpus, terms)
    .filter(
      ({ entry }) =>
        !period ||
        inPeriod(entry.date, period) ||
        entry.spans.some((span) => overlaps(span, period)),
    )
    .sort((a, b) => b.score - a.score || corpus.bm25(b.entry, terms) - corpus.bm25(a.entry, terms));
  if (!hits.length) return undefined;
  const entries = hits.map(({ entry }) => entry);
  const subject = quote(typed(reading, terms), 80);
  const understood = `Everything about ${subject}${during(period)}`;
  const inTitle = entries.filter(({ title }) => terms.every((term) => title.has(term)));
  const [only] = inTitle;
  if (only?.item.facts?.length && inTitle.length === 1 && only.item.kind !== "booking") {
    const facts = only.item.facts
      .filter(
        ({ label }) => !["type", "status", "part of", "from", "to"].includes(label.toLowerCase()),
      )
      .map(({ kind, label, value }) => {
        const day = kind === "date" ? corpus.calendar.read(value)?.day : undefined;
        return `${clean(label, 40)} ${day ? longDay(day, corpus.calendar.today) : clean(value, 100)}`;
      });
    if (facts.length)
      return result(
        "fact",
        `${quote(titleOf(only.item))} in ${appName(only.item.app)}: ${listed(facts, 6)}.`,
        entries.slice(0, 8),
        understood,
      );
  }
  if (only?.item.text && inTitle.length === 1 && READABLE.has(only.item.kind)) {
    const others = entries.length - 1;
    return result(
      "excerpt",
      `${excerptOf(only, terms, corpus)}${others ? ` ${capital(amountOf(others, "other thing"))} ${others === 1 ? "mentions" : "mention"} ${subject}.` : ""}`,
      [only, ...entries.filter((entry) => entry !== only)],
      understood,
    );
  }
  const counts = new Map<PodItemKind, number>();
  for (const { item } of entries) counts.set(item.kind, (counts.get(item.kind) ?? 0) + 1);
  const tally = [...counts]
    .sort((a, b) => b[1] - a[1])
    .map(([name, count]) =>
      amountOf(count, ...((NOUNS[name] ?? ["other item"]) as [string, string?])),
    );
  const upcoming = entries
    .flatMap((entry) => {
      const span = ["event", "booking", "trip"].includes(entry.item.kind)
        ? occurrence(entry, corpus, false)
        : undefined;
      return span && !isOver(span, corpus) ? [{ entry, span }] : [];
    })
    .sort((a, b) => a.span.start.at - b.span.start.at)[0];
  return result(
    "list",
    `${entries.length === 1 ? "One thing mentions" : `${capital(amountOf(entries.length, "thing"))} mention`} ${subject}: ${listed(tally, 6)}.${upcoming ? ` Coming up: ${briefly(upcoming.entry, upcoming.span, false, corpus.calendar.today)}.` : ""}`,
    [...new Set([...(upcoming ? [upcoming.entry] : []), ...entries])],
    understood,
  );
};
