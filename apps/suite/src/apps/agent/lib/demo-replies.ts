// AUTHORED-BY Claude Opus 5.6
/**
 * What the demo agent says. Fixed rules, not a model: a request is matched to one of the things
 * the agent can do, and anything else is a question for the owner's own pod. Everything it says
 * comes from the pod, its inbox or the owner's words, and it says so when it can't help.
 */
import { checkRememberFact, MAX_REMEMBER_FACT_LENGTH } from "@jeswr/agent-memory/contract";
import type { ActionProposal } from "@jeswr/agent-model";
import { asksAnother } from "./another-answer";
import { plainText } from "./chips";
import {
  type Addition,
  additionIn,
  asksReminder,
  asksShopping,
  type Unclear,
} from "./demo-additions";
import {
  DEMO_CONTACTS,
  type DemoPerson,
  emailPreview,
  firstName,
  letter,
  peopleNamed,
  personByHash,
} from "./demo-people";
import { dayAgenda, itemChip, plainDay, whenOf } from "./demo-plan";
import type { PodAnswer, PodItem } from "./demo-sources";

/** A message in the agent's inbox, with what the rules make of it. */
export interface InboxEntry {
  readonly slug: string;
  readonly from: DemoPerson;
  readonly receivedAt: string;
  readonly subject: string;
  readonly triage?: string | undefined;
  readonly gist: string;
  readonly reply?: string | undefined;
}
export interface DemoKnowledge {
  readonly now: Date;
  /** The owner's own pod, read only when a request needs it. */
  readonly items: () => Promise<readonly PodItem[]>;
  readonly answer: (question: string, items: readonly PodItem[]) => PodAnswer | Promise<PodAnswer>;
  /** Newest first. */
  readonly inbox: () => Promise<readonly InboxEntry[]>;
  /** What the owner has approved remembering, oldest first, as they wrote it. */
  readonly memories: readonly string[];
  /** Requests still waiting for the owner, newest first. */
  readonly waiting: readonly ActionProposal[];
  /** How many things it has asked to remember and has no answer about. */
  readonly memoriesWaiting: number;
  /** The waiting request that a "Change:" message is about. */
  readonly changing?: ActionProposal | undefined;
}
/** A message the agent would send, if the owner approves it. */
export interface DemoDraft {
  readonly to: DemoPerson;
  readonly summary: string;
  readonly preview: string;
  readonly replaces?: string;
}
export interface DemoReply {
  readonly text: string;
  readonly draft?: DemoDraft;
  /** The owner's words that the agent would keep, if they approve it. */
  readonly remember?: string;
}

export const DEMO_HELP =
  "I can plan your day or week, answer questions about what is in your pod, sum up your inbox, write messages for you to approve, put together a task or an event for you to add, and remember things you tell me.\n\nTry one of these:\n• What's on this week?\n• What needs my attention?\n• Reply to Dana\n• Add a task to buy milk tomorrow\n• Remember that I prefer afternoon meetings\n\nI am a demo agent. My answers come from fixed rules, not an AI model, and nothing leaves your browser.";
const CANNOT =
  "I can't do that in this demo. I can plan your days, answer questions about your pod, write messages for you to approve, put together a task or an event for you to add, and remember things.";
const NO_CHANGES =
  "I can't change what is already in your apps in this demo. Open it and change it there. I can put together a new task or event for you to add, or write a message about it for you to approve.";
/** "Mark the poster as done" and "add sun cream to the packing list": changes, not questions. */
const CHANGES =
  /^(?:please |can you |could you )*(?:mark (?!(?:said|says|is|was|has|had|will)\b).+\b(?:done|finished|complete|completed)[.!?]*$|(?:tick|untick|cross) .+|check (?!whether\b|if\b|with\b).+ off[.!?]*$|check off .+|(?:complete|cancel|delete|remove|move|postpone|reschedule|rename|edit|update|change) (?!list\b|me\b|us\b|him\b|her\b|them\b|in\b)|(?:add|put) .+ (?:to|on|onto|in|into) (?:my |the |our )?.*\b(?:lists?|notes?|sheets?|spreadsheets?|rota|documents?|docs?|plans?|budget|album)\b)/i;
/** A thing to send, with nothing said about it: "the launch slides". */
const ATTACHMENT =
  /^(?:the|my|our|a|an|some|this|that|those|these) (?:(?!about\b)[\p{L}\p{N}'’-]+ ){0,4}(?:slides|deck|presentation|files?|documents?|docs?|photos?|pictures?|spreadsheets?|sheets?|brief|notes|posters?|invoice|receipts?|pdf|tickets?|itinerary|recipe)(?: (?:from|of|for) [^,.!?]{1,60})?[.!?]*$/iu;
/** Words with a capital that begin a message and are nobody's name: "Send Happy birthday". */
const NO_NAME =
  /^(?:the|an?|who|what|when|where|why|how|my|our|your|his|her|their|this|that|these|those|some|any|all|it|i|we|you|yes|no|happy|merry|good|new|thanks?|hello|hi|dear|sorry|congratulations|christmas|easter|\p{L}+day)$/iu;
/** What to say when the owner asks for a task or an event. The card below it does the adding. */
const ADDITIONS: Record<Addition["kind"] | Unclear, string> = {
  task: "Here is the task. Check it, then press Add to Tasks. I can't add it myself.",
  event: "Here is the event. Check it, then press Add to calendar. I can't add it myself.",
  title: "What should it say? For example: Add a task to buy milk tomorrow.",
  month:
    "Is that a day or a month first? Ask me again with the month as a word. For example: Add a task to pay rent on 1 February.",
  time: "I couldn't read the time, so I haven't guessed. Give me a start, and an end or a length. For example: Create an event for lunch with Bob on Monday from 1pm to 2:30pm.",
  days: "In this demo I can only put together an event on one day. Calendar can do longer ones: open it and choose New event.",
  date: "Which day is it? For example: Create an event for lunch with Bob on Monday at 1pm.",
  repeats:
    "I can't set up something that repeats in this demo. Tasks and Calendar can: open one of them and choose how often.",
  several: "I can only take one at a time in this demo. Ask me for one, and then the next.",
};
const NO_SHOPPING_LIST =
  "I can't open your shopping list in this demo, so here is a task instead. Check it, then press Add to Tasks.";
const NO_REMINDERS =
  "I can't set reminders in this demo, but a task with a date shows up when you ask me what's on. Check this one, then press Add to Tasks.";
const ONE_AT_A_TIME =
  "I can only write to one person at a time in this demo, so I haven't written anything. Ask me for one message, and then the next.";
const CANT_CHANGE =
  "I can't make that change in this demo, so the draft is as it was. I can add a sentence, replace the whole message, change the subject, or make it shorter, warmer or more formal. For example: “Change: replace it with See you on Tuesday”.";
const NOT_FOUND = "I couldn't find anything about that in your pod, so I won't guess.";

const sentence = (text: string) => {
  const trimmed = text.trim().replace(/\s+/g, " ");
  const start = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  return /[.!?…]$/.test(start) ? start : `${start}.`;
};
const bullets = (lines: readonly string[]) => lines.map((line) => `• ${line}`).join("\n");
const plural = (count: number, one: string, many = `${one}s`) =>
  `${["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"][count] ?? count} ${count === 1 ? one : many}`;
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const COMMON = new Set(
  "about after again also always been before call can could does from have into just know like make more much need never often only over please prefer remember should some tell than that them then there they this those very want what when where which will with would your".split(
    " ",
  ),
);
const terms = (text: string) =>
  new Set(
    (text.toLowerCase().match(/[a-z]{4,}/g) ?? [])
      .filter((word) => !COMMON.has(word))
      .map((word) => word.replace(/s$/, "")),
  );
/** Remembered facts that share a word with the subject at hand. */
export function relevantMemories(memories: readonly string[], subject: string): string[] {
  const wanted = terms(subject);
  return memories.filter((fact) => [...terms(fact)].some((term) => wanted.has(term)));
}
/** Remembered facts beside an answer, in the owner's words, for the owner to weigh. */
const keptInMind = (facts: readonly string[]) =>
  facts.length === 0
    ? ""
    : `\n\nYou also told me: ${facts.map((fact) => `“${fact.replace(/\.$/, "")}”`).join(" and ")}.`;
/** How the owner signs, if they have asked for something other than their first name. */
function signature(memories: readonly string[]): string {
  for (const fact of memories.toReversed()) {
    const name = /\bsign\b.*?\b(?:as|with)\s+["“]?([\p{L}][\p{L} .'’-]{0,39}?)["”]?[.!]?$/iu.exec(
      fact,
    )?.[1];
    if (name) return name;
  }
  return "Alice";
}

function remember(said: string): DemoReply {
  const fact = said.trim();
  const refusal = checkRememberFact(fact);
  if (refusal === "too-long")
    return {
      text: `That is too long to remember. Keep it to ${MAX_REMEMBER_FACT_LENGTH} characters or fewer.`,
    };
  if (refusal === "control")
    return {
      text: "I can't remember that: it has characters that can't be seen. Type it again instead of pasting it.",
    };
  if (refusal) return { text: "Tell me what to remember, for example: /remember I prefer trains." };
  return { text: "I will remember that once you approve it.", remember: fact };
}

/** "she's bringing" becomes "you're bringing" when it is asked of the person themselves. */
function toReader(text: string): string {
  const words: Record<string, string> = {
    "she's": "you're",
    "he's": "you're",
    "they're": "you're",
    she: "you",
    he: "you",
    they: "you",
    her: "your",
    his: "your",
    their: "your",
    is: "are",
    has: "have",
  };
  return text
    .replace(/\b(she|he) (is|has)\b/gi, (_, __, verb: string) => `you ${words[verb.toLowerCase()]}`)
    .replace(
      /\b(she's|he's|they're|she|he|they|her|his|their)\b/gi,
      (word) => words[word.toLowerCase()] as string,
    );
}
type Verb = "reply" | "tell" | "remind" | "ask" | "thank";
const VERBS: Record<string, Verb> = {
  reply: "reply",
  respond: "reply",
  answer: "reply",
  "write back": "reply",
  "get back": "reply",
  write: "tell",
  send: "tell",
  message: "tell",
  email: "tell",
  tell: "tell",
  let: "tell",
  text: "tell",
  draft: "tell",
  remind: "remind",
  ask: "ask",
  thank: "thank",
};
const REQUEST = new RegExp(
  `^(?:please |can you |could you |would you |will you |help me (?:to )?|i(?:'d| would) like (?:you )?to |i want (?:you )?to )*(${Object.keys(
    VERBS,
  ).join("|")})\\b\\s*([\\s\\S]*)$`,
  "i",
);
/** Fixed openings, by what the owner asked for. */
const SUBJECTS: Record<Verb, string> = {
  reply: "A quick note",
  tell: "A quick note",
  remind: "A small reminder",
  ask: "A quick question",
  thank: "Thank you",
};
function wordsFor(verb: Verb, detail: string): string {
  if (verb === "remind")
    return sentence(
      `This is a reminder ${/^(?:to|about|that)\b/i.test(detail) ? detail : `about ${detail}`}`,
    );
  if (verb === "ask")
    return /^(?:if|whether|when|where|what|which|who|how|why)\b/i.test(detail)
      ? `Could you tell me ${toReader(detail).replace(/[.?!]+$/, "")}?`
      : `Could you ${toReader(detail.replace(/^(?:to|for)\s+/i, (m) => (/^for/i.test(m) ? "send me " : ""))).replace(/[.?!]+$/, "")}?`;
  if (verb === "thank")
    return sentence(`Thank you ${/^for\b/i.test(detail) ? detail : `for ${detail}`}`);
  return sentence(detail);
}
/** What follows the person's name: "Dana that I am late" gives "I am late". */
function detailAfter(rest: string, person: DemoPerson, verb: Verb): string {
  const name = new RegExp(
    `\\b(?:${person.called.join("|")})\\b(?:'s [a-z' ]*?(?:message|email|question))?`,
    "i",
  );
  const at = name.exec(rest) as RegExpExecArray;
  return (
    rest
      .slice(at.index + at[0].length)
      .replace(/^[\s,:.]*(?:(?:back|know|a (?:message|note|reply)|an email)\b[\s,:]*)*/i, "")
      // "Email Dana to say the posters are done." In "Ask Dana to tell them", it is hers to do.
      .replace(
        verb === "tell" || verb === "reply" ? /^(?:and )?to (?=(?:say|tell|let)\b)/i : /$^/,
        "",
      )
      .replace(
        /^(?:and )?(?:say(?:ing)?|tell(?:ing)? (?:her|him|them)|let(?:ting)? (?:her|him|them) know|that)\b[\s,:]*(?:that\s+)?/i,
        "",
      )
      .trim()
  );
}
interface Addressee {
  readonly person: DemoPerson;
  /** Somebody else is named beside them. */
  readonly several: boolean;
}
/**
 * Who a request is to. A name that only says what the message is about, or whose address is
 * wanted, is not somebody to write to.
 */
function addressee(verb: Verb, rest: string): Addressee | undefined {
  const [first, ...others] = peopleNamed(rest);
  if (!first) return undefined;
  const before = rest.slice(0, first.at).trim();
  const after = rest.slice(first.end);
  const mentioned = !/\bto$/i.test(before) && /\b(?:about|from|of|with|and)\b/i.test(before);
  if (/\b(?:address|number|phone|details)\s+(?:for|of|to)$/i.test(before)) return undefined;
  // "Send Bob's address to Dana" and "Write a note about Bob to Dana" are both to Dana.
  if (verb !== "reply" && (mentioned || /^['’]s\b/.test(after))) {
    const next = others.find(({ at }) => /\bto\s*$/i.test(rest.slice(0, at)));
    return next && { person: next.person, several: false };
  }
  const joined = /^\s*(?:,\s*)?(?:and|&|\+|plus)\s+(\S+)/i.exec(after)?.[1];
  const listed = others.find(({ at }) => /^\s*,\s*$/.test(rest.slice(first.end, at)));
  const several =
    (joined !== undefined && (peopleNamed(joined).length > 0 || /^(?!I\b)\p{Lu}/u.test(joined))) ||
    (listed !== undefined && /^\s*(?:,|&|and\b)/i.test(rest.slice(listed.end)));
  return { person: first.person, several };
}
/** "Email address for Dana?" and "Message from Bram today?" ask something. They order nothing. */
const asksAbout = (said: string, detail: string) =>
  /^(?:email|message|text|answer)\b[\s\S]*\?$/i.test(said) &&
  !/\bsay(?:ing)?\b|:/i.test(said) &&
  /\w/.test(detail) &&
  !/^(?:are|is|do|does|did|can|could|will|would|shall|should|what|when|where|who|how|why|which|if|has|have|any)\b/i.test(
    detail,
  );
const isScam = (entry: InboxEntry | undefined) => entry?.triage === "spam";

async function draftMessage(
  verb: Verb,
  rest: string,
  person: DemoPerson,
  k: DemoKnowledge,
): Promise<DemoReply> {
  const inbox = await k.inbox();
  const received = inbox.find((entry) => entry.from.hash === person.hash);
  const name = firstName(person.name);
  if (isScam(received))
    return {
      text: `I would leave that one alone. “${received?.subject}” ${received?.gist}. I haven't answered it.`,
    };
  // "about the posters" names the subject of the answer, not its words.
  const said = detailAfter(rest, person, verb);
  const raw = /[\p{L}\p{N}]/u.test(said) ? said : "";
  const detail = verb === "reply" && /^(?:about|on|regarding)\b/i.test(raw) ? "" : raw;
  const replying = verb === "reply" && received;
  const words = detail ? wordsFor(verb, detail) : replying ? received.reply : undefined;
  const thing = detail || rest.replace(/\s+(?:to|with)\s+\S+$/i, "");
  if (verb === "tell" && ATTACHMENT.test(thing))
    return {
      text: `I can't attach files in this demo. I can write to ${name} about it. For example: Tell ${name} the slides are ready.`,
    };
  if (!words)
    return {
      text: received
        ? `${person.name} wrote to you about “${received.subject}”. What would you like to say? For example: Reply to ${name} saying I will look at it tomorrow.`
        : `What would you like to say to ${name}? For example: Tell ${name} I will call tomorrow.`,
    };
  const subject = replying ? `Re: ${received.subject}` : SUBJECTS[verb];
  // A second answer to the same message takes the place of the first, so only one can be sent.
  const earlier = replying
    ? k.waiting.find(
        (request) =>
          request.intent.recipientHash === person.hash &&
          splitEmail(request.renderedPreview).subject === subject,
      )
    : undefined;
  const context = relevantMemories(k.memories, `${words} ${replying ? received.subject : ""}`);
  return {
    text: `${
      detail
        ? `Here is a message to ${name} in your words.`
        : `Here is a reply to ${name}, who ${received?.gist}.`
    } ${earlier ? "It replaces the draft that was waiting. " : ""}I will send it if you approve it.${keptInMind(context)}`,
    draft: {
      to: person,
      summary: replying ? `Reply to ${name}: ${received.subject}` : `${subject} to ${name}`,
      preview: emailPreview(person, subject, letter(person, words, signature(k.memories))),
      ...(earlier ? { replaces: earlier.id } : {}),
    },
  };
}

const splitEmail = (preview: string) => {
  const end = preview.indexOf("\n\n");
  const subject = /^Subject: (.*)$/m.exec(preview.slice(0, end))?.[1] ?? "";
  const paragraphs = preview.slice(end + 2).split("\n\n");
  return {
    subject,
    greeting: paragraphs[0] as string,
    body: paragraphs.slice(1, -1),
    signature: paragraphs.at(-1) as string,
  };
};
/** Changes to words already in the draft. Added to the letter, they would read as nonsense. */
const UNSUPPORTED = new RegExp(
  [
    // "Say Tuesday instead of Saturday", but not "say instead that ..." or "add that ...".
    "^(?!(?:please )?(?:replace (?:it|the (?:text|message)) with|(?:change )?(?:the )?subject|(?:also )?(?:add|mention|include))\\b).*\\b(?:instead of|rather than|instead[.!]?$)",
    "^(?:please |can you |could you |also |and )*(?:remove|delete|drop|cut(?! (?:it|this) (?:down|short)\\b)|make (?:it|this)\\b(?!.*\\b(?:short|brief|friendl|warm|nicer|kinder|formal|polite))|take (?:out|off|away)|leave out|swap|change(?! the subject\\b)|switch|correct|fix|undo|cc|bcc|copy|forward|translate|attach|move|put|use|rewrite (?:in|into)|replace(?! (?:it|the (?:text|message)) with\\b)|send (?:it|this|that|a copy) (?:to|at|on|by|from|tomorrow|later|now)|send to|(?:don['’]t|do not) (?:say|mention|include|use|send|tell|sign|write|add))\\b",
  ].join("|"),
  "is",
);
/** Turn "Change: ..." into a new version of a waiting request. The old one is retired. */
function change(instruction: string, proposal: ActionProposal | undefined): DemoReply {
  if (!proposal)
    return {
      text: "There is nothing waiting that I can change. Ask me for a draft first, for example: Reply to Dana.",
    };
  const wish = instruction.trim();
  if (!wish)
    return {
      text: "Tell me what to change, for example: “Change: say I will be ten minutes late” or “Change: make it shorter”.",
    };
  const to = personByHash(proposal.intent.recipientHash);
  if (!to) return { text: "I can't change that request. Decline it and ask me for a new draft." };
  if (UNSUPPORTED.test(wish)) return { text: CANT_CHANGE };
  const email = splitEmail(proposal.renderedPreview);
  let { subject, greeting, signature: signed } = email;
  let body = email.body;
  let did = "I have added that.";
  const replaced =
    /^(?:replace (?:it|the (?:text|message)) with|(?:just|instead|only) say|say instead|rewrite(?: it)?(?: as)?)\b[\s:,]*([\s\S]+)$/i.exec(
      wish,
    )?.[1];
  // "Say it will be a brief visit" is something to say, not a wish for a shorter message.
  const adding = /^(?:please )?(?:also )?(?:say|add|mention|tell (?:her|him|them)|include)\b/i.test(
    wish,
  );
  const newSubject =
    /^(?:change )?(?:the )?subject(?: line)?(?: to| should be| is)?[\s:]+([\s\S]+)$/i.exec(
      wish,
    )?.[1];
  if (newSubject) {
    subject = newSubject.trim().replace(/\s+/g, " ");
    did = "I have changed the subject.";
  } else if (replaced) {
    body = [sentence(replaced.replace(/^that\s+/i, ""))];
    did = "I have replaced the message with your words.";
  } else if (!adding && /\b(?:short|shorter|brief|briefer|cut (?:it|this) down)\b/i.test(wish)) {
    const first = (body[0] as string).split(/(?<=[.!?])\s+/)[0] as string;
    if (body.length === 1 && first === body[0])
      return { text: "It is only one sentence already. Tell me what to say instead." };
    body = [first];
    did = "I have cut it down to the first sentence.";
  } else if (!adding && /\b(?:friendl(?:y|ier)|warm(?:er)?|nicer|kinder)\b/i.test(wish)) {
    greeting = `Hello ${firstName(to.name)},`;
    body = [...body, "I hope you are having a good week."];
    did = "I have made it a little warmer.";
  } else if (!adding && /\b(?:formal|polite)\b/i.test(wish)) {
    greeting = `Dear ${to.name},`;
    signed = `Kind regards,\n${email.signature.split("\n").at(-1)}`;
    did = "I have made it more formal.";
  } else {
    const added = sentence(
      wish.replace(
        /^(?:please )?(?:(?:also )?(?:say|add|mention|tell (?:her|him|them)|include)\b[\s:,]*)?(?:that\s+)?/i,
        "",
      ),
    );
    body = [[...body, added].join(" ")];
  }
  return {
    text: `${did} This version replaces the earlier draft, and I will send it if you approve it.`,
    draft: {
      to,
      summary: String(proposal.intent.parameters.summary),
      preview: emailPreview(to, subject, [greeting, ...body, signed].join("\n\n")),
      replaces: proposal.id,
    },
  };
}

async function plan(text: string, k: DemoKnowledge): Promise<DemoReply> {
  const items = await k.items();
  const day = /\btomorrow\b/i.test(text) ? 1 : 0;
  const days = /\bweek\b/i.test(text) ? 7 : 1;
  const agenda = dayAgenda(items, k.now, day, days);
  const lead =
    days === 7 ? "Here are the next seven days." : `Here is ${day ? "tomorrow" : "today"}.`;
  const empty =
    days === 7
      ? "Your calendar and task list are clear for the next seven days."
      : `Nothing is planned for ${day ? "tomorrow" : "today"}.`;
  const facts = relevantMemories(
    k.memories,
    "meeting morning afternoon evening lunch weekend work",
  );
  return {
    text: `${agenda ? `${lead}\n\n${agenda}` : empty}${agenda ? keptInMind(facts) : ""}`,
  };
}
async function attention(k: DemoKnowledge): Promise<DemoReply> {
  const [items, inbox] = await Promise.all([k.items(), k.inbox()]);
  const today = whenOf(k.now);
  const due = items
    .filter(
      (item) => item.kind === "task" && !item.done && item.due && item.due.slice(0, 10) <= today,
    )
    .sort((a, b) => (a.due as string).localeCompare(b.due as string));
  const answers = inbox.filter((entry) => entry.reply);
  const requests = k.waiting.length + k.memoriesWaiting;
  const lines = [
    ...(requests ? [`${capital(plural(requests, "request"))} waiting for you in Approvals.`] : []),
    ...due
      .slice(0, 5)
      .map((item) =>
        (item.due as string).slice(0, 10) < today
          ? `${itemChip(item)} is overdue.`
          : `${itemChip(item)} is due today.`,
      ),
    ...answers.map((entry) => `${entry.from.name} ${entry.gist}.`),
  ];
  return {
    text: lines.length
      ? `This is what I would look at first:\n\n${bullets(lines)}${
          answers.length
            ? `\n\nI can draft an answer. Say, for example: Reply to ${firstName(
                (answers[0] as InboxEntry).from.name,
              )}.`
            : ""
        }`
      : "Nothing needs you right now. No approvals are waiting, no tasks are due today and no message needs an answer.",
  };
}
async function summary(k: DemoKnowledge): Promise<DemoReply> {
  const inbox = await k.inbox();
  if (!inbox.length) return { text: "My inbox is empty, or none of your accounts let me read it." };
  return {
    text: `I have read ${plural(inbox.length, "message")}:\n\n${bullets(
      inbox.map((entry) => `${entry.from.name}: ${entry.gist}.`),
    )}\n\nI can answer any of them. Nothing is sent until you approve it.`,
  };
}
const HEALTH =
  /\b(?:doses?|medic(?:ation|ations|ines?)|meds|tablets?|pills?|vitamins?|sleep|slept|weigh\w*|(?:my|many) steps|workouts?|heart rate|blood pressure|vaccin\w*|jabs?)\b|\b(?:i|i've) (?:miss(?:ed)?|skip(?:ped)?|taken?) (?:my|any) (?!(?:messages?|emails?|mail|calls?|meetings?|tasks?|deadlines?|appointments?|events?|news|train|flight|bus|turn|chance)\b)\w+/i;
const WHO_WROTE =
  /^(?:who|has any(?:one|body)|did any(?:one|body))\b.*\b(?:e?mail(?:ed)?|messaged?|writ(?:e|ten)|wrote|contact(?:ed)?)\b/i;
/** Who wrote, on the day asked about or at any time. */
async function whoWrote(text: string, k: DemoKnowledge): Promise<DemoReply> {
  const inbox = await k.inbox();
  const back = /\btoday\b/i.test(text) ? 0 : /\byesterday\b/i.test(text) ? -1 : undefined;
  const when = back === undefined ? "" : back ? " yesterday" : " today";
  const found = inbox.filter(
    ({ receivedAt }) =>
      back === undefined || plainDay(new Date(receivedAt)) === plainDay(k.now, back),
  );
  return {
    text: found.length
      ? `${capital(plural(found.length, "message"))} came in${when}, in the accounts I can read:\n\n${bullets(
          found.map((entry) => `${entry.from.name}: “${entry.subject}”`),
        )}`
      : `I found no messages${when ? ` from${when}` : ""} in the accounts I can read.`,
  };
}
/** The answer from the pod, with up to four of the things it came from. */
async function fromPod(text: string, k: DemoKnowledge): Promise<DemoReply> {
  const answer = await k.answer(text, await k.items());
  const facts = relevantMemories(k.memories, text);
  if (answer.kind === "not-found")
    return {
      text: facts.length
        ? `You told me: “${facts.map((fact) => fact.replace(/\.$/, "")).join("” and “")}”. I found nothing else about it in your pod.`
        : NOT_FOUND,
    };
  const sources = answer.sources.slice(0, 4).map(itemChip);
  return {
    text: `${answer.text}${sources.length ? `\n\n${bullets(sources)}` : ""}${keptInMind(facts)}`,
  };
}
const SAME_ANSWER =
  "I'm the demo agent. My answers come from fixed rules, so I would only say the same again. An agent that you run yourself can answer in another way, shorter or in more detail.";
const lead = (text: string, command: string) => text.slice(command.length).trim();
/** Answer one message from the owner. */
export async function replyTo(message: string, k: DemoKnowledge): Promise<DemoReply> {
  let text = message.trim();
  if (asksAnother(text)) return { text: SAME_ANSWER };
  if (/^\/remember(?=\s|$)/i.test(text)) return remember(lead(text, "/remember"));
  if (/^change\s*:/i.test(text)) return change(text.slice(text.indexOf(":") + 1), k.changing);
  const proposing = /^\/propose(?=\s|$)/i.test(text);
  if (proposing) text = lead(text, "/propose");
  // The inbox's "Ask the agent to reply" names the message by its subject.
  const about = /^Please help me reply to .*? about “([^”]+)”/.exec(text)?.[1];
  if (about) {
    const entry = (await k.inbox()).find(({ subject }) => subject === about);
    if (entry) return draftMessage("reply", entry.from.called[0] as string, entry.from, k);
  }
  const addition = proposing ? undefined : additionIn(plainText(text), k.now);
  if (addition) {
    const kind = typeof addition === "string" ? addition : addition.kind;
    const words = plainText(text);
    if (kind === "task" && asksShopping(words)) return { text: NO_SHOPPING_LIST };
    return { text: kind === "task" && asksReminder(words) ? NO_REMINDERS : ADDITIONS[kind] };
  }
  const request = REQUEST.exec(text);
  // "Can you tell Bob I am late?" asks the agent something. The message itself is no question.
  const asked = /^(?:please )?(?:can|could|would|will) you\b/i.test(text);
  const rest = (request?.[2] ?? "").replace(asked ? /\?+$/ : /$^/, "");
  if (request) {
    const verb = VERBS[(request[1] as string).toLowerCase()] as Verb;
    const mine = /^(?:me|us)\b/i.test(rest);
    const to = mine ? undefined : addressee(verb, rest);
    if (to && !asksAbout(text, detailAfter(rest, to.person, verb)))
      return to.several ? { text: ONE_AT_A_TIME } : draftMessage(verb, rest, to.person, k);
  }
  // "Tell me about Bob", "Email address for Dana?" and "Thank you" are for the agent itself.
  const forAgent = /^(?:me|us|you)\b/i.test(rest) || peopleNamed(rest).length > 0;
  const stranger =
    request &&
    !forAgent &&
    /^(?:to |a [\p{L} ]{1,30} to )?(\p{Lu}[\p{L}'’-]+)(?=[.!?]?$| (?:that|about|to|if|whether|when|for|the|an?|my|our|we|i|i['’]m|it|he|she|they|there)\b)/iu.exec(
      rest,
    )?.[1];
  if (stranger && /^\p{Lu}/u.test(stranger) && !NO_NAME.test(stranger))
    return {
      text: `I can't write to ${stranger}: they are not one of the people you let me write to. Those are ${DEMO_CONTACTS.map((person) => firstName(person.name)).join(", ")}.`,
    };
  if (proposing || (request && !forAgent))
    return {
      text: "Who is it for? I can write to people I know, for example: Tell Bob the labels look right.",
    };
  const wish = /^(?:please |can you |could you )*remember\b(?: that| to)?[\s:,]+([\s\S]+)$/i.exec(
    text,
  )?.[1];
  if (wish) return remember(wish);
  // Only the owner ends a memory, on the screen where they can see it.
  if (
    /^(?:please |can you |could you )*(?:forget|stop remembering|don't remember|do not remember)\b/i.test(
      text,
    )
  ) {
    const facts = relevantMemories(k.memories, text);
    return {
      text: `${facts.length ? `You told me: “${facts.map((fact) => fact.replace(/\.$/, "")).join("” and “")}”. ` : ""}I can't forget things from here. Open Memory in the menu and choose Forget beside what you want me to forget.`,
    };
  }
  if (/^(?:thanks|thank you|cheers|great|perfect|lovely|ok|okay)\b[^?]{0,30}$/i.test(text))
    return { text: "You're welcome." };
  if (
    /^(?:hi|hello|hey|good (?:morning|afternoon|evening)|help)\b[^?]{0,20}[?!.]?$/i.test(text) ||
    /\b(?:what|how) (?:can|do) you (?:do|help|work)\b/i.test(text) ||
    /\b(?:are you (?:real|an? (?:ai|bot|human|person|robot))|who are you)\b/i.test(text)
  )
    return { text: DEMO_HELP };
  if (
    /\b(?:what|anything)\b.*\b(?:you (?:remember|know about me)|have you remembered)\b/i.test(text)
  )
    return {
      text: k.memories.length
        ? `You have asked me to remember:\n\n${bullets(k.memories)}`
        : "Nothing yet. Tell me something with /remember and I will keep it once you approve it.",
    };
  if (WHO_WROTE.test(text)) return whoWrote(text, k);
  // "Did I miss any doses?" and "What does my sleep look like this week?" are about Health.
  const health = HEALTH.test(text);
  if (
    !health &&
    /\b(?:attention|urgent|(?:do|start with|look at|deal with|tackle) first|waiting for me|missed?|priorit(?:y|ies|ise))\b/i.test(
      text,
    )
  )
    return attention(k);
  if (
    !health &&
    /\b(?:plan|schedule|agenda|what's on|what is on|whats on|look like|busy)\b/i.test(text) &&
    /\b(?:week|day|today|tomorrow|tonight|on\??$)\b/i.test(text)
  )
    return plan(text, k);
  if (
    /\b(?:inbox|summari[sz]e|sum up)\b/i.test(text) ||
    /\b(?:any|new|read|check|my)\b.*\b(?:messages|emails|mail)\b/i.test(text)
  )
    return summary(k);
  if (
    /^(?:please |can you |could you )*(?:pay|buy|book|order|call|phone|transfer)\b(?! ?(?:numbers?|day|days|date|club|group|list|bill|slip|slips|rise|status|details?|confirmation|history|log|token|reference|fair|launch)\b|:)/i.test(
      text,
    )
  )
    return { text: CANNOT };
  // "Update Dana on the launch" is about telling, not about changing.
  if (
    CHANGES.test(text) &&
    // "Change the locks, when is that due?" asks about a task.
    !/\b(?:when|what|who|where|why|how)\b.*\?$/i.test(text) &&
    !/^(?:[Pp]lease )?[Uu]pdate \p{Lu}[\p{L}'’-]+ (?:on|about|that)\b/u.test(text)
  )
    return { text: NO_CHANGES };
  return fromPod(text, k);
}
