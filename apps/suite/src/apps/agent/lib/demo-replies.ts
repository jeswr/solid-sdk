// AUTHORED-BY Claude Opus 5.6
/**
 * What the demo agent says. Fixed rules, not a model: a request is matched to one of the things
 * the agent can do, and anything else is a question for the owner's own pod. Everything it says
 * comes from the pod, its inbox or the owner's words, and it says so when it can't help.
 */
import type { ActionProposal } from "@jeswr/agent-model";
import type { PodAnswer, PodItem } from "@jeswr/pod-ask";
import {
  type DemoPerson,
  emailPreview,
  firstName,
  letter,
  personByHash,
  personNamed,
} from "./demo-people";
import { dayAgenda, itemChip, whenOf } from "./demo-plan";

/** A message in the agent's inbox, with what the rules make of it. */
export interface InboxEntry {
  readonly slug: string;
  readonly from: DemoPerson;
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
  /** The waiting request that a "Change:" message is about. */
  readonly changing?: ActionProposal | undefined;
}
/** Something the agent would do, if the owner approves it. */
export interface DemoDraft {
  readonly action: "SendMessage" | "Remember";
  readonly to?: DemoPerson;
  readonly summary: string;
  readonly preview: string;
  readonly replaces?: string;
}
export interface DemoReply {
  readonly text: string;
  readonly draft?: DemoDraft;
}

export const DEMO_HELP =
  "I can plan your day or week, answer questions about what is in your pod, sum up my inbox, write messages for you to approve, and remember things you tell me.\n\nTry one of these:\n• What's on this week?\n• What needs my attention?\n• Reply to Dana\n• Remember that I prefer afternoon meetings\n\nI am a demo agent. My answers come from fixed rules, not an AI model, and nothing leaves your browser.";
const CANNOT =
  "I can't do that in this demo. I can plan your days, answer questions about your pod, write messages for you to approve and remember things.";
const NOT_FOUND = "I couldn't find anything about that in your pod, so I won't guess.";
const MEMORY_LIMIT = 500;

const sentence = (text: string) => {
  const trimmed = text.trim().replace(/\s+/g, " ");
  const start = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  return /[.!?…]$/.test(start) ? start : `${start}.`;
};
const bullets = (lines: readonly string[]) => lines.map((line) => `• ${line}`).join("\n");
const plural = (count: number, one: string, many = `${one}s`) =>
  `${["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"][count] ?? count} ${count === 1 ? one : many}`;
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The stored fact behind a "Remember:" request. */
export const rememberedFact = (proposal: Pick<ActionProposal, "renderedPreview">) =>
  proposal.renderedPreview.replace(/^Remember:\s*/, "");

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

function remember(fact: string): DemoReply {
  const text = fact.trim();
  if (!text) return { text: "Tell me what to remember, for example: /remember I prefer trains." };
  if (text.length > MEMORY_LIMIT)
    return {
      text: `That is too long to remember. Keep it to ${MEMORY_LIMIT} characters or fewer.`,
    };
  const stated = sentence(text);
  return {
    text: "I will remember that once you approve it.",
    draft: {
      action: "Remember",
      summary: `Remember: ${stated}`,
      preview: `Remember: ${stated}`,
    },
  };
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
function detailAfter(rest: string, person: DemoPerson): string {
  const name = new RegExp(
    `\\b(?:${person.called.join("|")})\\b(?:'s [a-z' ]*?(?:message|email|question))?`,
    "i",
  );
  const at = name.exec(rest) as RegExpExecArray;
  return rest
    .slice(at.index + at[0].length)
    .replace(/^[\s,:.]*(?:(?:back|know|a (?:message|note|reply)|an email)\b[\s,:]*)*/i, "")
    .replace(/^(?:and )?(?:say(?:ing)?|telling (?:her|him|them)|that)\b[\s,:]*(?:that\s+)?/i, "")
    .trim();
}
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
  const raw = detailAfter(rest, person);
  const detail = verb === "reply" && /^(?:about|on|regarding)\b/i.test(raw) ? "" : raw;
  const replying = verb === "reply" && received;
  const words = detail ? wordsFor(verb, detail) : replying ? received.reply : undefined;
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
      action: "SendMessage",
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
  if (proposal.intent.action.endsWith("Remember")) {
    const fact = sentence(wish.replace(/^(?:remember|to|that|it to|to say)\b[\s:]*/i, ""));
    return {
      text: "I have changed it. I will remember this version once you approve it.",
      draft: {
        action: "Remember",
        summary: `Remember: ${fact}`,
        preview: `Remember: ${fact}`,
        replaces: proposal.id,
      },
    };
  }
  const to = personByHash(proposal.intent.recipientHash);
  if (!to) return { text: "I can't change that request. Decline it and ask me for a new draft." };
  const email = splitEmail(proposal.renderedPreview);
  let { subject, greeting, signature: signed } = email;
  let body = email.body;
  let did = "I have added that.";
  const replaced =
    /^(?:replace (?:it|the (?:text|message)) with|(?:just|instead|only) say|say instead|rewrite(?: it)?(?: as)?)\b[\s:,]*([\s\S]+)$/i.exec(
      wish,
    )?.[1];
  const newSubject = /^(?:the )?subject(?: line)?(?: to| should be| is)?[\s:]+([\s\S]+)$/i.exec(
    wish,
  )?.[1];
  if (newSubject) {
    subject = newSubject.trim().replace(/\s+/g, " ");
    did = "I have changed the subject.";
  } else if (replaced) {
    body = [sentence(replaced.replace(/^that\s+/i, ""))];
    did = "I have replaced the message with your words.";
  } else if (/\b(?:short|shorter|brief|briefer)\b/i.test(wish)) {
    const first = (body[0] as string).split(/(?<=[.!?])\s+/)[0] as string;
    if (body.length === 1 && first === body[0])
      return { text: "It is only one sentence already. Tell me what to say instead." };
    body = [first];
    did = "I have cut it down to the first sentence.";
  } else if (/\b(?:friendl(?:y|ier)|warm(?:er)?|nicer|kinder)\b/i.test(wish)) {
    greeting = `Hello ${firstName(to.name)},`;
    body = [...body, "I hope you are having a good week."];
    did = "I have made it a little warmer.";
  } else if (/\b(?:formal|polite)\b/i.test(wish)) {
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
      action: "SendMessage",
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
  const lines = [
    ...(k.waiting.length
      ? [`${capital(plural(k.waiting.length, "request"))} waiting for you in Approvals.`]
      : []),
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
const lead = (text: string, command: string) => text.slice(command.length).trim();
/** Answer one message from the owner. */
export async function replyTo(message: string, k: DemoKnowledge): Promise<DemoReply> {
  let text = message.trim();
  if (/^\/remember(?=\s|$)/i.test(text)) return remember(lead(text, "/remember"));
  if (/^change\s*:/i.test(text)) return change(text.slice(text.indexOf(":") + 1), k.changing);
  const proposing = /^\/propose(?=\s|$)/i.test(text);
  if (proposing) text = lead(text, "/propose");
  // The inbox's "Ask the agent to reply" names the message by its place in the inbox.
  const about = /\bmessage ([A-Za-z0-9._-]{1,128})\b/.exec(text)?.[1]?.replace(/\.$/, "");
  if (about) {
    const entry = (await k.inbox()).find(({ slug }) => slug === about);
    if (entry) return draftMessage("reply", entry.from.called[0] as string, entry.from, k);
  }
  const request = REQUEST.exec(text);
  // "Can you tell Bob I am late?" asks the agent something. The message itself is no question.
  const asked = /^(?:please )?(?:can|could|would|will) you\b/i.test(text);
  const rest = (request?.[2] ?? "").replace(asked ? /\?+$/ : /$^/, "");
  const person = personNamed(rest);
  if (request && person)
    return draftMessage(VERBS[(request[1] as string).toLowerCase()] as Verb, rest, person, k);
  if (proposing || request)
    return {
      text: "Who is it for? I can write to people I know, for example: Tell Bob the labels look right.",
    };
  const wish = /^(?:please |can you |could you )*remember\b(?: that| to)?[\s:,]+([\s\S]+)$/i.exec(
    text,
  )?.[1];
  if (wish) return remember(wish);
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
  if (/\b(?:attention|urgent|first|waiting for me|missed?|priorit(?:y|ies|ise))\b/i.test(text))
    return attention(k);
  if (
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
    /^(?:please |can you |could you )*(?:pay|buy|book|order|delete|remove|call|phone|cancel|transfer|move)\b/i.test(
      text,
    )
  )
    return { text: CANNOT };
  return fromPod(text, k);
}
