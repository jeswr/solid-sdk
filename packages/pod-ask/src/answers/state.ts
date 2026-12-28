// AUTHORED-BY Claude Opus 5.6
/** Yes or no about one thing: is it on, is it booked, is it done, who has it, and how old they are. */
import { daysBetween, longDay, onDay } from "../calendar.js";
import { type Corpus, type Entry, fact } from "../corpus.js";
import {
  amountOf,
  assignee,
  clean,
  dueOf,
  happening,
  isOver,
  join,
  listed,
  placeOf,
  quote,
  result,
  titleOf,
  whenOf,
} from "../phrases.js";
import { stemmed } from "../words.js";
import { type Answerer, asks, during, having, occurrence, overlaps } from "./common.js";
import { CANCELLED } from "./shifts.js";

/** What it is called or where it is filed has all these words. */
const called = ({ title, side }: Entry, terms: readonly string[]) =>
  terms.length > 0 && terms.every((term) => title.has(term) || side.has(term));

/** "Is Spanish on tonight?" is a no with the next one, when it is not. */
export const isOn: Answerer = (context) => {
  const { corpus, reading } = context;
  const { period, past } = reading;
  if (!period || past || reading.mentions.length) return undefined;
  const match = asks(
    context,
    /^(?:is|are) (?!(?:there|anything|something|everything|it|that|this|any|you|i|we|he|she|they)\b)(?:the |my |our )?(.+?) (?:still )?(?:on|happening|taking place|running|going ahead)$|^is there (?:a |an |any )?(?!thing\b|time\b|one\b)(.+?)$/u,
  );
  const terms = corpus.stemsOf(match?.[1] ?? match?.[2] ?? "");
  if (!match || !terms.length) return undefined;
  const { today } = corpus.calendar;
  const found = having(corpus, terms, ["event"])
    .map(({ entry }) => entry)
    .filter(({ title }) => terms.every((term) => title.has(term)));
  if (!found.length) return undefined;
  const hits = found.flatMap((entry) =>
    entry.spans.filter((span) => overlaps(span, period)).map((span) => ({ entry, span })),
  );
  const off = hits.filter(({ entry }) => CANCELLED.test(entry.item.title));
  const on = hits.filter((hit) => !off.includes(hit));
  const name = clean(match[1] ?? match[2] ?? "", 60);
  const understood = `Whether ${quote(name)} is on${during(period)}`;
  if (on.length)
    return result(
      "fact",
      `Yes. ${on
        .slice(0, 3)
        .map(({ entry, span }) => happening(entry, span, corpus))
        .join(" ")}`,
      on.map(({ entry }) => entry),
      understood,
      on,
    );
  const [next] = found
    .filter((entry) => !CANCELLED.test(entry.item.title))
    .flatMap((entry) => {
      const span = entry.spans.find((one) => !isOver(one, corpus));
      return span ? [{ entry, span }] : [];
    })
    .sort((a, b) => a.span.start.at - b.span.start.at);
  const coming = next
    ? ` The next is ${quote(titleOf(next.entry.item), 80)} ${whenOf(next.span, corpus)}${placeOf(next.entry.item)}.`
    : ` None is coming up${found[0]?.spans.at(-1) ? `: the last was ${onDay(found[0].spans.at(-1)?.start.day ?? today, today)}` : ""}.`;
  return result(
    "fact",
    off.length
      ? `No. Your calendar has ${quote(titleOf((off[0] as (typeof off)[number]).entry.item), 80)} ${period.label}.${coming}`
      : `No, it isn't in your calendar ${period.label}.${coming}`,
    [...off.map(({ entry }) => entry), ...(next ? [next.entry] : [])],
    understood,
    next ? [next] : [],
  );
};

const BOOKED =
  /^(?:have|did) (?:i|we) (?:already |actually )?(?:book|booked|reserve|reserved) (?:the |a |an |our |my |any )?(.+?)(?: already)?$|^(?:is|are) (?:the |our |my )?(.+?) (?:booked|reserved)(?: already)?$/u;
const DID =
  /^(?:have|has|did|is|are|was|were) (?:the |my |our )?(.+?) (?:get |got |been )?(?:gone out|go out|went out|sent(?: out| off)?|done|finished|sorted(?: out)?|ordered|posted|fixed|repaired|bought|signed|arranged|completed?|dealt with|taken care of)(?: already)?$|^(?:have|did) (?:i|we) (?:already |remember to |ever |actually )?(?:sort|sorted|order|ordered|send|sent|sign|signed|fix|fixed|cancel|cancelled|finish|finished|arrange|arranged|do|done|complete|completed|post|posted|clean|cleaned|water|watered) (?:out )?(?:the |my |our |a |an |some )?(.+?)$/u;
const LAST_DID =
  /^when (?:did|have) (?:i|we) (?:last )?(?:sort|order|send|sign|fix|cancel|finish|arrange|clean|water|do|change|replace) (?:out )?(?:the |my |our |a |an |some )?(.+?)(?: last)?$/u;

/** What a task has to say to answer for the verb: "Book flights" says nothing of cancelling them. */
const VERBS: readonly (readonly [RegExp, readonly string[]])[] = [
  [/\b(?:book\w*|reserv\w*)\b/u, stemmedList("book reserve")],
  [/\bcancel\w*\b/u, stemmedList("cancel end stop")],
  [/\b(?:sen[dt]|gone out|go out|went out|post\w*)\b/u, stemmedList("send post mail email")],
  [/\b(?:fix\w*|repair\w*)\b/u, stemmedList("fix repair mend")],
  [/\b(?:order\w*|bought)\b/u, stemmedList("order buy get")],
  [/\bsign\w*\b/u, stemmedList("sign")],
  [/\bclean\w*\b/u, stemmedList("clean wash tidy")],
  [/\bwater\w*\b/u, stemmedList("water")],
  [/\bchange\w*\b/u, stemmedList("change replace swap")],
  [/\breplace\w*\b/u, stemmedList("replace change swap")],
];
function stemmedList(words: string): readonly string[] {
  return [...stemmed(words)];
}

const ACTIONS = [
  ...VERBS.flatMap(([, verbs]) => verbs),
  ...stemmedList("call ring ask find check pay pack write plan read return collect print choose"),
];

/** "Have we booked the campsite?" and "Is the MOT done?" */
export const state: Answerer = (context) => {
  const { corpus, reading } = context;
  if (reading.period) return undefined;
  const text = reading.text
    .trim()
    .replace(/[\s?.!,]+$/u, "")
    .replace(/ yet$/u, "")
    .slice(0, 200);
  const pattern = [BOOKED, DID, LAST_DID].find((one) => one.test(text));
  const match = pattern?.exec(text);
  const terms = corpus.stemsOf(match?.[1] ?? match?.[2] ?? "").filter((term) => !SMALL.has(term));
  if (!match || !terms.length) return undefined;
  // "Has Bob finished?" is about him, and not about the task to call him.
  const people = new Set(reading.mentions.flatMap(({ stems }) => stems));
  if (terms.every((term) => people.has(term))) return undefined;
  const does = VERBS.find(([verb]) => verb.test(text))?.[1];
  const { now, today } = corpus.calendar;
  const understood = `Whether ${quote(clean(match[1] ?? match[2] ?? "", 60))} is ${pattern === BOOKED ? "booked" : "done"}`;
  const tasks = having(corpus, terms, ["task"])
    .map(({ entry }) => entry)
    .filter(({ title }) => terms.every((term) => title.has(term)))
    // "Tickets for the museum" has no verb, so it is a task to get them.
    .filter(
      ({ title }) =>
        !does || does.some((verb) => title.has(verb)) || !ACTIONS.some((verb) => title.has(verb)),
    )
    .sort((a, b) => (b.date?.at ?? 0) - (a.date?.at ?? 0));
  const [task, ...others] = tasks;
  if (pattern === LAST_DID) {
    const done = tasks.find(({ item, date }) => item.done && date);
    if (!done?.date) return undefined;
    context.claims.all();
    return result(
      "fact",
      `You finished the task ${quote(titleOf(done.item), 80)} ${onDay(done.date.day, today)}.`,
      [done],
      understood,
    );
  }
  const planned = having(corpus, terms, pattern === BOOKED ? ["booking", "trip"] : ["event"])
    .map(({ entry }) => entry)
    .filter(
      (entry) =>
        called(entry, terms) && !entry.item.occurrences && !CANCELLED.test(entry.item.title),
    )
    .flatMap((entry) => {
      const span = occurrence(entry, corpus, false);
      return span ? [{ entry, span }] : [];
    })
    .sort(
      (a, b) =>
        Number(isOver(a.span, corpus)) - Number(isOver(b.span, corpus)) ||
        a.span.start.at - b.span.start.at,
    );
  const [thing] = planned;
  if (pattern === BOOKED && thing && thing.entry.item.kind === "booking") {
    context.claims.all();
    // A task to book it that is open, beside a booking: both are said, because one of them is old.
    const open = tasks.find(({ item }) => !item.done);
    return result(
      "fact",
      `${open ? `Not yet, going by your tasks: ${quote(titleOf(open.item), 80)} is still open${open.due ? `, ${dueOf(open, corpus)}` : ""}. But your pod has a booking.` : "Yes."} ${happening(thing.entry, thing.span, corpus)}`,
      [thing.entry, ...(open ? [open] : [])],
      understood,
      [thing],
    );
  }
  if (task) {
    context.claims.all();
    const who = assignee(task.item, corpus);
    const said = ({ item, date }: Entry) =>
      item.done
        ? `${quote(titleOf(item), 80)} was ticked off${date ? ` ${onDay(date.day, today)}` : ""}`
        : `${quote(titleOf(item), 80)} is still open${who ? `, for ${who}` : ""}${task.due ? `, ${dueOf(task, corpus)}` : ""}`;
    return result(
      "fact",
      others.length
        ? `Going by your tasks: ${listed(tasks.map(said))}.`
        : `${task.item.done ? "Yes" : "Not yet"}. ${said(task)}.`,
      tasks,
      understood,
    );
  }
  if (pattern === DID && !does && thing && terms.every((term) => thing.entry.title.has(term))) {
    context.claims.all();
    return thing.span.start.at > now.at
      ? result(
          "fact",
          `Not yet. ${happening(thing.entry, thing.span, corpus)}`,
          [thing.entry],
          understood,
          [thing],
        )
      : result(
          "fact",
          `${happening(thing.entry, thing.span, corpus)} Your pod doesn't say more than that.`,
          [thing.entry],
          understood,
          [thing],
        );
  }
  return undefined;
};
const SMALL = stemmed("yet already out");

/** "Who's picking up the kids tomorrow?" */
export const whoDoes: Answerer = (context) => {
  const { corpus, reading } = context;
  if (reading.past) return undefined;
  const text = reading.text
    .trim()
    .replace(/[\s?.!,]+$/u, "")
    .slice(0, 200);
  const match =
    /^who (?:is|are|does|will|has|have) (?:be |got )?(?:doing |do |on |at )?(?:the |my |our )?(.+)$/u.exec(
      text,
    );
  if (!match || reading.mentions.length) return undefined;
  const drop = stemmed("kid kids child children up get getting take taking doing");
  const terms = corpus.stemsOf(match[1] ?? "").filter((term) => !drop.has(term));
  if (!terms.length) return undefined;
  const { today } = corpus.calendar;
  const period = reading.period ?? { from: today, label: "" };
  const hits = corpus.entries
    .filter(({ item, title }) => item.kind === "event" && terms.every((term) => title.has(term)))
    .flatMap((entry) =>
      entry.spans
        .filter((span) => overlaps(span, period) && (reading.period || !isOver(span, corpus)))
        .map((span) => ({ entry, span })),
    )
    .sort((a, b) => a.span.start.at - b.span.start.at);
  const [first] = hits;
  // "Who is the book club with?" is for the others: this is about a thing that somebody does.
  if (!first?.entry.item.people?.length || !/\b(?:pick|drop|collect|school|run|driv)/u.test(text))
    return undefined;
  context.claims.all();
  const shown = reading.period ? hits.slice(0, 7) : [first];
  const people = ({ item }: Entry) =>
    join(
      (item.people ?? []).map((name) =>
        corpus.isOwner(name) ? "you" : clean(corpus.person(name)?.name ?? name, 60),
      ),
    );
  return result(
    shown.length > 1 ? "list" : "fact",
    shown
      .map(({ entry, span }) => {
        const name = people(entry);
        return `${name.charAt(0).toUpperCase()}${name.slice(1)}. ${happening(entry, span, corpus)}`;
      })
      .join(" "),
    shown.map(({ entry }) => entry),
    `Who has ${quote(clean(match[1] ?? "", 60))}${during(reading.period)}`,
    shown,
  );
};

const AGE =
  /^how old (?:is|are) (?:my )?(.+?)(?: (?:turning|now|going to be(?: this year| next)?|on (?:his|her|their) (?:next )?birthday|this year))?$|^how old (?:will|does) (?:my )?(.+?) (?:be|turn)(?: (?:next|this year|on (?:his|her|their) (?:next )?birthday))?$|^(?:what age|which birthday) is (?:my )?(.+?)(?: turning)?$/u;
/** "How old is Mum?" and "Is Chris's birthday this month?" */
export const ages: Answerer = (context) => {
  const { corpus, reading } = context;
  const { full, mentions, period } = reading;
  const { today } = corpus.calendar;
  const text = full
    .trim()
    .replace(/[\s?.!,]+$/u, "")
    .slice(0, 200);
  const isAge = AGE.exec(text);
  const isDue = !!period && /^(?:is|was) .+ birthday\b/u.test(text) && !mentions[1];
  if (!isAge && !isDue) return undefined;
  const [mention, more] = mentions;
  if (more) return undefined;
  const relation = relationIn(text);
  // "How old is Maya's car?" is not about her, and "in 2030" is another age.
  const own = new Set([
    ...(mention?.stems ?? []),
    ...corpus.stemsOf(relation ?? ""),
    ...(isDue ? corpus.stemsOf("birthday") : []),
  ]);
  const about = isAge
    ? (isAge[1] ?? isAge[2] ?? isAge[3] ?? "")
    : text.replace(/^(?:is|was) /u, "");
  if (
    corpus
      .stemsOf(about.replace(/ birthday\b.*$/u, " birthday"))
      .some((term) => !own.has(term) && !/^(?:my|our|the|it|s)$/u.test(term)) ||
    (isAge && /['’]s? \S/u.test(about))
  )
    return undefined;
  if (isAge && period && ((period.from ?? today) > today || (period.to ?? today) < today))
    return undefined;
  const names = mention
    ? new Set(mention.people.map(({ name }) => corpus.person(name)?.name ?? name))
    : new Set([relation && relative(relation, corpus)].flatMap((name) => name || []));
  const people = corpus.entries.flatMap(({ item }) => {
    const born = names.has(corpus.person(item.title)?.name ?? "")
      ? corpus.calendar.read(fact(item, "birthday")?.value)?.day
      : undefined;
    return item.kind === "contact" && born ? [{ item, born }] : [];
  });
  const [one, other] = people;
  if (!one || other || one.born < "1890") return undefined;
  if (mention && isDue && reading.terms.some((term) => term !== "birthday")) return undefined;
  const { born } = one;
  const name = clean(one.item.title, 80);
  const year = Number(today.slice(0, 4));
  const had = today.slice(5) >= born.slice(5);
  const following = year + Number(had && today.slice(5) !== born.slice(5));
  const isLeap = following % 4 === 0 && (following % 100 !== 0 || following % 400 === 0);
  const next = `${following}${!isLeap && born.endsWith("-02-29") ? "-03-01" : born.slice(4)}`;
  const age = year - Number(born.slice(0, 4)) - Number(!had);
  const turns = Number(next.slice(0, 4)) - Number(born.slice(0, 4));
  const entry = corpus.entryOf(one.item) as Entry;
  const away = daysBetween(today, next);
  const coming = `${longDay(next, today)}${away > 0 && away <= 60 ? `, in ${amountOf(away, "day")}` : ""}`;
  if (isDue) {
    context.claims.all();
    // A past question is about the one just gone, which is not worked out here.
    if (reading.past) return undefined;
    const within = next >= (period?.from ?? today) && next <= (period?.to ?? "9999");
    return result(
      "fact",
      `${within ? "Yes" : "No"}. ${name}'s birthday is on ${coming}.`,
      [entry],
      `Whether ${name}'s birthday is ${period?.label}`,
    );
  }
  context.claims.all();
  const turning = /\b(?:turn\w*|will|going to be)\b/u.test(text);
  return result(
    "fact",
    turning
      ? `${name} turns ${turns} on ${coming}.`
      : away === 0
        ? `${name} is ${age} today.`
        : `${name} is ${age}, and turns ${turns} on ${coming}.`,
    [entry],
    `The age of ${name}`,
  );
};

const RELATIONS: Record<string, string> = {
  mum: "mum|mom|mother|mam",
  dad: "dad|father",
  sister: "sister",
  brother: "brother",
  wife: "wife",
  husband: "husband",
  partner: "partner|girlfriend|boyfriend|spouse",
  son: "son",
  daughter: "daughter",
  gran: "gran|grandma|grandmother|nan|nana",
  grandad: "grandad|grandpa|grandfather",
  boss: "boss|line manager",
};
/** Not "Theo's mum" or "her mum", who is somebody else's. */
const RELATION = new RegExp(
  `(?<!['’]s? |\\b(?:her|his|their) )\\b(${Object.values(RELATIONS).join("|")})\\b`,
  "u",
);
/** "mum", in a question that names nobody. */
export const relationIn = (text: string): string | undefined => RELATION.exec(text)?.[1];
/** The one contact whose note begins with this: "Mum. Type 2 diabetes." or "My sister." */
export function relative(relation: string, corpus: Corpus): string | undefined {
  const words = Object.values(RELATIONS).find((one) => one.split("|").includes(relation));
  if (!words) return undefined;
  const says = new RegExp(
    `^(?:my )?(?:(?:big|little|older|younger|twin|step|half) )?(?:${words})(?=$|\\s*[.,;:!(\\n–-]| and )`,
    "iu",
  );
  const found = corpus.entries.filter(
    ({ item }) =>
      item.kind === "contact" &&
      // "Ania's mum" is somebody else's.
      !/^\p{L}+['’]s\b/u.test(item.text ?? "") &&
      says.test(item.text ?? ""),
  );
  return found.length === 1 ? found[0]?.item.title : undefined;
}

/** "Who do I need to ring?" */
export const toRing: Answerer = (context) => {
  const { corpus } = context;
  if (
    context.reading.period ||
    !asks(
      context,
      /^who (?:do|should|must) (?:i|we) (?:(?:still )?(?:need|have|got) to )?(?:ring|call|phone|speak to|talk to)(?: back)?$|^(?:any|what|which) (?:phone )?calls (?:do i (?:need|have) to|to) make$/u,
    )
  )
    return undefined;
  const found = corpus.entries
    .filter(
      ({ item }) =>
        item.kind === "task" &&
        !item.done &&
        /^(?:ring|call|phone|telephone|speak to|talk to)\b/iu.test(item.title),
    )
    .sort((a, b) => (a.due?.day ?? "9999").localeCompare(b.due?.day ?? "9999"));
  if (!found.length) return undefined;
  const who = (entry: Entry) => {
    const name = assignee(entry.item, corpus);
    const notes = [...(entry.due ? [dueOf(entry, corpus)] : []), ...(name ? [`for ${name}`] : [])];
    return `${quote(titleOf(entry.item), 80)}${notes.length ? ` (${notes.join(", ")})` : ""}`;
  };
  return result(
    "list",
    `Going by your tasks: ${listed(found.map(who), 6)}.`,
    found,
    "Open tasks that are a call to somebody",
  );
};
