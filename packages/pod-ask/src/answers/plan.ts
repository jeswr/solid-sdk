// AUTHORED-BY Claude Opus 5.6
/** What to do first, what is new, and the lists that people keep: to bring, buy, give and read. */
import { addDays } from "../calendar.js";
import { type Entry, fact, isDraft, passages } from "../corpus.js";
import {
  amountOf,
  capital,
  clean,
  dueOf,
  isOver,
  listed,
  quote,
  result,
  titleOf,
  whenOf,
} from "../phrases.js";
import { isStop, stem, stemmed, stems } from "../words.js";
import { type Answerer, asks, during, having, inPeriod, occurrence, typed } from "./common.js";
import { isOwn } from "./gaps.js";
import { linesOf, prose } from "./passage.js";

const at = ({ date }: Entry) => date?.at ?? 0;
const newest = (a: Entry, b: Entry) => at(b) - at(a);
const isHigh = ({ item }: Entry) => /^(?:high|urgent)$/iu.test(fact(item, "priority")?.value ?? "");

const FIRST =
  /^(?:what|which)(?: task| thing)?(?: is| are) (?:my |the )?(?:most )?(?:urgent|important|pressing|(?:top |highest |main |biggest )?priorit(?:y|ies))(?: (?:tasks?|things?|one|thing to do|things to do|to do))?$|^what are my (?:most (?:urgent|important|pressing) )(?:tasks|things to do)$|^what should i (?:do|tackle|work on|focus on|concentrate on|start with|prioriti[sz]e|start|begin with|look at)(?: (?:first|next|now))+$|^what should i (?:focus on|concentrate on|prioriti[sz]e|tackle|start with|work on)$|^(?:what|which (?:one|task)) needs (?:doing|my attention|attention)(?: (?:first|most|now))+$|^what needs (?:my )?attention$|^(?:is there |have i )?(?:anything|something) (?:that )?(?:i have |i am )?(?:forgotten|forgetting|missed|missing)$|^(?:have i forgotten|am i forgetting|did i forget)(?: to do)? (?:anything|something)(?: to do)?$|^what (?:have i forgotten|am i forgetting|did i forget)(?: to do)?$|^(?:am i|is there anything i am) (?:behind(?: on (?:anything|my tasks))?|late (?:with|on|for))$/u;
/** "What's most urgent?", from the dates and the priority that the tasks have. */
export const priorities: Answerer = (context) => {
  const { corpus, reading } = context;
  if (!asks(context, FIRST)) return undefined;
  const { period, full } = reading;
  const { now, today } = corpus.calendar;
  if (period?.to && period.to < today) return undefined;
  const until = period?.to;
  const own = corpus.entries
    .filter((entry) => isOwn(entry, corpus))
    .sort((a, b) => (a.due?.at ?? 0) - (b.due?.at ?? 0));
  const forgot = /\bforg|\bmiss|\bbehind\b|\blate\b/u.test(full);
  const late = own.filter(({ due }) => due && (due.time ? due.at < now.at : due.day < today));
  const dueOn = (day: string) =>
    own.filter((entry) => entry.due?.day === day && !late.includes(entry));
  const soon = [...dueOn(today), ...(until && until <= today ? [] : dueOn(addDays(today, 1)))];
  const high = own.filter(
    (entry) =>
      isHigh(entry) &&
      !late.includes(entry) &&
      !soon.includes(entry) &&
      (!until || (entry.due && entry.due.day <= until)),
  );
  // "Next week" is more than what is urgent now.
  const later = until
    ? own.filter(
        (entry) =>
          entry.due &&
          entry.due.day >= (period?.from ?? today) &&
          entry.due.day <= until &&
          !late.includes(entry) &&
          !soon.includes(entry) &&
          !high.includes(entry),
      )
    : [];
  const undated = forgot ? own.filter(({ due }) => !due) : [];
  const understood = `Your open tasks by date and priority${during(period)}`;
  const say = (entry: Entry) =>
    `${quote(titleOf(entry.item), 80)}${isHigh(entry) ? " (high priority)" : ""}`;
  const dated = (entry: Entry) => `${quote(titleOf(entry.item), 80)} (${dueOf(entry, corpus)})`;
  const [todays, tomorrows] = [dueOn(today), soon.filter((entry) => entry.due?.day !== today)];
  // The ones that somebody marked come first among those of one day.
  const ranked = (entries: readonly Entry[]) =>
    [...entries].sort((a, b) => Number(isHigh(b)) - Number(isHigh(a)));
  const parts = [
    late.length ? `Overdue: ${listed(late.map(dated), 5)}.` : "",
    todays.length ? `Due today: ${listed(ranked(todays).map(say), 5)}.` : "",
    tomorrows.length ? `Due tomorrow: ${listed(ranked(tomorrows).map(say), 5)}.` : "",
    high.length ? `High priority after that: ${listed(high.map(dated), 4)}.` : "",
    later.length ? `Also due ${period?.label}: ${listed(later.map(dated), 5)}.` : "",
    undated.length
      ? `With no date: ${listed(
          undated.map((entry) => quote(titleOf(entry.item), 80)),
          4,
        )}.`
      : "",
  ].filter(Boolean);
  const found = [...late, ...ranked(todays), ...ranked(tomorrows), ...high, ...later, ...undated];
  if (!found.length) {
    const [next] = own.filter(({ due }) => due);
    return result(
      next ? "fact" : "not-found",
      `None of your tasks is overdue, due today or tomorrow, or marked as high priority.${next ? ` The next one is ${dated(next)}.` : ""}`,
      next ? [next] : [],
      understood,
    );
  }
  return result(
    "list",
    `${forgot ? "I can only go by your tasks. " : ""}${parts.join(" ")}`,
    found,
    understood,
  );
};

const NEWS =
  /^what (?:did|have) i miss(?:ed)?$|^what is new(?: with me)?$|^(?:is there |have i (?:got )?|do i have |did i get )?(?:any(?:thing)?|something) (?:new|news)(?: (?:for me|to read))?$|^any (?:new )?(?:updates?|messages|news)$|^(?:catch|bring) me up(?: to (?:speed|date))?$|^what is the latest$|^what has (?:happened|been happening|come in)(?: (?:while i was away|recently|lately))?$|^who has (?:been in touch|contacted me|written to me)$/u;
/** "What did I miss?": unread email, what others wrote in chats, and what became overdue. */
export const news: Answerer = (context) => {
  const { corpus, reading } = context;
  if (!asks(context, NEWS)) return undefined;
  const { today, now } = corpus.calendar;
  const period = reading.period ?? { from: addDays(today, -1), label: "since yesterday" };
  if (period.from && period.from > today) return undefined;
  const theirs = corpus.entries.filter(
    (entry) => entry.item.from && !corpus.isOwner(entry.item.from) && !isDraft(entry),
  );
  const status = ({ item }: Entry) => fact(item, "status")?.value.toLowerCase();
  const emails = theirs
    .filter(
      (entry) =>
        entry.item.kind === "email" &&
        (reading.period ? inPeriod(entry.date, period) : status(entry) === "unread"),
    )
    .sort(newest);
  const chats = theirs
    .filter(({ item, date }) => item.kind === "chat" && inPeriod(date, period))
    .sort(newest);
  const late = corpus.entries.filter(
    (entry) =>
      isOwn(entry, corpus) &&
      entry.due &&
      (entry.due.time ? entry.due.at < now.at : entry.due.day < today),
  );
  const from = (entry: Entry) => clean((entry.item.from ?? "").replace(/\s*\([^)]*\)$/u, ""), 60);
  const rooms = new Map<string, Entry>();
  for (const entry of chats) {
    const room = `${entry.item.group ?? ""} ${entry.item.from}`;
    if (!rooms.has(room)) rooms.set(room, entry);
  }
  const parts = [
    emails.length
      ? `${reading.period ? `${capital(amountOf(emails.length, "email"))} came in ${period.label}` : `You have ${amountOf(emails.length, "unread email")}`}: ${listed(
          emails.map((entry) => `${quote(titleOf(entry.item), 80)} from ${from(entry)}`),
          5,
        )}.`
      : "",
    chats.length
      ? `In chats ${period.label}: ${listed(
          [...rooms.values()].map(
            (entry) => `${from(entry)} wrote ${quote(entry.item.text ?? "", 90)}`,
          ),
          4,
        )}.`
      : "",
    late.length ? `Overdue: ${listed(late.map(({ item }) => quote(titleOf(item), 80)))}.` : "",
  ].filter(Boolean);
  const understood = `Email, chats and overdue tasks${during(period)}`;
  if (!parts.length)
    return result(
      "not-found",
      `Nothing new: no ${reading.period ? "" : "unread "}email, no chat messages ${period.label} and no overdue tasks.`,
      [],
      understood,
    );
  return result(
    "list",
    parts.join(" "),
    [...emails, ...rooms.values(), ...chats, ...late],
    understood,
  );
};

const BRING = /\b(?:bring|take|wear|pack)\b/iu;
/** "What should I bring to Carol's?", when what is written with the event says so. */
export const bringing: Answerer = (context) => {
  const { corpus, reading } = context;
  if (
    !asks(
      context,
      /^(?:what (?:do|should|must|shall|can|am) i (?:need to |have to |supposed to |meant to )?(?:bring|take|wear)(?: with me)?|(?:do i (?:need|have) to|should i) (?:bring|take) (?:anything|something))(?: (?:to|for|on|at) .+)?$/u,
    ) ||
    reading.past
  )
    return undefined;
  const drop = stemmed("bring take wear need suppose supposed meant pack");
  const terms = reading.subject.filter((term) => !drop.has(term));
  const { period } = reading;
  if (!terms.length && !period) return undefined;
  const events = having(corpus, terms, ["event", "trip"])
    .flatMap(({ entry }) => {
      const span = occurrence(entry, corpus, false, period);
      return span &&
        !isOver(span, corpus) &&
        terms.every((term) => entry.title.has(term) || entry.side.has(term))
        ? [{ entry, span }]
        : [];
    })
    .sort((a, b) => a.span.start.at - b.span.start.at);
  const said = events.flatMap(({ entry, span }) => {
    const lines = passages(entry.item.text ?? "").filter((line) => BRING.test(line));
    return lines.length ? [{ entry, span, lines }] : [];
  });
  if (!said.length) return undefined;
  const shown = terms.length ? said.slice(0, 1) : said;
  return result(
    "fact",
    shown
      .map(({ entry, span, lines }) =>
        `${quote(titleOf(entry.item), 80)} ${whenOf(span, corpus)} says: ${quote(lines.join(" "), 300)}.`.replace(
          /([.!?])”\.$/u,
          "$1”",
        ),
      )
      .join(" "),
    shown.map(({ entry }) => entry),
    `What to bring to ${listed(shown.map(({ entry }) => quote(titleOf(entry.item), 60)))}`,
    shown,
  );
};

const WRITTEN = new Set(["note", "document", "sheet"]);
/** The boxes that are not ticked, or every line of a list that has none. */
function linesLeft({ item }: Entry): string[] {
  if (item.checks?.length) return item.checks.flatMap(({ done, text }) => (done ? [] : [text]));
  return passages(item.text ?? "")
    .map((line) => line.replace(/^[-*•]\s+/u, ""))
    .filter((line) => line !== item.title && !/^#/u.test(line));
}
const BUYING =
  /^(?:buy|order|purchase|pick up|collect)\b|^(?:get|find) (?:(?:some|a|an|more|new)\b|\S+$)|\b(?:presents?|gifts?)\b/iu;
const SHOPPING_LIST = /\bshopping\b|\bgrocer(?:y|ies)\b|\bto buy\b/iu;

/** "What do I need to buy?" */
export const shopping: Answerer = (context) => {
  const { corpus, reading } = context;
  if (
    reading.past ||
    !asks(
      context,
      /^what (?:else )?(?:do|should|must) (?:i|we) (?:still )?(?:need |have |want )?(?:to )?(?:buy|pick up|order|shop for|get (?:from|at) the (?:shops?|supermarket|store|market))$|^what (?:do|have) (?:i|we) (?:need|got to get) from the (?:shops?|supermarket|store|market)$|^what is on (?:my|the|our) (?:shopping|grocery|groceries) list$|^(?:(?:show me |read me )?(?:my|the|our) )?(?:shopping|grocery) list$|^(?:do i have|is there) an(?:y|ything) (?:shopping|on my shopping list)(?: to (?:do|buy))?$/u,
    )
  )
    return undefined;
  const { period } = reading;
  const lists = corpus.entries.filter(
    ({ item }) => WRITTEN.has(item.kind) && SHOPPING_LIST.test(item.title),
  );
  const left = lists.flatMap((entry) => {
    const lines = linesLeft(entry);
    return lines.length ? [{ entry, lines }] : [];
  });
  const toBuy = corpus.entries
    .filter(
      (entry) =>
        isOwn(entry, corpus) &&
        (BUYING.test(entry.item.title) || SHOPPING_LIST.test(entry.item.group ?? "")) &&
        (!period || inPeriod(entry.due, period)),
    )
    .sort(
      (a, b) => (a.due?.at ?? Number.POSITIVE_INFINITY) - (b.due?.at ?? Number.POSITIVE_INFINITY),
    );
  const understood = `Shopping lists and tasks to buy something${during(period)}`;
  if (!left.length && !toBuy.length)
    return result(
      "not-found",
      `Your pod has no ${lists.length ? "unticked lines on a shopping list" : "shopping list"}, and none of your open tasks says to buy something${period ? ` ${period.label}` : ""}.`,
      [],
      understood,
    );
  return result(
    "list",
    [
      ...left.map(
        ({ entry, lines }) =>
          `${quote(titleOf(entry.item), 60)} has ${listed(
            lines.map((line) => clean(line, 60)),
            10,
          )}.`,
      ),
      toBuy.length
        ? `${left.length ? "Your tasks also have" : lists.length ? "Your tasks have" : "You have no shopping list, but your tasks have"} ${listed(
            toBuy.map((entry) => `${quote(titleOf(entry.item), 80)} (${dueOf(entry, corpus)})`),
            6,
          )}.`
        : "",
    ]
      .filter(Boolean)
      .join(" "),
    [...left.map(({ entry }) => entry), ...toBuy],
    understood,
  );
};

const GIFT = new Set(["present", "gift"].map(stem));
const isAboutGifts = ({ item, title }: Entry) =>
  [...GIFT].some((term) => title.has(term)) ||
  (item.kind === "chat" && [...GIFT].some((term) => stems(item.text ?? "").includes(term)));
/** "What should I get Carol for Christmas?" */
export const gifts: Answerer = (context) => {
  const { corpus, reading } = context;
  if (
    reading.past ||
    !asks(
      context,
      /^what (?:should|can|could|shall|do|will) (?:i|we) (?:want to |need to )?(?:get|buy|give) (?:my )?(?!from\b)\S+(?: \S+)?(?: (?:for|as) (?:(?:her|his|their|a|an) )?(?:christmas|birthday|present|gift|anniversary)(?: present)?)?$|^(?:what are my |(?:do i have |have i got |are there )?any |what |(?:give me |show me )?(?:some |my )?)(?:present|gift) ideas(?: (?:for|do i have for|have i (?:got|saved) for) .+)?$|^what (?:does|would|might) .+ (?:want|like)(?: as a (?:present|gift))?(?: for (?:christmas|(?:her|his|their) birthday))?$/u,
    )
  )
    return undefined;
  const { mentions } = reading;
  const isGift = /\b(?:present|gift|christmas|birthday|anniversary)\b/u.test(reading.full);
  if (!isGift && !mentions.length) return undefined;
  // Somebody whom the pod doesn't know gets no idea that is for somebody else.
  const [, stranger] =
    /\b(?:get|buy|give) (?:my )?(?!(?:for|people|everyone|everybody|them|her|him|the|a|an)\b)(\p{L}+)(?: \p{L}+)?(?: (?:for|as)\b|$)|\bideas (?:do i have )?for (?:my )?(\p{L}+)$/u
      .exec(reading.text.trim())
      ?.filter(Boolean) ?? [];
  if (stranger && !mentions.length && !/^(?:christmas|birthdays?|presents?)$/u.test(stranger))
    return result(
      "not-found",
      `Your pod has no present ideas for ${quote(stranger, 40)}.`,
      [],
      `Present ideas for ${quote(stranger, 40)}`,
    );
  const names = mentions.flatMap(({ stems }) => stems);
  const found = corpus.entries.filter(
    (entry) => isAboutGifts(entry) && (!names.length || corpus.relevance(entry, names).all),
  );
  const notes = found.filter(({ item }) => WRITTEN.has(item.kind) && item.text);
  const who = mentions.length
    ? ` for ${listed(mentions.map(({ people, said }) => clean(people[0]?.name ?? said, 60)))}`
    : "";
  const understood = `Present ideas${who}`;
  // Without a word about presents, this could have been about anything.
  if (!found.length && !isGift) return undefined;
  // "Buy Leo's present: he wants a scooter" has the idea with the task.
  const told = found.filter(
    ({ item }) => item.kind === "task" && !item.done && passages(item.text ?? "").length > 0,
  );
  if (!notes.length && told.length)
    return result(
      "fact",
      told
        .slice(0, 2)
        .map(
          ({ item }) => `The task ${quote(titleOf(item), 80)} says: ${quote(item.text ?? "", 300)}`,
        )
        .join(" "),
      told,
      understood,
    );
  if (!notes.length)
    return result(
      "not-found",
      `Your pod has no present ideas${who}.${found.length ? ` There is ${quote(titleOf((found[0] as Entry).item), 80)}, without any.` : ""}`,
      found,
      understood,
    );
  return result(
    "fact",
    notes
      .slice(0, 2)
      .map(
        (entry) => `${quote(titleOf(entry.item), 60)} says: ${quote(prose(linesOf(entry)), 400)}`,
      )
      .join(" "),
    [...notes, ...found.filter((entry) => !notes.includes(entry))],
    understood,
  );
};

const LISTS = [
  {
    ask: /^(?:what|which)(?: books?)? (?:do i want to|should i|can i|could i|am i going to|am i planning to|have i got to|do i have to|is left to) read(?: next)?$|^what is on my reading list$|^(?:(?:show me )?my )?reading list$|^(?:what|which) books? (?:are on my list|do i want)$/u,
    title: /\bbooks\b|\breading (?:list|pile)\b|\bto read\b/iu,
    what: "books to read",
  },
  {
    ask: /^(?:what|which)(?: (?:films?|movies?|series|shows?))? (?:do i want to|should i|can i|could i|have i got to|am i planning to) (?:watch|see)(?: next)?$|^what is on my watch ?list$|^(?:(?:show me )?my )?watch ?list$/u,
    title: /\bfilms?\b|\bmovies?\b|\bwatch ?list\b|\bto watch\b|\bseries\b/iu,
    what: "films or series to watch",
  },
] as const;
const DID = [
  {
    ask: /^(?:what|which)(?: books?)? (?:have|did) i (?:already )?(?:read|finish(?:ed)?)(?: reading)?$/u,
    list: LISTS[0],
    what: "books you have read",
  },
  {
    ask: /^(?:what|which)(?: (?:films?|movies?|series|shows?))? (?:have|did) i (?:already )?(?:watch|watched|see|seen)$/u,
    list: LISTS[1],
    what: "films or series you have watched",
  },
] as const;
/** "What books do I want to read?", from a list that somebody keeps. */
export const wishes: Answerer = (context) => {
  const { corpus, reading } = context;
  if (reading.period) return undefined;
  const did = DID.find(({ ask }) => ask.test(plain(reading.text)));
  const list = did?.list ?? LISTS.find(({ ask }) => ask.test(plain(reading.text)));
  if (!list || !asks(context, did?.ask ?? list.ask)) return undefined;
  const what = did?.what ?? list.what;
  const kept = corpus.entries.filter(
    ({ item }) => (item.kind === "note" || item.kind === "document") && list.title.test(item.title),
  );
  const found = kept.flatMap((entry) => {
    const lines = did
      ? (entry.item.checks ?? []).flatMap(({ done, text }) => (done ? [text] : []))
      : linesLeft(entry);
    return lines.length ? [{ entry, lines }] : [];
  });
  if (!found.length)
    return result("not-found", `Your pod has no list of ${what}.`, [], capital(what));
  return result(
    "list",
    found
      .slice(0, 3)
      .map(
        ({ entry, lines }) =>
          `${quote(titleOf(entry.item), 60)} has ${amountOf(lines.length, "line")} ${did ? "ticked" : entry.item.checks?.length ? "not ticked yet" : "in it"}: ${listed(
            lines.map((line) => quote(line, 100)),
            8,
          )}.`,
      )
      .join(" "),
    found.map(({ entry }) => entry),
    capital(what),
  );
};
const plain = (text: string) =>
  text
    .replace(/\s+/gu, " ")
    .replace(/[\s?.!,]+$/u, "")
    .trim();

/** "What's the launch plan?" is the file of that name, and "What is Harbour Map?" what one says of it. */
export const whatIs: Answerer = (context) => {
  const { corpus, reading } = context;
  const { period, full } = reading;
  // "What is my address?" and "What is the time?" ask for something else.
  if (
    period ||
    !/^what (?:is|are) (?:in |on )?(?:the |our |this |my )?\S+(?: \S+){0,4}\W*$/u.test(full) ||
    /\b(?:latest|last|next|best|biggest|total|time|date|day|for)\b/u.test(full)
  )
    return undefined;
  // "Plan" says nothing in most questions, and here it is a part of the name.
  const wanted = corpus.stemsOf(
    full.replace(/^what (?:is|are) (?:in |on )?(?:the |our |this |my )?/u, ""),
  );
  if (!wanted.length || wanted.every(isStop)) return undefined;
  const titled = corpus.entries.filter(
    ({ item, title }) =>
      FILED.has(item.kind) && item.text && wanted.every((term) => title.has(term)),
  );
  const named = titled.filter(({ title }) => title.size === wanted.length);
  const [same] = named;
  if (same && named.length === 1 && wanted.length > 1) {
    context.claims.all();
    return result(
      "excerpt",
      `${quote(titleOf(same.item), 80)} starts: ${quote(prose(linesOf(same).filter((line) => line !== same.item.title)), 360)}`,
      [same],
      `What is in ${quote(titleOf(same.item), 80)}`,
    );
  }
  if (/\b(?:my|in|on)\b/u.test(full) || reading.kind || reading.mentions.length) return undefined;
  // The first sentence of a brief says what it is about; a list of things to do does not.
  const about = titled
    .flatMap((entry) => {
      const line = passages(entry.item.text ?? "").find(
        (text) =>
          text.length > 30 &&
          /^(?:an?|the|our) \p{L}+ (?:.* )?(?:that|which|who|for|to|of|with) /iu.test(text),
      );
      return line ? [{ entry, line }] : [];
    })
    .sort((a, b) => a.entry.title.size - b.entry.title.size)[0];
  if (!about) return undefined;
  context.claims.all();
  return result(
    "excerpt",
    `${quote(titleOf(about.entry.item), 80)} says: ${quote(about.line, 300)}`,
    [about.entry],
    `What ${quote(typed(reading, wanted), 80)} is`,
  );
};
const FILED = new Set(["document", "note", "slides"]);
