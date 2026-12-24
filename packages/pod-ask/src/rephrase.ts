// AUTHORED-BY Claude Opus 5.6
/**
 * Other ways to ask what an answerer already understands. Each pattern is the whole question, so
 * nothing of it is lost, and names keep the capitals that they were typed with.
 */

import { relationIn, relative } from "./answers/state.js";
import { addDays, daysBetween, MONTHS, WEEKDAYS, weekday } from "./calendar.js";
import { type Corpus, fact } from "./corpus.js";
import { fold, stems } from "./words.js";

export interface Rephrased {
  readonly question: string;
  /** Said before the answer, when it is only a part of what was asked. */
  readonly preface?: string;
}
const DAY =
  "(today|tomorrow|tonight|this week|next week|this weekend|this morning|this afternoon|this evening|yesterday)";
const BILL =
  "(rent|mortgage|council tax|electricity|electric|gas|water|energy|broadband|internet|wifi|phone|mobile|insurance|gym|membership|netflix|spotify|subscriptions?)";
const WHO =
  "(?!(?:i|we|you|it|my|our|the|this|that|there|he|she|they|a|an|any|all|everyone|anyone)\\b)(\\p{L}[\\p{L}'’-]*(?: \\p{Lu}[\\p{L}'’-]*)?)";

/** The question with its dollar signs filled in, and a preface for some. */
const RULES: readonly (readonly [RegExp, string, string?])[] = (
  [
    // The day
    [
      `(?:summari[sz]e|sum up|give me (?:an? |the )?(?:summary|overview|rundown|run-down) of|run me through|walk me through|talk me through|brief me on|show me) (?:my )?(?:plans for |day |schedule )?(?:for )?${DAY}`,
      "What is on $1?",
    ],
    [
      "(?:summari[sz]e|sum up|give me (?:an? |the )?(?:summary|overview|rundown|run-down) of|run me through|walk me through|talk me through|brief me on|show me) my (?:day|agenda|schedule|calendar)",
      "What is on today?",
    ],
    [
      "(?:brief me|what(?:'s| is) (?:my day|the day) (?:like|looking like)|how(?:'s| is) my day(?: looking)?|what(?:'s| is) today(?: like| looking like)?)",
      "What is on today?",
    ],
    [
      "(?:summari[sz]e|sum up|give me (?:an? |the )?(?:summary|overview) of|how(?:'s| is)|what(?:'s| is)) my (week|weekend|evening|morning|afternoon)(?: (?:like|looking|looking like))?",
      "What is on this $1?",
    ],
    // Tasks
    [
      "how many (?:things|items|jobs) (?:are |do i have |have i got )?(?:left )?(?:on|in) my (?:to-?do|task|to do)s?(?: list)?",
      "How many tasks do I have?",
    ],
    [
      "(?:show me |read me |what(?:'s| is) on )?my (?:to-?do|to do|task) ?(?:list)?",
      "What are my tasks?",
    ],
    [
      `what(?:'s| is| does| has) ${WHO} (?:(?:supposed|meant|going|got|have|need|needs|has) to (?:be )?(?:do|doing|finish)|working on)`,
      "Which tasks are assigned to $1?",
    ],
    [
      `(?:what(?:'s| is) on|show me) ${WHO}['’]s (?:to-?do list|task list|list|plate|tasks)`,
      "Which tasks are assigned to $1?",
    ],
    [
      "(?:is|are) (?:the |my |our )?(.{2,50}?) (?:on track|going to be ready|ready to go|going well|on schedule)",
      "What is left to do for $1?",
      "I can't say whether it is on track.",
    ],
    [
      "how(?:'s| is| are) (?:the |my |our )?(?!my\\b|i\\b)(.{2,50}?) (?:going|coming along|coming on|progressing|shaping up)",
      "What is left to do for $1?",
      "I can't say how it is going.",
    ],
    // People
    [
      "(?:who do i know|do i know (?:anyone|anybody|someone|somebody)) (?:called|named) (.{2,60})",
      "Who is $1?",
    ],
    ["who (?:is|was) (?:that |the )?(?:person|contact|friend) called (.{2,60})", "Who is $1?"],
    // Journeys
    [
      "(?:which|what) airport (?:do|am|are) (?:i|we) (?:fly|flying|leave|leaving|go|going|depart|departing)(?: (?:from|to))?",
      "When is my flight?",
    ],
    [
      "what terminal .*",
      "When is my flight?",
      "I can't see a terminal unless the booking says it.",
    ],
    // Money
    [
      "how much (?:has|did|will|does) (?:the|my|our) (.{2,40}?) (?:trip|holiday|weekend|visit) cost(?: me| us)?(?: (?:so far|in total|altogether|all together|overall))?",
      "How much did I spend on $1?",
    ],
    [
      "what (?:has|did) (?:the|my|our) (.{2,40}?) (?:trip|holiday|weekend|visit) cost(?: me| us)?(?: (?:so far|in total|altogether|all together|overall))?",
      "How much did I spend on $1?",
    ],
    [
      "where (?:is|does|did|has) (?:all )?(?:of )?my money (?:going|go|gone)(?: (?:each|every|this) month)?",
      "What did I spend the most on this month?",
    ],
    [
      "what (?:am i|do i) (?:spending|spend) (?:my|all my|the most) money on(?: this month)?",
      "What did I spend the most on this month?",
    ],
    [
      "how much (?:is|are) (?:all )?(?:of )?my (.{2,40}?) (?:(?:each|per|a|every) month|monthly)(?: in total)?",
      "How much do I spend on $1 a month?",
    ],
    [
      `(?:what(?:'s| is)|how much(?:'s| is)) (?:my |the |our )?(?:monthly )?${BILL}(?: bill| payment)?`,
      "How much did I last pay for $1?",
    ],
    [
      "how much (?:is|are|does) (?!(?:it|that|this|they|there|left|on|in)\\b)(?:my |the |our )?(.{2,40}?)(?: cost(?: me| us)?)?",
      "How much did I last pay for $1?",
    ],
    [
      `when (?:does|is|do|are) (?:my |the |our )?${BILL}(?: bill| payment)? (?:go out|come out|get taken|leave my account|due|next due|taken)`,
      "When is my $1 due?",
    ],
    [
      "(?:how much )?(?:did|have|am|do) i (?:spend|spent|spending) (?:more )?on (.{2,40}?) (?:this month )?(?:compared (?:to|with)|versus|vs\\.?|than) last month",
      "Did I spend more on $1 this month than last month?",
    ],
    // Papers
    ["what(?:'s| is) my (?:insurance )?policy number", "What is my insurance number?"],
    ["what(?:'s| is) my (.{2,30}?) policy number", "What is my $1 insurance number?"],
    // Things kept
    [
      "what (?:have i|did i) (?:saved?|bookmark(?:ed)?) about (.{2,60})",
      "Which bookmarks mention $1?",
    ],
    [
      "(?:what|which) (?:links?|pages?|websites?|articles?) (?:have i|did i) (?:saved?|bookmark(?:ed)?)(?: (?:recently|lately))?",
      "Which bookmarks do I have?",
    ],
    ["(?:show me |what are )?my (?:saved )?(?:links|bookmarks)", "Which bookmarks do I have?"],
    // Recipes
    [
      "(?:what|which) recipes? (?:do i have (?:that )?)?(?:use|uses|have|has|need|needs|contain|contains|include|includes|call for|with) (.{2,40})",
      "Which recipes mention $1?",
    ],
    // Health
    [
      "(?:am i|do i) (?:getting|get|having|have|sleeping|sleep) enough(?: sleep)?",
      "How much do I sleep on average?",
      "I can't say what is enough for you.",
    ],
    [
      "(?:am i|do i) (?:walking|walk|moving|move|doing|do|getting|get) enough(?: steps| exercise)?",
      "How many steps do I take on average?",
      "I can't say what is enough for you.",
    ],
  ] as [string, string, string?][]
).map(([pattern, ...rest]) => [new RegExp(`^${pattern}$`, "iu"), ...rest] as const);

const DETAIL_WORDS =
  "number|numbers|phone|mobile|cell|email|e-mail|address|birthday|bday|surname|job|tasks|passport|house|place";
/** "bobs number" and "sam briars mobile", as people type them, with the apostrophe that they mean. */
function possessives(asked: string, corpus: Corpus): string {
  return asked.replace(
    new RegExp(`(?<![\\p{L}'’])(\\p{L}{2,}?)s(?= (?:${DETAIL_WORDS})\\b)`, "giu"),
    (word, name: string) => {
      const [said, whole] = [fold(name), fold(word)];
      const has = (one: string) => corpus.people.some(({ tokens }) => tokens.includes(one));
      return (has(said) && !has(whole)) || relationIn(said) === said ? `${name}'s` : word;
    },
  );
}

const LEADS = "(?:i was wondering |do you know |can you tell me |tell me |please )?";
const PERSON = "(\\p{L}[\\p{L}'’-]*(?: \\p{Lu}[\\p{L}'’-]*)?)";
/** Ways to ask that would be taken for something else, so that they are put right beforehand. */
const INSTEAD: readonly (readonly [RegExp, string, string?])[] = (
  [
    [
      `what (?:does|did|do) (?!i\\b|we\\b)${PERSON} (?:want|need|expect)(?: from (?:me|us)| (?:me|us) to (?:do|get|buy|bring|send))`,
      "What did $1 say last?",
      "I can't tell what they need beyond what they wrote.",
    ],
    [
      "what (?:jobs|chores|to-?dos) (?:has|does) (.{2,40}?) (?:got|have)(?: to do)?",
      "Which tasks are assigned to $1?",
    ],
    [
      "what (?:jobs|chores) (?:have i|do i have)(?: got)?(?: to do)?(.*)",
      "What tasks do I have$1?",
    ],
    [
      "(?:what are |show me |any )?(?:my |the )?(?:high|highest|top)[- ]priority(?: (?:stuff|things?|items?|ones?|jobs?))?",
      "What are my high priority tasks?",
    ],
    ["who teaches (?:me |my |our )?(.{2,40}?)(?: (?:class|lessons?))?", "Who is my $1 teacher?"],
    [
      "who(?:'s|s| is| was)? (?:picking|collecting|fetching) (?:up )?(?:the )?(?:kids|children|girls|boys)(?: up)?(?: from school)?(.*)",
      "Who is doing the school pick-up$1?",
    ],
    [
      "(?:when(?:'s|s| is) (?:my )?(?:next )?pay ?day|when do i get my (?:wages|salary|pay))",
      "When do I get paid?",
    ],
    ["is (.{2,60}?) (?:ok|okay|good|fine|all right|alright) for (.{2,60})", "Is $1 valid for $2?"],
    [
      "(?:is|are) (.{2,60}?) (?:training|course|certificate) (still valid|in date|up to date)",
      "Is $1 still valid?",
    ],
    ["who do i know (?:at|from|in) (.{2,60})", "Who works at $1?"],
    [
      "how many (?:people|contacts) (?:are )?(?:there )?(?:in|on) (?:my |the |our )?(.{2,40})",
      "Who is in $1?",
    ],
    [
      "(?:did i|have i) (?:save|saved|bookmark|bookmarked|keep|kept) (?:anything|something|any (?:links?|pages?|articles?)|an? (?:link|page|article)) (?:about|on|for) (.{2,60})",
      "Which bookmarks mention $1?",
    ],
    [
      "what (?:was|is) (?:that|the) (?:link|page|website|article|site) (?:i saved |i had )?(?:about|on|for) (.{2,60})",
      "Which bookmarks mention $1?",
    ],
    [
      "how many hours(?: of)? sleep (?:am i|do i|have i been) (?:averag\\w+|get(?:ting)?)(?: on average)?(?: (?:a|per|each) night)?",
      "How much do I sleep on average?",
    ],
    [
      `(?:is|will) ${PERSON} (?:be )?(book|buy|order|send|bring|mak|pay|organis|sort)ing (?:the |a |an |our |my )?(.{2,40})`,
      "Who is $2ing $3?",
    ],
    [
      "(?:is|are) (.{2,40}?) (?:still )?(?:ok|okay|good|fine|all right|alright|in date) for (?:the |my |our )?(.{2,60})",
      "Is $1 valid for $2?",
    ],
    [
      "is (.{2,40}?) valid for (?:the |my |our )?(?:whole|entire|full)(?: of)? (?:the |my |our )?(.{2,60})",
      "Is $1 valid for $2?",
    ],
    ["is (.{2,40}?) (?:getting|gonna get|going to get) married(?: soon)?", "When is $1 wedding?"],
    [
      "(?:am i|are we) (?:travelling|going|flying) (?:to (.{2,30}) with .{2,40}|with .{2,40} to (.{2,30}))",
      "Who is coming to $1$2?",
    ],
    [
      `has ${PERSON} (?:been in touch|written|been in contact|messaged|been in touch with me)`,
      "What did $1 say last?",
    ],
    [
      "(?:has|have) (?:anyone|anybody|someone) (?:from|at) (.{2,40}) (?:been in touch|written|got in touch|replied|messaged|emailed)(?: (?:to|with) me)?",
      "What emails did I get from $1?",
    ],
    ["what(?:'s|s| is) (.{2,40}?)['’]?s? (?:surname|last name|full name)", "Who is $1?"],
    [
      "can i (?:do|make|manage) (?:it (?:on )?)?((?:on |next |this )?(?:mon|tues|wednes|thurs|fri|satur|sun)day.{0,20}?|tomorrow|today|tonight)(?: for .{2,40})?",
      "Am I free $1?",
    ],
    [
      "(?:is|was) it (?:true|right|correct) that (?:the |my |our )?(.{2,60}?) (is|launches|starts|begins|opens|happens|takes place)(?: on)? (.{2,40})",
      "Is the $1 $2 on $3?",
    ],
    [
      "how much (?:was|is) (?:the |my |our )?(.{2,30}?)(?: bill)? in (\\p{L}+) (?:compared (?:to|with)|versus|vs\\.?|against)(?: in)? (\\p{L}+)",
      "How much did I spend on $1 in $2 compared to in $3?",
    ],
  ] as [string, string, string?][]
).map(([pattern, ...rest]) => [new RegExp(`^${LEADS}${pattern}$`, "iu"), ...rest] as const);

const trimmed = (asked: string) =>
  asked
    .replace(/^(?:(?:please|hi|hello|hey|ok|okay|so|also)\b[\s,]*)+/iu, "")
    .replace(/[\s?.!]+$/u, "");
const filled = (question: string, match: RegExpExecArray) =>
  question.replace(/\$(\d)/gu, (_all, at: string) => match[Number(at)] ?? "");
/** The question with its apostrophes, and in plainer words where it would be misread. */
export function plainly(asked: string, corpus: Corpus): Rephrased | undefined {
  const own = possessives(asked, corpus);
  const bare = trimmed(own);
  if (bare.length <= 160)
    for (const [pattern, question, preface] of INSTEAD) {
      const match = pattern.exec(bare);
      if (match) return { question: filled(question, match), ...(preface ? { preface } : {}) };
    }
  return own === asked ? undefined : { question: own };
}
/** "What did mum say?" with the name of the one contact who is that. */
export function byName(asked: string, corpus: Corpus): string | undefined {
  const relation = relationIn(fold(asked));
  const name = relation && relative(relation, corpus);
  return name
    ? asked.replace(new RegExp(`\\b(?:my |our )?${relation}\\b`, "iu"), name.replace(/\$/gu, ""))
    : undefined;
}

/** The same question in words that an answerer knows, if this is one of the other ways to ask it. */
export function rephrased(asked: string): Rephrased | undefined {
  const bare = asked
    .replace(/^(?:(?:please|hi|hello|hey|ok|okay|so|and|also)\b[\s,]*)+/iu, "")
    .replace(
      /^(?:can|could|would) you (?:please )?(?:tell me )?(?=summari|sum up|give|run|walk|talk|show|brief|what|how|when|who|where|which)/iu,
      "",
    )
    .replace(/[\s?.!]+$/u, "")
    .replace(/,? (?:please|thanks|thank you)$/iu, "");
  if (bare.length > 160) return undefined;
  for (const [pattern, question, preface] of RULES) {
    const match = pattern.exec(bare);
    if (match)
      return {
        question: filled(question, match),
        ...(preface ? { preface } : {}),
      };
  }
  return undefined;
}

const IN_TRIP = new RegExp(
  `\\b(on )?(?:the )?(${WEEKDAYS.join("|")})( (?:morning|afternoon|evening|night))? (in|at|of|during) (?:the |our |my )?(\\p{L}[\\p{L}'’-]*)|\\b(in|at|during) (?:the |our |my )?(\\p{L}[\\p{L}'’-]*)(?: trip)? on (?:the )?(${WEEKDAYS.join("|")})\\b`,
  "iu",
);
/** "Saturday in Lisbon" is the one of that trip, and not the coming one. */
export function inTrip(asked: string, corpus: Corpus): string {
  const match = IN_TRIP.exec(asked);
  if (!match) return asked;
  const name = (match[2] ?? match[8] ?? "").toLowerCase();
  const place = stems(match[5] ?? match[7] ?? "");
  const wanted = WEEKDAYS.indexOf(name as (typeof WEEKDAYS)[number]);
  const { today } = corpus.calendar;
  const past = /\b(?:did|was|were|had|went)\b/iu.test(asked);
  const spans = corpus.entries
    .filter(({ item, title, side }) => {
      const to = stems(`${item.location ?? ""} ${fact(item, "to")?.value ?? ""}`);
      return (
        item.kind === "trip" &&
        place.length > 0 &&
        place.every((term) => title.has(term) || side.has(term) || to.includes(term))
      );
    })
    .flatMap((entry) => entry.spans)
    .filter(({ start, lastDay }) => (past ? start.day <= today : lastDay >= today))
    .sort((a, b) => (a.start.at - b.start.at) * (past ? -1 : 1));
  const [span] = spans;
  if (!span) return asked;
  for (let day = span.start.day; day <= span.lastDay; day = addDays(day, 1)) {
    if (weekday(day) !== wanted) continue;
    if (Math.abs(daysBetween(today, day)) < 1) return asked;
    const [year, month, date] = day.split("-");
    const words = `on ${Number(date)} ${MONTHS[Number(month) - 1]} ${year}`;
    const before = match[5] !== undefined;
    return asked.replace(
      match[0],
      before ? `${words}${match[3] ? ` in the${match[3]}` : ""}` : words,
    );
  }
  return asked;
}
