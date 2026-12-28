// AUTHORED-BY Claude Opus 5.6
/**
 * Other ways to ask what an answerer already understands. Each pattern is the whole question, so
 * nothing of it is lost, and names keep the capitals that they were typed with.
 */

import { relationIn, relative } from "./answers/state.js";
import { addDays, daysBetween, MONTHS, WEEKDAYS, weekday } from "./calendar.js";
import { type Corpus, type Entry, fact } from "./corpus.js";
import { isOver, quote } from "./phrases.js";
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
const NAMED = "((?!school|work|normal|nursery|college|uni|bed|sleep|the)\\p{L}{3,20})";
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
      "how much (?:is|are|does) (?!(?:it|that|this|they|there|left|on|in)\\b)(?!.*\\b(?:going|now|next|worth|left|due|up|down)\\b)(?:my |the |our )?(.{2,40}?)(?: cost(?: me| us)?)?",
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
    [
      "do (?:i|we) have ((?:£|\\$|€)?\\d[\\d,.]*(?: ?(?:pounds|euros|dollars|quid|k))?)(?: (?:in|saved).*)?",
      "What is my bank balance?",
    ],
    [
      "am i still paying (?:for )?(?:the |my |our )?(.{2,40})",
      "When did I last pay for $1?",
      "I can't tell whether it has stopped, only when you last paid.",
    ],
    [
      "who (?:came|went|was) (?:to |in |at )?(.{2,40}?) with (?:me|us)|who did (?:i|we) go to (.{2,40}?) with",
      "Who was at $1$2?",
    ],
    ["(?:is|are) (?:the |my |our )?(.{2,40}?) paid for", "Have I paid for $1?"],
    [
      "what did (?:i|we) (?:score (?:on|for|in)|get (?:on|for|in)(?! (?:my |our |the )?.*\\b(?:birthday|christmas|easter|anniversary|wedding|present|leaving)\\b)) (?:the |my |our )?(.{2,40})",
      "What is my mark for $1?",
    ],
    ["whose turn is it to (.{2,40})", "Who has the task to $1?"],
    ["when did (?:the |my |our )?(.{2,40}?) (?:stop|finish|end)(?:ped)?", "When was the last $1?"],
    [
      "can (?:i|we) make (?:it to )?(?:the |my |our )?(.{2,40})",
      "Does anything clash with the $1?",
      "I looked for anything else at that time.",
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
    // Everyday words for being free, eating and what is late
    [
      "(?:do|will|have) (?:i|we) (?:have |got )?(?:any |enough )?time (?:for|to) (?:a |an |some )?(?:.{2,30}?)( (?:at|on|today|tomorrow|tonight|this|next|before|after|between)\\b.{0,40})",
      "Am I free$1?",
    ],
    [
      "what (?:are|am) (?:we|i) (?:having|eating)(?: for (?:dinner|tea|supper))?(?: on)?( (?:this |next )?(?:mon|tues|wednes|thurs|fri|satur|sun)day)",
      "What is for dinner on$1?",
    ],
    [
      "did (?:i|we) (?:have|eat) (?:any )?(breakfast|lunch|dinner|tea|supper)( (?:on |last |this )?(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day|yesterday|today|night)(?: night)?)",
      "What did I eat for $1$2?",
    ],
    [
      "(.{4,60}?) (january|february|march|april|may|june|july|august|september|october|november|december)['’]?s (rent|wages|salary|bills?|gas|electricity|water|council tax|phone bill)(.*)",
      "$1 the $3$4 in $2?",
    ],
    [
      "who(?:'s|s| is) (?:the |my |our )?(.{2,30}?) insured (?:with|by)",
      "Who is my $1 insurance issued by?",
    ],
    [
      "(?:is|are) (?:the |my |our )?(.{2,30}?) insured (?:until|till) .+",
      "When does my $1 insurance expire?",
    ],
    [
      "(?:is|are) (?:the |my |our )?(.{2,30}?) insured (?:for|on|in|with) .+",
      "When does my $1 insurance expire?",
      "I can only see when it runs out, not who or what it covers.",
    ],
    [
      "how old (?:will|is) (.{2,30}?) (?:be|turning|going to be)(?: (?:on|at) (?:his|her|their|my) next birthday| (?:next|this) (?:month|week|year|birthday))",
      "How old is $1?",
    ],
    ["am i allergic to (.{2,30})", "Do I have a $1 allergy?"],
    [
      "(?:is|are) (?:the |my |our )?(car|van|house|home|flat|boat|bike|motorbike|dog|cat|phone|laptop|caravan)(?: still)? insured",
      "When does my $1 insurance expire?",
    ],
    [
      `(when (?:do|does|are|is|will) .{2,40}? (?:go|goes|going)) back to ${NAMED}(?:['’]?s)?`,
      "$1 to $2's?",
    ],
    [
      "how (?:long|many (?:days|nights)) are we in (.{2,30}?)(?: for)?",
      "How long is my trip to $1?",
    ],
    [
      "what (?:did|does) (.{2,30}?) say in (?:her|his|their|the) letter",
      "What does the letter from $1 say?",
    ],
    ["what (?:are|is) (.{2,30}?)['’]s? (?:jobs|chores|to-?dos)", "Which tasks are assigned to $1?"],
    ["what am i (?:late|behind) (?:on|with|for)", "Which tasks are overdue?"],
    ["where(?:'s|s| is) (.{2,30}?) live", "Where does $1 live?"],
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
      "Is $1 certificate still valid?",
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
/** "France", when only a list for "Brittany" says it and that is what the trip is called. */
function byGroup(asked: string, corpus: Corpus): Rephrased | undefined {
  const match =
    /^(?:when|what time|how long|where) .*\b(?:to|in|from|for) (\p{L}{4,30})(?: for)?\W*$/iu.exec(
      asked,
    );
  const [term] = stems(match?.[1] ?? "");
  if (!match?.[1] || !term) return undefined;
  const isTrip = ({ item }: Entry) => item.kind === "trip" || item.kind === "booking";
  if (corpus.entries.some((one) => isTrip(one) && (one.title.has(term) || one.side.has(term))))
    return undefined;
  for (const one of corpus.entries) {
    const group = one.item.kind === "task" && one.title.has(term) ? one.item.group : undefined;
    const parts = stems(group ?? "");
    if (
      group &&
      parts.length &&
      corpus.entries.some(
        ({ item, title }) => item.kind === "trip" && parts.every((p) => title.has(p)),
      )
    )
      return {
        question: asked.replace(match[1], group.replace(/\$/gu, "")),
        preface: `Your task ${quote(one.item.title, 80)} is under ${quote(group, 60)}, so I took that to be the trip.`,
      };
  }
  return undefined;
}

/** The question with its apostrophes, and in plainer words where it would be misread. */
export function plainly(asked: string, corpus: Corpus): Rephrased | undefined {
  const own = possessives(asked, corpus);
  const bare = trimmed(own);
  const [, called = ""] =
    /^(?:when|where|what time)(?:'s|s| is) (.{2,30}?)['’]?s party$/iu.exec(bare) ?? [];
  // "Steve's party" is "Steve's 40th" in the calendar.
  const party =
    called &&
    !corpus.entries.some(
      ({ item, title }) => title.has("parti") && fold(item.title).includes(fold(called)),
    ) &&
    corpus.entries.find(
      ({ item }) =>
        item.kind === "event" &&
        fold(item.title).startsWith(`${fold(called)}'s `) &&
        /['’]s \d+(?:st|nd|rd|th)(?: birthday)?\W*$/iu.test(item.title),
    );
  if (party)
    return {
      question: `${bare.slice(0, bare.toLowerCase().indexOf(called.toLowerCase()))}${party.item.title}?`,
    };
  if (
    /\bnext job$/iu.test(bare) &&
    corpus.entries.some(
      ({ item, spans }) =>
        item.kind === "event" &&
        stems(item.group ?? "").includes("work") &&
        spans.some((span) => !isOver(span, corpus)),
    ) &&
    !corpus.entries.some(
      ({ item, title, body }) =>
        ["event", "note", "journal", "task", "trip"].includes(item.kind) &&
        (title.has("job") || body.has("job")),
    )
  )
    return {
      question: bare.replace(/\bjob$/iu, "work event?"),
      preface: "I took “job” to be what is in your Work calendar.",
    };
  const grouped = byGroup(bare, corpus);
  if (grouped) return grouped;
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
