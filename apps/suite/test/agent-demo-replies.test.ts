// AUTHORED-BY Claude Opus 5.6

import type { ActionProposal } from "@jeswr/agent-model";
import { exampleRecords } from "@jeswr/agent-model/testing";
import type { PodAnswer, PodItem } from "@jeswr/pod-ask";
import { describe, expect, it, vi } from "vitest";
import { ANOTHER_ANSWER } from "@/apps/agent/lib/another-answer";
import { plainText } from "../src/apps/agent/lib/chips";
import {
  COURIER,
  type DemoPerson,
  demoMessagesAt,
  emailPreview,
  letter,
  personNamed,
} from "../src/apps/agent/lib/demo-people";
import { dayAgenda, itemChip, plainDay } from "../src/apps/agent/lib/demo-plan";
import {
  DEMO_HELP,
  type DemoKnowledge,
  type InboxEntry,
  relevantMemories,
  replyTo,
} from "../src/apps/agent/lib/demo-replies";
import { AGENT } from "../src/apps/agent/lib/paths";

/** A Wednesday, in the reader's own zone. */
const NOW = new Date(2026, 11, 23, 9, 0);
const at = (day: number, hour: number, minute = 0) =>
  new Date(2026, 11, day, hour, minute).toISOString();
const item = (rest: Partial<PodItem>): PodItem => ({
  url: "https://alice.demo.pod/x.ttl#it",
  kind: "event",
  app: "calendar",
  title: "Tea",
  ...rest,
});
const dana = personNamed("Dana") as DemoPerson;
const inbox: InboxEntry[] = demoMessagesAt(NOW.getTime())
  .filter(({ account }) => account === "gmail")
  .map(({ slug, from, subject, triage, gist, reply, minutesAgo }) => ({
    slug,
    from,
    receivedAt: new Date(NOW.getTime() - minutesAgo * 60_000).toISOString(),
    subject,
    triage,
    gist,
    reply,
  }));
const NOTHING: PodAnswer = { kind: "not-found", text: "", sources: [] };
const knowledge = (rest: Partial<DemoKnowledge> = {}): DemoKnowledge => ({
  now: NOW,
  items: async () => [],
  answer: () => NOTHING,
  inbox: async () => inbox,
  memories: [],
  waiting: [],
  memoriesWaiting: 0,
  ...rest,
});
const say = async (text: string, rest?: Partial<DemoKnowledge>) => {
  const reply = await replyTo(text, knowledge(rest));
  return { ...reply, text: plainText(reply.text) };
};
const request = (
  preview: string,
  intent: Partial<ActionProposal["intent"]> = {},
): ActionProposal => ({
  ...exampleRecords["action-proposal"],
  id: "https://alice.demo.pod/agent/proposals/one.ttl",
  renderedPreview: preview,
  intent: {
    ...exampleRecords["action-proposal"].intent,
    action: `${AGENT}SendMessage`,
    recipientHash: dana.hash,
    parameters: { summary: "Reply to Dana" },
    ...intent,
  },
});

describe("people", () => {
  it("finds the first person a sentence names, by whole words only", () => {
    expect(personNamed("Tell bob about Dana")?.name).toBe("Bob Meadow");
    expect(personNamed("the Merewick Courier")).toBe(COURIER);
    expect(personNamed("a bobbin and some samples")).toBeUndefined();
  });
});

describe("plans", () => {
  it("lays out each day with whole days first, then by the clock, with tasks after", () => {
    const text = dayAgenda(
      [
        item({ title: "Late", start: at(23, 17, 30), location: "Harbour office" }),
        item({ title: "Early", start: at(23, 8, 5) }),
        item({ title: "Also early", start: at(23, 8, 5) }),
        item({ title: "Holiday", start: "2026-12-23" }),
        item({ title: "Undated" }),
        item({ title: "Pay", kind: "task", due: "2026-12-20" }),
        item({ title: "Pack", kind: "task", due: at(23, 18) }),
        item({ title: "Done", kind: "task", due: "2026-12-23", done: true }),
        item({ title: "Someday", kind: "task" }),
        item({ title: "Elsewhere", kind: "note", start: "2026-12-23" }),
        item({ title: "Friday", start: "2026-12-25" }),
      ],
      NOW,
      0,
      7,
    );
    expect(plainText(text as string)).toBe(
      [
        "Wednesday 23 December",
        "• All day  Holiday",
        "• 08:05  Also early",
        "• 08:05  Early",
        "• 17:30  Late, Harbour office",
        "• Overdue  Pay",
        "• To do  Pack",
        "",
        "Friday 25 December",
        "• All day  Friday",
      ].join("\n"),
    );
    expect(dayAgenda([], NOW, 0, 7)).toBeUndefined();
  });
  it("shows something that is under way on the first day only, up to its last day", () => {
    const trip = item({ title: "Trip", start: "2026-12-21", end: "2026-12-24" });
    const ended = item({ title: "Ended", start: "2026-12-20", end: "2026-12-22" });
    const night = item({ title: "Night train", start: at(22, 22), end: at(23, 7) });
    const point = item({ title: "Past", start: at(22, 9) });
    const text = plainText(dayAgenda([trip, ended, night, point], NOW, 0, 3) as string);
    expect(text).toContain("Trip");
    expect(text).toContain("Night train");
    expect(text).not.toContain("Ended");
    expect(text).not.toContain("Past");
    expect(text).not.toContain("Thursday");
  });
  it("puts a repeating event on every day it takes place", () => {
    const text = dayAgenda(
      [
        item({
          title: "Stand-up",
          start: at(23, 9),
          occurrences: [{ start: at(23, 9) }, { start: at(24, 9) }],
        }),
      ],
      NOW,
      0,
      7,
    ) as string;
    expect(plainText(text).match(/Stand-up/g)).toHaveLength(2);
    expect(plainDay(NOW, 1)).toBe("Thursday 24 December");
  });
  it("links an item by name, and falls back to the bare name", () => {
    expect(itemChip(item({ title: " A\n B " }))).toBe(
      '@[A B](https://alice.demo.pod/x.ttl#it "chip:event")',
    );
    expect(itemChip(item({ kind: "recipe" }))).toContain("chip:link");
    expect(itemChip(item({ title: " ", url: "not an address" }))).toBe("Untitled");
  });
});

it("says where to forget something, and never answers as if it were a question", async () => {
  const facts = ["I am allergic to peanuts"];
  for (const words of ["Forget that I am allergic to peanuts", "Please forget about peanuts"]) {
    const { text } = await say(words, { memories: facts });
    expect(text).toContain("You told me: “I am allergic to peanuts”.");
    expect(text).toContain("Open Memory in the menu and choose Forget");
    expect(text).not.toContain("found nothing");
  }
  expect((await say("Forget my shoe size", { memories: facts })).text).toMatch(/^I can't forget/);
  expect(DEMO_HELP).toContain("sum up your inbox");
});
describe("drafts", () => {
  it("answers a message with the reply its sender is waiting for", async () => {
    const { text, draft } = await say("Reply to Dana");
    expect(text).toContain("Here is a reply to Dana, who asks if you can come");
    expect(text).toContain("I will send it if you approve it.");
    expect(draft).toMatchObject({
      to: dana,
      summary: "Reply to Dana: Helpers' meeting before the open day",
    });
    expect(draft?.preview).toMatch(
      /^To: Dana Finch <dana\.finch@example\.org>\nSubject: Re: Helpers' meeting before the open day\n\nHi Dana,\n\n/,
    );
    expect(draft?.preview).toMatch(/\n\nAlice$/);
    // The inbox names the message, so this answers that one and not the newest from its sender.
    const maya = (await say("Reply to Maya")).draft?.preview.match(/^Subject: Re: (.*)$/m)?.[1];
    expect(
      (await say(`Please help me reply to Maya Quill about “${maya}”. `)).draft?.to?.name,
    ).toBe("Maya Quill");
    // A subject that isn't in the inbox leaves an ordinary request.
    expect(
      (await say("Please help me reply to the message about “nothing here”. ")).draft,
    ).toBeUndefined();
    expect((await say("Can you answer Dana about the posters?")).draft?.preview).toContain(
      "I will bring the posters",
    );
  });
  it.each([
    ["Reply to Dana saying I will be late", "I will be late."],
    ["Email Dana to say the posters are done", "The posters are done."],
    ["Email Dana to tell her that the posters are done", "The posters are done."],
    ["Write to Dana to let her know the posters are done", "The posters are done."],
    ["Ask Carol to tell them about the map", "Could you tell them about the map?"],
    ["Can you tell Bob that the labels look right?", "The labels look right."],
    ["let Maya know I booked the tram", "I booked the tram."],
    ["Remind Sam to bring the adapter", "This is a reminder to bring the adapter."],
    ["Remind Sam the slides", "This is a reminder about the slides."],
    ["Ask Bram if he's free on Friday", "Could you tell me if you're free on Friday?"],
    ["Ask Bob whether she has her keys.", "Could you tell me whether you have your keys?"],
    ["Ask Carol to send her photos", "Could you send your photos?"],
    ["Ask Carol for the photos", "Could you send me the photos?"],
    ["Thank Alex for the seeds", "Thank you for the seeds."],
    ["Thank Alex the seeds", "Thank you for the seeds."],
    ["/propose tell Bob the map works!", "The map works!"],
  ])("writes %s in the owner's words", async (message, words) => {
    const { draft } = await say(message);
    expect(draft?.preview).toContain(`,\n\n${words}\n\nAlice`);
  });
  it("replaces an answer to the same message that is still waiting", async () => {
    const same = request(
      emailPreview(dana, "Re: Helpers' meeting before the open day", letter(dana, "Yes.")),
    );
    const other = request(emailPreview(dana, "Posters", letter(dana, "Yes.")));
    const { text, draft } = await say("Reply to Dana", { waiting: [other, same] });
    expect(text).toContain("It replaces the draft that was waiting.");
    expect(draft?.replaces).toBe(same.id);
    expect((await say("Reply to Dana", { waiting: [other] })).draft?.replaces).toBeUndefined();
    expect((await say("Tell Dana hello", { waiting: [same] })).draft?.replaces).toBeUndefined();
  });
  it("asks for what is missing instead of guessing", async () => {
    expect((await say("Tell Bob")).text).toContain("What would you like to say to Bob?");
    expect((await say("Tell Dana")).text).toContain("Dana Finch wrote to you about");
    expect((await say("Reply to the Merewick Courier")).text).toContain(
      "What would you like to say?",
    );
    expect((await say("Tell everyone hello")).text).toContain("Who is it for?");
    expect((await say("/propose something nice")).text).toContain("Who is it for?");
  });
  it("won't answer a message that looks like a scam", async () => {
    const reply = await say("Reply to the parcel message");
    expect(reply.draft).toBeUndefined();
    expect(reply.text).toContain("I would leave that one alone.");
  });
  it("uses what the owner asked it to remember", async () => {
    const { text, draft } = await say("Reply to Dana", {
      memories: ["I prefer afternoon meetings.", "I like oat milk.", "Sign my emails as Al."],
    });
    expect(text).toContain("You also told me: “I prefer afternoon meetings”.");
    expect(text).not.toContain("oat milk");
    expect(draft?.preview).toMatch(/\n\nAl$/);
    expect(relevantMemories(["I love trains"], "which train is it")).toEqual(["I love trains"]);
    expect(relevantMemories(["to be"], "of a")).toEqual([]);
  });
});

describe("changes to a draft", () => {
  const body = "Friday works for me. I will bring the posters.";
  const draft = request(emailPreview(dana, "Re: Meeting", letter(dana, body)));
  it.each([
    ["Change: say I will bring snacks", `Hi Dana,\n\n${body} I will bring snacks.\n\nAlice`],
    ["change: replace it with See you there", "Hi Dana,\n\nSee you there.\n\nAlice"],
    ["Change: make it shorter", "Hi Dana,\n\nFriday works for me.\n\nAlice"],
    [
      "Change: friendlier please",
      `Hello Dana,\n\n${body}\n\nI hope you are having a good week.\n\nAlice`,
    ],
    ["Change: more formal", `Dear Dana Finch,\n\n${body}\n\nKind regards,\nAlice`],
  ])("%s", async (message, words) => {
    const reply = await say(message, { changing: draft });
    expect(reply.draft).toMatchObject({ replaces: draft.id, to: dana, summary: "Reply to Dana" });
    expect(reply.draft?.preview).toBe(emailPreview(dana, "Re: Meeting", words));
    expect(reply.text).toContain("This version replaces the earlier draft");
  });
  it("changes the subject, and copes with a draft that has none", async () => {
    expect(
      (await say("Change: the subject to Friday  tea", { changing: draft })).draft?.preview,
    ).toContain("Subject: Friday tea\n");
    expect(
      (await say("Change: say yes", { changing: request("To: Dana\n\nHi\n\nWords.\n\nAlice") }))
        .draft?.preview,
    ).toContain("Subject: \n");
  });
  it("says so when there is nothing to change or nothing asked", async () => {
    expect((await say("Change: say yes")).text).toContain("nothing waiting");
    expect((await say("Change:", { changing: draft })).text).toContain("Tell me what to change");
    const single = request(emailPreview(dana, "Hi", letter(dana, "See you there.")));
    const reply = await say("Change: shorter", { changing: single });
    expect(reply).toEqual({
      text: "It is only one sentence already. Tell me what to say instead.",
    });
    const unknown = request("x", { recipientHash: "sha256:someone" });
    expect((await say("Change: say yes", { changing: unknown })).text).toContain(
      "can't change that request",
    );
  });
});

describe("changes the demo can't make", () => {
  const draft = request(emailPreview(dana, "Re: Meeting", letter(dana, "Saturday suits me. Bye.")));
  it.each([
    "say Tuesday instead of Saturday",
    "say Tuesday rather than Saturday",
    "say Tuesday instead",
    "remove the last sentence",
    "please delete the bit about Saturday",
    "cut the second line",
    "replace Saturday with Tuesday",
    "change Saturday to Tuesday",
    "send it to Bram too",
    "cc Bram",
    "translate it into French",
    "don't mention Saturday",
    "make it funnier",
  ])("leaves the draft alone for “%s”, and says what it can do", async (wish) => {
    const reply = await say(`Change: ${wish}`, { changing: draft });
    expect(reply.draft).toBeUndefined();
    expect(reply.text).toContain("I can't make that change in this demo");
    expect(reply.text).toContain("I can add a sentence, replace the whole message");
  });
  it.each([
    ["Saturday no longer works", "Saturday suits me. Bye. Saturday no longer works."],
    [
      "add that I'd like tea instead of coffee",
      "Saturday suits me. Bye. I'd like tea instead of coffee.",
    ],
    [
      "say it will be a brief, formal visit in warmer clothes",
      "Saturday suits me. Bye. It will be a brief, formal visit in warmer clothes.",
    ],
    ["don't worry about the posters", "Saturday suits me. Bye. Don't worry about the posters."],
    ["replace it with Tuesday instead of Saturday", "Tuesday instead of Saturday."],
    ["cut it down", "Saturday suits me."],
  ])("still does “%s”", async (wish, words) => {
    const reply = await say(`Change: ${wish}`, { changing: draft });
    expect(reply.draft?.preview).toBe(emailPreview(dana, "Re: Meeting", letter(dana, words)));
  });
  it("changes the subject when asked to change it", async () => {
    const reply = await say("Change: change the subject to Tuesday", { changing: draft });
    expect(reply.draft?.preview).toContain("Subject: Tuesday\n");
  });
});

describe("things to change, and things to send", () => {
  it.each([
    "Phone number for Dana",
    "Book club: when is it?",
    "Pay day: when is it?",
    "Order number for the cake",
  ])("looks “%s” up", async (question) => {
    expect((await say(question)).text).not.toContain("I can't do that");
  });
  it.each([
    "Send Dana my photos from the party",
    "Email Dana the notes from today",
    "Send the launch slides to Dana",
  ])("says that it can't attach what “%s” asks for", async (wish) => {
    expect((await say(wish)).text).toContain("I can't attach files in this demo");
  });
  it.each([
    "Mark the poster task as done",
    "Add sun cream to the packing list",
    "Move the launch to Friday",
    "Please cancel my dentist appointment",
    "Tick off milk",
    "Can you mark the poster as done?",
  ])("says that “%s” is for the app itself", async (wish) => {
    const reply = await say(wish);
    expect(reply.text).toContain("I can't change what is already in your apps in this demo");
    expect(reply.draft).toBeUndefined();
  });
  it("offers a task for the shopping list, and says that it can't open the list", async () => {
    expect((await say("Add milk to my shopping list")).text).toBe(
      "I can't open your shopping list in this demo, so here is a task instead. Check it, then press Add to Tasks.",
    );
  });
  it.each([
    "Check whether the poster is done",
    "Check my calendar and see if the design is finished",
    "Update me on the launch",
    "Update Dana on the launch",
    "Move-in date?",
    "Complete list of my tasks?",
    "Mark said it's done",
    "Change the locks, when is that due?",
    "Send Happy birthday",
    "Tell The Crew we start at nine",
    "Send Christmas wishes",
  ])("does not take “%s” for a change or for a stranger's name", async (wish) => {
    const { text } = await say(wish);
    expect(text).not.toContain("I can't change what is already");
    expect(text).not.toContain("I can't write to");
  });
  it.each([
    "Tell Bob thanks for the photos",
    "Write to Bob about the poster",
    "Tell Dana yes to the brief",
  ])("writes “%s”, which only mentions a file", async (wish) => {
    expect((await say(wish)).draft).toBeDefined();
  });
  it("can't attach a file, and says how to write about it", async () => {
    const reply = await say("Email Bram the launch slides");
    expect(reply.draft).toBeUndefined();
    expect(reply.text).toContain("I can't attach files in this demo. I can write to Bram about it");
  });
  it("names the people it can write to when asked for somebody else", async () => {
    const reply = await say("Tell Tomas I am running late");
    expect(reply.draft).toBeUndefined();
    expect(reply.text).toMatch(/^I can't write to Tomas: .*Those are .*Dana/);
  });
});

describe("tasks and events", () => {
  it.each([
    ["Add a task to buy milk tomorrow", "press Add to Tasks"],
    ["Create an event for lunch with Bob on Monday at 1pm", "press Add to calendar"],
    ["Remind me to call Carol tomorrow", "I can't set reminders in this demo"],
    ["Add a task", "What should it say?"],
    ["Create an event for lunch with Bob", "Which day is it?"],
    ["Add a task to water the plants every Monday", "something that repeats"],
    ["Add a task to rest and an event for lunch on Monday", "one at a time"],
  ])("answers “%s” without saying that anything was added", async (message, part) => {
    const reply = await say(message);
    expect(reply.text).toContain(part);
    expect(reply.draft).toBeUndefined();
    expect(reply.remember).toBeUndefined();
  });
  it("still writes to the person a message is for", async () => {
    expect((await say("Remind Bob to add a task for the labels")).draft?.to.name).toBe(
      "Bob Meadow",
    );
    expect((await say("/propose Add a task to rest")).text).toContain("Who is it for?");
  });
});

describe("who a message is to", () => {
  it.each([
    "Remind me to call Carol tomorrow",
    "Please remind me about Bob's birthday",
  ])("sets no reminder and writes to nobody for “%s”", async (message) => {
    const reply = await say(message);
    expect(reply.draft).toBeUndefined();
    expect(reply.text).toContain("I can't set reminders in this demo");
  });
  it.each([
    "Tell Bob and Maya I am late",
    "Tell bob & maya I am late",
    "Tell Bob, Maya and Carol I am late",
    "Tell Bob and Priya I am late",
  ])("writes to one person at a time: “%s”", async (message) => {
    const reply = await say(message);
    expect(reply.draft).toBeUndefined();
    expect(reply.text).toContain("one person at a time");
  });
  it.each([
    ["Tell Bob and I will be there", "Bob"],
    ["Tell Bob, Maya is coming", "Bob"],
    ["Write a note about Maya to Bob: she is coming", "Bob"],
    ["Reply to the message from Dana", "Dana"],
  ])("writes to the person meant in “%s”", async (message, name) => {
    expect((await say(message)).draft?.to.called).toContain(name.toLowerCase());
  });
  it.each([
    "Email address for Dana?",
    "Send me the number for Bob",
    "Message from Dana?",
    "Email Dana sent yesterday?",
    "Tell me about Bob",
    "Remind me when Bob is coming",
    "Send Bob's address",
  ])("answers “%s” from the pod instead of writing", async (message) => {
    const reply = await say(message);
    expect(reply.draft).toBeUndefined();
    expect(reply.text).toContain("I couldn't find anything about that");
  });
  it("still writes questions, and asks what to say when there are no words", async () => {
    expect((await say("Message Bob are you coming?")).draft?.preview).toContain("Are you coming?");
    expect((await say("Email Bob saying lunch tomorrow?")).draft?.preview).toContain(
      "Lunch tomorrow?",
    );
    expect((await say("Text Bob?")).text).toContain("What would you like to say to Bob?");
    expect((await say("Send Bob's address to Carol")).text).toContain(
      "What would you like to say to Carol?",
    );
  });
  it("takes thanks for thanks", async () => {
    expect((await say("Thank you")).text).toBe("You're welcome.");
  });
});

describe("memories", () => {
  it("asks before keeping anything", async () => {
    for (const message of ["/remember I prefer trains", "Please remember that I prefer trains"])
      expect(await say(message)).toEqual({
        text: "I will remember that once you approve it.",
        remember: "I prefer trains",
      });
    expect((await say("/remember")).text).toContain("Tell me what to remember");
    expect((await say(`/remember ${"a".repeat(301)}`)).text).toContain("300 characters");
    const hidden = await say("/remember I like\u202e tea");
    expect(hidden.text).toContain("characters that can't be seen");
    expect(hidden.remember).toBeUndefined();
  });
  it("lists what it keeps", async () => {
    expect((await say("What do you remember?")).text).toContain("Nothing yet.");
    expect((await say("what do you know about me", { memories: ["I like tea."] })).text).toBe(
      "You have asked me to remember:\n\n• I like tea.",
    );
  });
});

describe("answers", () => {
  const items = async () => [
    item({ title: "Review", start: at(24, 14) }),
    item({ title: "Pay rent", kind: "task", due: "2026-12-20" }),
    item({ title: "Pack", kind: "task", due: "2026-12-23" }),
  ];
  it("plans a week, today and tomorrow", async () => {
    const memories = ["I prefer afternoon meetings."];
    const week = (await say("What's on this week?", { items, memories })).text;
    expect(week).toContain("Here are the next seven days.");
    expect(week).toContain("• 14:00  Review");
    expect(week).toContain("You also told me: “I prefer afternoon meetings”.");
    expect((await say("Plan my day", { items })).text).toContain(
      "Here is today.\n\nWednesday 23 December",
    );
    expect((await say("What's my schedule for tomorrow?", { items })).text).toContain(
      "Here is tomorrow.\n\nThursday 24 December",
    );
    expect((await say("Plan my week")).text).toContain("are clear for the next seven days");
    expect((await say("Plan today")).text).toBe("Nothing is planned for today.");
    expect((await say("Plan tomorrow")).text).toBe("Nothing is planned for tomorrow.");
  });
  it("says what needs the owner first", async () => {
    const { text } = await say("What needs my attention?", {
      items,
      waiting: [request("x"), request("y")],
    });
    expect(text).toContain("• Two requests waiting for you in Approvals.");
    expect(text).toContain("• Pay rent is overdue.\n• Pack is due today.");
    expect(text).toContain("• Bram Kerst needs the launch slides");
    expect(text).toContain("Say, for example: Reply to Dana.");
    expect(
      (await say("anything urgent?", { waiting: [request("x")], inbox: async () => [] })).text,
    ).toBe("This is what I would look at first:\n\n• One request waiting for you in Approvals.");
    expect((await say("anything urgent?", { inbox: async () => [] })).text).toContain(
      "Nothing needs you right now.",
    );
  });
  it("doesn't take every “first” for a question about priorities", async () => {
    const answer = vi.fn(() => NOTHING);
    expect((await say("Which passport expires first?", { answer })).text).toContain(
      "I couldn't find anything",
    );
    expect(answer).toHaveBeenCalled();
    expect((await say("What should I do first?")).text).toContain("what I would look at first");
  });
  it("says who wrote, on the day asked about", async () => {
    const today = (await say("Who emailed me today?")).text;
    expect(today).toContain("came in today, in the accounts I can read:");
    expect(today).toContain("• Dana Finch: “Helpers' meeting before the open day”");
    expect(today).not.toContain("Harbour News");
    expect((await say("Did anyone write to me yesterday?")).text).toContain("came in yesterday");
    expect((await say("Who has messaged me?")).text).toContain("Six messages came in, in");
    expect((await say("Who emailed me today?", { inbox: async () => [] })).text).toBe(
      "I found no messages from today in the accounts I can read.",
    );
    expect((await say("Has anyone written?", { inbox: async () => [] })).text).toBe(
      "I found no messages in the accounts I can read.",
    );
  });
  it("sums up the inbox", async () => {
    const { text } = await say("Sum up my inbox");
    expect(text).toContain("I have read six messages:");
    expect(text).toContain("• Parcel Desk: looks like a scam");
    expect((await say("Any new messages?", { inbox: async () => [] })).text).toContain(
      "My inbox is empty",
    );
    const many = Array.from({ length: 12 }, () => inbox[0] as InboxEntry);
    expect((await say("check my mail", { inbox: async () => many })).text).toContain(
      "I have read 12 messages",
    );
  });
  it("answers other questions from the pod, and says when it can't", async () => {
    const answer = vi.fn(
      (): PodAnswer => ({
        kind: "fact",
        text: "You fly on Friday.",
        sources: [item({ title: "Flight" })],
      }),
    );
    expect((await say("When do I fly?", { answer })).text).toBe("You fly on Friday.\n\n• Flight");
    expect(answer).toHaveBeenCalledWith("When do I fly?", []);
    expect(
      (await say("When?", { answer: () => ({ kind: "fact", text: "Soon.", sources: [] }) })).text,
    ).toBe("Soon.");
    expect((await say("What is the wifi password?")).text).toBe(
      "I couldn't find anything about that in your pod, so I won't guess.",
    );
    expect((await say("How do I take coffee?", { memories: ["I take coffee black."] })).text).toBe(
      "You told me: “I take coffee black”. I found nothing else about it in your pod.",
    );
  });
  it("explains itself, takes thanks and turns down what it can't do", async () => {
    for (const hello of ["Hello", "help", "What can you do?", "Are you an AI?"])
      expect((await say(hello)).text).toBe(DEMO_HELP);
    expect((await say("Thanks, that is great")).text).toBe("You're welcome.");
    expect((await say("Pay the electricity bill")).text).toContain("I can't do that in this demo.");
  });
});

describe("what is about Health, or can't be read", () => {
  const answer = () => ({ kind: "fact" as const, text: "From Health.", sources: [] });
  it.each([
    "Have I missed any iron doses this week?",
    "Did I miss my iron yesterday?",
    "What does my sleep look like this week?",
    "Which tablets are on the plan for today?",
  ])("answers “%s” from the pod", async (question) => {
    expect((await say(question, { answer })).text).toContain("From Health.");
  });
  it.each([
    "Did I miss any messages?",
    "What does my week look like?",
  ])("still plans and sums up for “%s”", async (question) => {
    expect((await say(question, { answer })).text).not.toContain("From Health.");
  });
  it.each([
    ["Add a task to pay rent on 1/2", "month as a word"],
    ["Create an event called Gig tomorrow at 8pm until late", "couldn't read the time"],
    ["Create an event called Trip on Monday for 3 days", "an event on one day"],
    ["Add a task to read the reminder leaflet", "Here is the task."],
  ])("says what to do about “%s”", async (message, part) => {
    expect((await say(message)).text).toContain(part);
  });
});

it("says why it has no other answer", async () => {
  for (const { words } of ANOTHER_ANSWER)
    expect((await say(words)).text).toContain("My answers come from fixed rules");
});
