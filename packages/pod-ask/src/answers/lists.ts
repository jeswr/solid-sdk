// AUTHORED-BY Claude Opus 5.6
/** Lists and counts of one kind of thing, whether something is done, and all about a topic. */
import { longDay, onDay } from "../calendar.js";
import { type Corpus, type Entry, fact } from "../corpus.js";
import type { PodItemKind } from "../items.js";
import {
  amountOf,
  appName,
  assignee,
  briefly,
  capital,
  clean,
  dueOf,
  isOver,
  listed,
  quote,
  result,
  titleOf,
} from "../phrases.js";
import { stem, stemmed, words } from "../words.js";
import {
  type Answerer,
  about,
  during,
  having,
  inPeriod,
  occurrence,
  overlaps,
  typed,
} from "./common.js";
import { excerptOf } from "./passage.js";

const TASK_TALK =
  /\btasks?\b|\btodos?\b|\boverdue\b|\bchores?\b|\bneeds? doing\b|\b(?:need|have|want|got|supposed|left|still) to (?:do|finish)\b|\bwhat should i do\b|\b(?:is|are|what is) (?:left|due|outstanding)\b|\bdue\b|\bdeadlines?\b|\b(?:finish|finished|completed?|get done|got done)\b/u;

export const tasks: Answerer = ({ corpus, reading }) => {
  const { full, period, mentions } = reading;
  if (!TASK_TALK.test(full) || (reading.kind && reading.kind.one !== "task")) return undefined;
  if (/\bwhen\b|\bwhere\b|\bwhat time\b|\bhow long\b/u.test(full)) return undefined;
  const drop = stemmed(
    "task todo overdue due chore complet finish outstand open priority high urgent important low assign unfinish incomplet deadlin late list suppos job date",
  );
  const terms = reading.terms.filter((term) => !drop.has(term));
  const { now, today } = corpus.calendar;
  const overdue = /\boverdue\b|\blate\b|\bpast due\b|\bmissed\b/u.test(full);
  const done =
    !/\b(?:unfinished|incomplete|not (?:done|finished))\b/u.test(full) &&
    /\b(?:finished|completed?|get done|got done|have i done|did i do)\b/u.test(full);
  const undated = /\b(?:no|without a?) ?(?:due )?date\b/u.test(full);
  const urgent = /\b(?:high priority|urgent|important|top priority)\b/u.test(full);
  const [mention] = mentions;
  const names = new Set((mention?.people ?? []).map(({ tokens }) => tokens.join(" ")));
  const isTheirs = ({ item }: Entry) =>
    names.has(corpus.person(assignee(item, corpus) ?? "")?.tokens.join(" ") ?? "");
  const forThem =
    !!mention &&
    /\b(?:assigned|for|does|has|have|is|on)\b/u.test(full) &&
    corpus.entries.some((entry) => entry.item.kind === "task" && isTheirs(entry));
  const personal =
    /\b(?:do|must|should|can|did|have) i\b|\bi (?:need|have|must|should|am)\b|\bmy (?:tasks?|todos?|list)\b/u.test(
      full,
    );
  const late = (entry: Entry) =>
    !!entry.due && (entry.due.time ? entry.due.at < now.at : entry.due.day < today);
  const subject = forThem ? terms : reading.subject.filter((term) => !drop.has(term));
  const found = having(corpus, subject, ["task"])
    .map(({ entry }) => entry)
    .filter((entry) => !!entry.item.done === done)
    .filter((entry) => !forThem || isTheirs(entry))
    .filter((entry) => !personal || forThem || !assignee(entry.item, corpus))
    .filter((entry) => !overdue || late(entry))
    .filter((entry) => !undated || !entry.due)
    .filter(
      ({ item }) => !urgent || /^(?:high|urgent)$/iu.test(fact(item, "priority")?.value ?? ""),
    )
    .filter((entry) => !period || inPeriod(done ? entry.date : entry.due, period))
    .sort((a, b) =>
      done
        ? (b.date?.at ?? 0) - (a.date?.at ?? 0)
        : (a.due?.at ?? Number.POSITIVE_INFINITY) - (b.due?.at ?? Number.POSITIVE_INFINITY) ||
          a.item.title.localeCompare(b.item.title),
    );
  const topic = subject.length ? about(reading, subject) : "";
  const whose = forThem ? ` for ${clean(mention?.people[0]?.name ?? "", 80)}` : "";
  const state = overdue ? "overdue" : done ? "finished" : "open";
  const understood = `${capital(state)} ${urgent ? "high-priority " : ""}tasks${whose}${topic}${overdue ? ", due before now" : ""}${!overdue && period ? `, ${done ? "" : "due "}${period.label}` : ""}`;
  if (!found.length) {
    if (subject.length && !having(corpus, subject, ["task"]).length) return undefined;
    return result(
      "not-found",
      overdue
        ? `No tasks${whose}${topic} are overdue.`
        : `No ${state} tasks${whose}${topic}${period ? `${done ? "" : " are due"} ${period.label}` : ""}.`,
      [],
      understood,
    );
  }
  const parts = found.map((entry) => {
    const person = forThem ? undefined : assignee(entry.item, corpus);
    const date = done
      ? entry.date
        ? onDay(entry.date.day, today).replace(/^(yesterday|today).*/u, "$1")
        : ""
      : entry.due
        ? dueOf(entry, corpus)
        : "";
    const detail = [date, person ? `for ${person}` : ""].filter(Boolean).join(", ");
    return `${quote(titleOf(entry.item), 100)}${detail ? ` (${detail})` : ""}`;
  });
  const verb = found.length === 1 ? "is" : "are";
  const lead = done
    ? `You finished ${amountOf(found.length, "task")}${topic}${period ? ` ${period.label}` : ""}`
    : overdue
      ? `${capital(amountOf(found.length, "task"))}${whose}${topic} ${verb} overdue`
      : `${capital(amountOf(found.length, "task"))}${whose}${topic} ${verb} ${period ? `due ${period.label}` : "still to do"}`;
  return result(
    /\bhow many\b/u.test(full) ? "total" : "list",
    `${lead}: ${listed(parts, 5)}.`,
    found,
    understood,
  );
};

const AUXILIARY = new Set(
  "have has had did do does i we you he she they already yet ever been my our the a an to for of on in with it is are was were any".split(
    " ",
  ),
);
/** "Have I booked the flat?" is a question about a task. */
export const done: Answerer = ({ corpus, reading }) => {
  const { full } = reading;
  if (
    !/^(?:have|has|did|do i still|is|are|am i)\b/u.test(full) ||
    /\bhow\b|\bfree\b|\bbusy\b/u.test(full)
  )
    return undefined;
  const terms = words(reading.text)
    .filter(
      (word) =>
        !AUXILIARY.has(word) && !["done", "finished", "still", "need", "sorted"].includes(word),
    )
    .map(stem);
  if (terms.length < 2 && !/\b(?:done|finished|sorted)\b/u.test(full)) return undefined;
  if (!terms.length) return undefined;
  const found = having(corpus, terms, ["task"])
    .filter(({ score }) => score > 0.85)
    .sort((a, b) => b.score - a.score || a.entry.title.size - b.entry.title.size);
  const [first] = found;
  if (!first) return undefined;
  const { item, date } = first.entry;
  const name = quote(titleOf(item));
  const person = assignee(item, corpus);
  const { today } = corpus.calendar;
  const text = item.done
    ? `Yes, ${name} is done${date ? `. ${person ? "It was finished" : "You finished it"} ${onDay(date.day, today)}` : ""}.`
    : `Not yet. ${name} is still open${first.entry.due ? ` and is ${dueOf(first.entry, corpus)}` : ""}${person ? `. It is for ${person}` : ""}.`;
  return result("fact", text, [first.entry], `Whether a task${about(reading)} is done`);
};

const dateFor = (entry: Entry, corpus: Corpus, past: boolean) =>
  occurrence(entry, corpus, past)?.start ??
  entry.due ??
  entry.date ??
  corpus.calendar.read(entry.item.modified);

/** "Which notes mention Lisbon?", "How many contacts do I have?" */
export const list: Answerer = ({ corpus, reading }) => {
  const { full, kind, period, past } = reading;
  if (!kind) return undefined;
  const many = /\bhow many\b|\bnumber of\b|\bcount\b/u.test(full);
  const yes = /^(?:do|have|has|is|are|did|am) /u.test(full);
  if (
    !many &&
    !yes &&
    !/\b(?:which|what|list|show|find|any|all|open)\b/u.test(full) &&
    reading.full.split(" ").length > 4
  )
    return undefined;
  const filler = stemmed("count total sav own contain called call nam number open upcom book");
  const terms = reading.subject.filter((term) => !filler.has(term) || !!(kind.term === term));
  const time = kind.kinds.some((name) => ["event", "booking", "trip"].includes(name));
  const upcoming = time && !past && !period && !many;
  const found = having(corpus, terms, kind.kinds)
    .map(({ entry }) => entry)
    .filter((entry) => {
      if (period)
        return entry.spans.length
          ? entry.spans.some((span) => overlaps(span, period))
          : inPeriod(entry.due ?? entry.date ?? corpus.calendar.read(entry.item.modified), period);
      const span = occurrence(entry, corpus, false);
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
      `${yes ? "No. " : ""}Your pod has no ${upcoming && any ? `${kind.one} coming up` : kind.many}${subject}${during(period).replace(/^, /u, " ")}.`,
      [],
      understood,
    );
  }
  const { today } = corpus.calendar;
  const parts = unique.map((entry) => {
    const span = period
      ? entry.spans.find((candidate) => overlaps(candidate, period))
      : occurrence(entry, corpus, past);
    if (span && time)
      return briefly(entry, span, period?.from !== undefined && period.from === period.to, today);
    return kind.one === "contact" ? clean(entry.item.title, 80) : quote(titleOf(entry.item), 80);
  });
  const total = amountOf(unique.length, kind.one, kind.many);
  const lead = `${yes ? "Yes. " : ""}${yes || many || !subject ? "You have " : ""}${yes || many || !subject ? total : capital(total)}${upcoming ? " coming up" : ""}${subject ? (yes || many ? subject : ` ${unique.length === 1 ? "mentions" : "mention"} ${about(reading, topical).replace(/^ about /u, "")}`) : ""}${during(period).replace(/^, /u, " ")}`;
  return result(
    many ? "total" : "list",
    unique.length > 30 && many ? `${lead}.` : `${lead}: ${listed(parts, 5)}.`,
    unique,
    understood,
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
  media: ["photo or album", "photos and albums"],
};

const READABLE = new Set<PodItemKind>(["note", "document", "sheet", "slides", "recipe", "journal"]);

/** "Tell me about Lisbon", or only "Lisbon". */
export const topic: Answerer = ({ corpus, reading }) => {
  const { full, period } = reading;
  const bare =
    full.split(" ").length <= 3 &&
    !/^(?:what|when|where|who|why|how|which|is|are|do|did|can)\b/u.test(full);
  if (
    !bare &&
    !/\btell me\b|\b(?:any|every)thing (?:about|on)\b|\bwhat (?:do|have) (?:i|you|we) (?:know|have|got) (?:about|on)\b|\bwhat about\b|\bsummar\w+\b|\binformation (?:about|on)\b|\bmentions?\b/u.test(
      full,
    )
  )
    return undefined;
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
