// AUTHORED-BY Claude Opus 5.6
import type { ActionProposal } from "@jeswr/agent-model";
import { exampleRecords } from "@jeswr/agent-model/testing";
import type { PodAnswer, PodItem } from "@jeswr/pod-ask";
import { describe, expect, it, vi } from "vitest";
import { plainText } from "../src/apps/agent/lib/conversation";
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
  .map(({ slug, from, subject, triage, gist, reply }) => ({
    slug,
    from,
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

describe("drafts", () => {
  it("answers a message with the reply its sender is waiting for", async () => {
    const { text, draft } = await say("Reply to Dana");
    expect(text).toContain("Here is a reply to Dana, who asks if you can come");
    expect(text).toContain("I will send it if you approve it.");
    expect(draft).toMatchObject({
      action: "SendMessage",
      to: dana,
      summary: "Reply to Dana: Helpers' meeting before the open day",
    });
    expect(draft?.preview).toMatch(
      /^To: Dana Finch <dana\.finch@example\.org>\nSubject: Re: Helpers' meeting before the open day\n\nHi Dana,\n\n/,
    );
    expect(draft?.preview).toMatch(/\n\nAlice$/);
    expect((await say("Please help me reply to message message-0. ")).draft?.to?.name).toBe(
      "Maya Quill",
    );
    // A slug that isn't in the inbox leaves an ordinary request.
    expect((await say("Reply to message nothing-here")).text).toContain("Who is it for?");
    expect((await say("Can you answer Dana about the posters?")).draft?.preview).toContain(
      "I will bring the posters",
    );
  });
  it.each([
    ["Reply to Dana saying I will be late", "I will be late."],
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
  it("changes what will be remembered", async () => {
    const changing = request("Remember: I like tea.", { action: `${AGENT}Remember` });
    expect((await say("Change: that I like green tea", { changing })).draft).toEqual({
      action: "Remember",
      summary: "Remember: I like green tea.",
      preview: "Remember: I like green tea.",
      replaces: changing.id,
    });
  });
});

describe("memories", () => {
  it("asks before keeping anything", async () => {
    for (const message of ["/remember I prefer trains", "Please remember that I prefer trains"])
      expect(await say(message)).toEqual({
        text: "I will remember that once you approve it.",
        draft: {
          action: "Remember",
          summary: "Remember: I prefer trains.",
          preview: "Remember: I prefer trains.",
        },
      });
    expect((await say("/remember")).text).toContain("Tell me what to remember");
    expect((await say(`/remember ${"a".repeat(501)}`)).text).toContain("too long");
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
