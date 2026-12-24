// AUTHORED-BY Claude Opus 5.6
/** Questions about Ask itself or about the person asking, and what no pod can answer. */
import { clockText, longDay } from "../calendar.js";
import { type Entry, fact } from "../corpus.js";
import type { PodAnswer } from "../items.js";
import { appName, clean, listed, quote, result, titleOf } from "../phrases.js";
import { type Answerer, asks, type Context } from "./common.js";

/** Nothing in it is from the pod, so there is nothing that the next question could lean on. */
const plain = (text: string, kind: PodAnswer["kind"] = "fact"): PodAnswer => ({
  kind,
  text,
  sources: [],
});
const cannot = (text: string): PodAnswer => plain(`I can't tell: ${text}`, "not-found");

const ABOUT: readonly (readonly [RegExp, string])[] = [
  [
    /^(?:what|which)(?: kinds? of| sorts? of)?(?: things| questions)? (?:can|could|do (?!i do\b)|should (?!i\b))(?: ?)(?:you|i|this)(?: (?:do|answer|ask|help(?: me)?(?: with)?|know))+(?: (?:you|here|about))?$|^how (?:does this|do you|does ask|do i use this|does it) ?(?:work)?$|^help(?: me)?$|^what (?:is|does) (?:this|ask)(?: (?:for|do))?$|^how can you help(?: me)?$/u,
    "I answer questions from what is in your pod: your calendar, tasks, messages, notes, files, trips, money, health and more. Try “What is on this week?”, “Who do I need to reply to?” or “How much did I spend on groceries last month?” I only read. To change something, open the app it is in.",
  ],
  [
    /^(?:good (?:morning|afternoon|evening|day)|hi|hello|hey|hi there|hey there|hello there|morning|evening)(?: ask)?$|^$/u,
    "Hello. Ask me anything that your pod can answer, such as “What is on today?” or “What is most urgent?”",
  ],
  [
    /^(?:who|what) are you$|^what is your name$|^are you (?:an? )?(?:ai|robot|bot|human|person|real|chatbot|chatgpt|claude|computer|language model|llm)(?: model)?$|^who (?:made|built|created) you$/u,
    "I'm Ask. I answer questions from your own pod with fixed rules, not with an AI model, so I can miss things that are said in other words.",
  ],
  [
    /^(?:where does|where do|where is|who (?:can )?(?:see|sees|read|reads)|is|are|do you (?:keep|store|save|share|send|sell)|does anyone see|can (?:anyone|anybody|others|other people) see) (?:my|this|the|what i ask|these) ?(?:data|questions?|answers?|information|private|safe|secure|go|sent|pod private|conversations?)*(?: (?:private|safe|secure|go|sent anywhere|stored|kept|saved|to anyone))?$/u,
    "Your question is answered on this device, from your own pod. It isn't sent to an AI service, and nobody else sees it.",
  ],
];
const WEATHER =
  /^(?:what is|how is|what will|will|is|does|do) (?:the |it )?(?:weather|temperature|forecast|rain(?:ing)?|snow(?:ing)?|sunny|cold|hot|warm|windy)\b.*$|^(?:will|is|does|was) it (?:going to )?(?:be )?(?:rain|raining|snow|snowing|sunny|cold|hot|warm|windy|dry|wet|freezing)\b.*$|^(?:do|will|should) i (?:need|take|bring|wear) (?:an? |my )?(?:umbrella|raincoat|coat|sunscreen|sun cream)$/u;
const ONLINE =
  /^(?:who|what) (?:won|is winning) .+$|^what is (?:the )?(?:capital|population|meaning) of .+$|^(?:tell me|what is|do you know) a (?:joke|story|riddle)$|^(?:sing|write)(?: me)? a (?:song|poem|story)$/u;

/** "What can you do?", "What time is it?", "Will it rain tomorrow?" */
export const aboutAsk: Answerer = (context) => {
  const { corpus, reading } = context;
  const { now, today } = corpus.calendar;
  // Something in the pod that has every word of the question may well answer it.
  const saysIt = (entry: Entry) =>
    reading.terms.length > 1 && corpus.relevance(entry, reading.terms).all;
  for (const [pattern, text] of ABOUT)
    if (!reading.mentions.length && !reading.period && asks(context, pattern)) return plain(text);
  // "Now" and "today" are the time words of these.
  const bare = !reading.period || reading.period.from === today;
  if (
    bare &&
    asks(
      context,
      /^what (?:is the )?time(?: is it| is)?(?: now)?$|^what is the (?:current )?time$/u,
    )
  )
    return plain(`It is ${clockText(now.time ?? "00:00")}, ${longDay(today, today)}.`);
  if (bare && asks(context, /^what year is it$|^what is the year$/u))
    return { ...plain(`It is ${today.slice(0, 4)}.`), understood: "The year" };
  if (
    bare &&
    asks(
      context,
      /^what(?: is(?: the)?)? ?(?:day|date|day of the week|month|year)(?: is)?(?: it)?$|^what is ?(?: the)? ?date$/u,
    )
  )
    return { ...plain(`Today is ${longDay(today, today)}.`), understood: "The date" };
  if (!reading.mentions.length && asks(context, WEATHER))
    // A journal keeps the weather of the days that it is about, and a boiler has a temperature too.
    return reading.past || corpus.entries.some((entry) => saysIt(entry))
      ? undefined
      : cannot("I only read your pod, and it doesn't have the weather.");
  if (
    // "Who won the half marathon?" can name whoever sent an email about it.
    !reading.mentions.some(({ people }) =>
      corpus.entries.some(
        ({ item }) => item.kind === "contact" && people.some(({ name }) => name === item.title),
      ),
    ) &&
    !corpus.entries.some((entry) => saysIt(entry)) &&
    asks(context, ONLINE)
  )
    return cannot("I only answer from what is in your pod, and I don't look things up online.");
  return undefined;
};

const APPS: readonly (readonly [RegExp, string])[] = [
  [/\b(?:remind|reminder|task|to-?do|todo|tick|chore)\b/u, "tasks"],
  [/\b(?:shopping list|note|list)\b/u, "notes"],
  [
    /\b(?:event|meeting|appointment|calendar|lunch|dinner|call with|schedule|reschedule|move)\b/u,
    "calendar",
  ],
  [/\b(?:email|mail|reply|send|forward)\b/u, "mail"],
  [/\b(?:message|text|chat|tell)\b/u, "chat"],
  [/\b(?:photos?|pictures?|album)\b/u, "photos"],
  [/\b(?:spreadsheet|sheet)\b/u, "sheets"],
  [/\b(?:document|doc)\b/u, "docs"],
  [/\b(?:presentation|slides)\b/u, "slides"],
  [/\b(?:files?|folder)\b/u, "drive"],
  [/\b(?:payment|expense|transaction|budget)\b/u, "money"],
  [/\b(?:recipe|meal)\b/u, "recipes"],
  [/\b(?:contact|phone number|birthday)\b/u, "contacts"],
  [/\b(?:play|song|playlist|music)\b/u, "music"],
  [/\b(?:bookmark|link)\b/u, "bookmarks"],
  [/\b(?:trip|flight|hotel|train)\b/u, "trips"],
];
/** Words that tell somebody to do something. Each needs what follows it, as "book club" is a thing. */
const COMMAND =
  /^(?:please |can you |could you |would you |will you |i want you to |i need you to |i want to |i would like to |go ahead and )*(?:remind (?:me|us)\b(?! (?:of|when|what|where|who|how)\b)|(?:add|put) (?!up\b)\S+.*\b(?:to|on|in|into)\b|(?:delete|remove|cancel|rename|reschedule|postpone|archive|unsubscribe|upload|download|print) \S+|(?:create|make|start|set up|write|draft) (?:me )?(?:an?|new|another|my) (?!list\b|summary\b)\S+|set (?:an?|my|up|the) \S+|schedule (?:an?|my|the|some)\b|(?:send|forward|share) (?!to\b)\S+ \S+|(?:email|text|message|call|ring|phone|tell|invite|ask) (?:my |the )?(?!numbers?\b|address(?:es)?\b|me\b|about\b|from\b|to\b)\S+ (?:to|that|about|saying|and|if|for|now|back)\b|book (?:me )?(?:an?|the|my|another|some)\b|buy (?:me )?(?:an?|the|some|more)\b|pay (?:my|the|for|off)\b|play (?:me )?(?:some|my|the|a)\b|mark \S+.* (?:as|done|read|complete)\b|(?:tick|check|cross) off\b|move \S+.* to\b|turn (?:on|off)\b|open (?:the |my )?\S+(?: app)?$|change (?:my|the)\b|update (?:my|the)\b)/u;

/** "Remind me to call Bob": Ask only reads, and says where it can be done. */
export const command: Answerer = (context) => {
  const { reading, claims } = context;
  const { full } = reading;
  if (!COMMAND.test(full) || /^(?:can|could|will|would) (?:you )?.*\bwhat\b/u.test(full))
    return undefined;
  // "Open tasks" and "open day" are things, and so is "email to Bram".
  if (
    /^(?:phone|text|email|invite|call|cancel|print|share|message|book|play) (?:bills?|messages?|calls?|notes?|lists?|dates?|polic(?:y|ies)|shops?|contracts?|history|of|fees?|addresses|club|centre)\b/u.test(
      full,
    )
  )
    return undefined;
  if (/^open (?:tasks?|todos?|day|questions?|issues?|items?|chores?)\b/u.test(full))
    return undefined;
  claims.all();
  const app = APPS.find(([word]) => word.test(full))?.[1];
  return {
    ...plain(
      `I can't do that: I only answer questions, and I never change anything.${app ? ` You can do it in ${appName(app)}.` : ""}`,
      "not-found",
    ),
    ...(app ? { open: app } : {}),
  };
};

/** The owner's own details, and what each is called. */
const OWN: readonly {
  readonly ask: RegExp;
  readonly labels: readonly string[];
  readonly noun: string;
}[] = [
  {
    ask: /^(?:what is my|do you know my) (?:full |first |last |own )?name$|^who am i$/u,
    labels: ["name"],
    noun: "name",
  },
  {
    ask: /^what (?:is|are) my (?:own )?email(?: address(?:es)?)?$/u,
    labels: ["email"],
    noun: "email address",
  },
  {
    ask: /^what is my (?:own )?(?:phone|mobile|telephone)(?: number)?$/u,
    labels: ["phone"],
    noun: "phone number",
  },
  {
    ask: /^where (?:do i live|is my (?:home|house|flat))$|^what is my (?:home |own |postal )?address$|^what is my postcode$/u,
    labels: ["address"],
    noun: "address",
  },
  {
    ask: /^when (?:is my|was i) birthday$|^when was i born$|^what is my birthday$/u,
    labels: ["birthday"],
    noun: "birthday",
  },
  { ask: /^how old am i$|^what is my age$/u, labels: ["birthday"], noun: "birthday" },
  {
    ask: /^where do i work$|^who do i work for$|^what is my (?:employer|company|workplace|work address)$/u,
    labels: ["organisation"],
    noun: "employer",
  },
  {
    ask: /^what is my (?:job|job title|role|occupation|profession)$|^what do i do(?: for (?:a living|work))$/u,
    labels: ["role"],
    noun: "job",
  },
  {
    ask: /^what is my (?:own )?(?:website|home ?page|web address)$/u,
    labels: ["website"],
    noun: "website",
  },
  { ask: /^what is my web ?id$/u, labels: ["webid"], noun: "WebID" },
];
const isOwner = (entry: Entry, { corpus }: Context) =>
  fact(entry.item, "type")?.value === "profile" ||
  (entry.item.kind === "contact" && corpus.isOwner(entry.item.title));
/** "What's my phone number?", from the owner's own profile. */
export const myself: Answerer = (context) => {
  const { corpus, reading } = context;
  if (reading.period || reading.mentions.length) return undefined;
  const wanted = OWN.find(({ ask }) => asks(context, ask));
  if (!wanted) return undefined;
  const { labels, noun } = wanted;
  const { today } = corpus.calendar;
  const own = corpus.entries.filter((entry) => isOwner(entry, context));
  const understood = `Your own ${noun}`;
  if (noun === "name") {
    const name = own[0]?.item.title ?? corpus.owner;
    return name
      ? result("fact", `You are ${clean(name, 80)}.`, own.slice(0, 1), understood)
      : result("not-found", "Your pod doesn't say your name.", [], understood);
  }
  for (const entry of own) {
    const values = (entry.item.facts ?? []).filter(({ label }) =>
      labels.includes(label.toLowerCase()),
    );
    if (!values.length) continue;
    const from = entry.item.kind === "contact" ? "in your contacts" : "in your profile";
    if (labels.includes("birthday")) {
      const born = corpus.calendar.read(values[0]?.value)?.day;
      if (!born) continue;
      if (/\b(?:old|age)\b/u.test(reading.full)) {
        const age =
          Number(today.slice(0, 4)) -
          Number(born.slice(0, 4)) -
          Number(today.slice(5) < born.slice(5));
        return result(
          "fact",
          `You are ${age}. You were born on ${longDay(born, today)}, as it says ${from}.`,
          [entry],
          understood,
        );
      }
      return result(
        "fact",
        `Your birthday is ${longDay(born, today).replace(/^\S+ /u, "")}, as it says ${from}.`,
        [entry],
        understood,
      );
    }
    return result(
      "fact",
      `Your ${noun} ${from} is ${listed(values.map(({ value }) => clean(value, 160)))}.`,
      [entry],
      understood,
    );
  }
  // The places that somebody goes to can say which of them is home, or work.
  const category = noun === "address" ? "home" : noun === "employer" ? "work" : "";
  const place = category
    ? corpus.entries.find(
        ({ item }) =>
          item.kind === "place" && fact(item, "category")?.value.toLowerCase() === category,
      )
    : undefined;
  if (place)
    return result(
      "fact",
      `In Places, ${quote(titleOf(place.item), 80)} is marked as ${category}${place.item.location ? `: ${clean(place.item.location, 160)}` : ""}.`,
      [place],
      understood,
    );
  // The calendar can show where the work is, though not who pays for it.
  if (noun === "employer" && /^where\b/u.test(reading.text)) return undefined;
  return result("not-found", `Your profile doesn't say your ${noun}.`, own.slice(0, 1), understood);
};

/** "What have I shared with Dana?": who may see what is kept beside each file, not in it. */
export const shared: Answerer = (context) => {
  if (
    !asks(
      context,
      /^(?:what|which(?: files?| documents?| photos?| notes?)?) (?:have i|did i|am i|is|are) (?:shared?|sharing)(?: with .+)?$|^(?:who|what) (?:can|has|have) (?:see|access|read|open|access to)(?: to)? (?:my|the) .+$|^who (?:have i|did i|am i) (?:shared?|sharing) .+ with$/u,
    )
  )
    return undefined;
  return {
    ...plain(
      "I can't tell who can see what: I read what is in your pod, not who has access to it. The Permissions app shows that.",
      "not-found",
    ),
    open: "permissions",
  };
};
