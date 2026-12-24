// AUTHORED-BY Claude Opus 5.6
/** What the second product review found, on small pods that hold only what each case needs. */
import { describe, expect, it } from "vitest";
import { answerQuestion, type PodItem } from "../src/index.js";
import { make, options, pod } from "./pod.js";
import { trapPod } from "./trap-pod.js";

const ask = (question: string, items: readonly PodItem[] = trapPod) =>
  answerQuestion(question, items, options);
const text = (question: string, items?: readonly PodItem[]) => ask(question, items).text;
type Row = readonly [question: string, ...parts: string[]];
/** Every part must be in the answer, and those that start with "!" must not. */
const holds = (rows: readonly Row[], items?: readonly PodItem[]) =>
  it.each(rows)("%s", (question, ...parts) => {
    const answer = ask(question, items);
    for (const part of parts)
      if (part.startsWith("!")) expect(answer.text).not.toContain(part.slice(1));
      else expect(answer.text).toContain(part);
    expect(answer.unchecked).toBeUndefined();
  });

describe("an email that was never sent", () => {
  const draft = make("email", "The slides", {
    people: ["Bram Kerst"],
    text: "Slides will be with you the day before.\nAlice",
    also: { status: "draft" },
  });
  const empty = make("email", "Nothing yet", {
    people: ["Maya Quill"],
    also: { status: "draft" },
  });
  const items = [...trapPod, draft, empty];
  holds(
    [
      ["How many emails did I send Bram?", "one email", "Re: Proofs", "!The slides"],
      ["When did I last email Bram?", "Tuesday 22 December", "!The slides"],
      ["What was the last email I sent?", "Re: Proofs", "!The slides"],
      ["Have I emailed Bram today?", "no email from you", "“The slides” has not been sent"],
      [
        "Have I sent the slides to Bram?",
        "“The slides” has not been sent",
        "the day before.”",
        "!Alice",
      ],
      ["Have I emailed Maya?", "Your draft “Nothing yet” has not been sent."],
      ["Did I email the slides?", "“The slides” has not been sent"],
      ["Do I have any drafts?", "You have three drafts"],
      ["Which drafts are to Bram?", "You have one draft to Bram Kerst", "“The slides”"],
      ["Do I have any drafts to Dana?", "no draft to Dana Finch"],
      ["How many unsent emails do I have?", "You have three drafts"],
    ],
    items,
  );
});

describe("yes, only for the thing itself", () => {
  holds(
    [
      ["Have I packed yet?", "Not yet. “Pack” is still open"],
      ["Did I pack?", "Not yet. “Pack” is still open"],
      ["Has the map launched?", "Not yet. “Harbour Map goes live”"],
      ["Is the map live yet?", "Not yet. “Harbour Map goes live”"],
      ["Is the open day over yet?", "ends on Saturday 2 January"],
    ],
    [
      ...pod,
      make("task", "Pack", { done: false, due: "2027-01-07" }),
      make("journal", "Packing for Ghent", { date: "2026-11-26T18:00:00Z", text: "Two socks" }),
    ],
  );
  it("is never said from a task, or from a day in the journal", () => {
    const call = make("task", "Call", { done: false, due: "2026-12-29" });
    const note = make("journal", "Packing for Ghent", { date: "2026-11-26T18:00:00Z" });
    expect(text("Have I called?", [call])).toMatch(/^Not yet\./u);
    expect(text("Did I pack?", [note])).toBe(
      "Your journal entry “Packing for Ghent” is from Thursday 26 November.",
    );
    expect(text("Have I called?", [make("task", "Call Carol", { due: "2026-12-29" })])).toBe(
      "“Call Carol” is due Tuesday 29 December.",
    );
  });
  it("is said of something that has happened, when that was asked", () => {
    const over = make("event", "Harbour Map goes live", { start: "2026-12-21T10:00:00Z" });
    expect(text("Is the map live yet?", [over])).toMatch(/^Yes\. “Harbour Map goes live” was/u);
  });
  holds([
    ["Have I got travel insurance?", "Yes. “Travel insurance” is in Wallet. It expires on"],
    ["Do I have a passport?", "Yes. “Alice's passport” is in Wallet"],
    ["Do I still have a library card?", "“Library card” is in Wallet, but it expired", "!Yes"],
  ]);
  it("does not need an expiry date", () => {
    const gym = make("other", "Willow gym", { app: "wallet", also: { number: "GYM-1" } });
    expect(text("Do I have a gym?", [gym])).toBe("Yes. “Willow gym” is in Wallet.");
  });
});

describe("a task by its own name", () => {
  const items = [
    make("contact", "Bob Meadow"),
    make("task", "Finish the launch slides", { done: false, due: "2026-12-29", group: "Map" }),
    make("task", "Write up the interviews", {
      done: true,
      date: "2026-12-01T10:00:00Z",
      text: "The best quote is in the launch slides.",
      also: { "assigned to": "Bob Meadow", labels: "Client" },
    }),
    make("task", "Fix the map labels", { done: false }),
    make("task", "Order the launch cake", { done: false, group: "Harbour Map" }),
  ];
  holds(
    [
      ["Have I finished the launch slides?", "Not yet. “Finish the launch slides”"],
      ["Has Bob finished the labels?", "No finished tasks for Bob Meadow", "!interviews"],
      ["Did Bob not finish the labels?", "No open tasks for Bob Meadow", "!interviews"],
      ["Which finished tasks are about launch slides?", "No finished tasks", "!interviews"],
      ["Which finished tasks mention launch slides?", "Write up the interviews"],
      ["Has the cake been ordered for the harbour map?", "Not yet. “Order the launch cake”"],
      ["Which tasks don't have a due date?", "Fix the map labels", "!launch slides"],
      ["Which tasks haven't got a deadline?", "Fix the map labels", "!launch slides"],
    ],
    items,
  );
  it("does not take a word of its project for its name", () => {
    expect(text("Has the map launched?", items)).not.toContain("cake");
  });
});

describe("the event that was asked about", () => {
  holds([
    ["Is the launch at Northbank Studio?", "No. “Harbour Map goes live”", "Harbour office"],
    ["Is the launch at the harbour office?", "Yes. “Harbour Map goes live”"],
    ["Is the launch at the harbour office on Friday?", "No.", "Thursday 31 December"],
    ["Is the launch at the harbour office on Thursday?", "Yes.", "Thursday 31 December"],
    ["Is the design review at Northbank Studio tomorrow?", "Yes. “Design review”"],
    ["Is the piano lesson at Northbank Studio?", "No place is saved with it", "!Yes", "!No."],
    ["Is the flight home in Lisbon?", "Lisbon"],
  ]);
  it("is found by its name before the day is looked at", () => {
    const items = [
      make("event", "Harbour Map goes live", { start: "2026-12-31T10:00:00Z" }),
      make("event", "Design review", {
        start: "2026-12-25T14:00:00Z",
        text: "The last one before the launch.",
      }),
    ];
    expect(text("Is the launch on Friday?", items)).toMatch(/^No\. “Harbour Map goes live”/u);
    expect(text("Is the launch on Thursday?", items)).toMatch(/^Yes\. “Harbour Map goes live”/u);
  });
  it("has the place in its name, or is not found by the rest of its words", () => {
    const items = [
      make("event", "Book club at Alex's", { start: "2026-12-31T19:30:00Z" }),
      make("event", "Tea", { start: "2026-12-30T19:30:00Z", location: "Alex's" }),
      make("event", "Tea dance with Bo", { start: "2026-12-29T19:30:00Z", text: "Swap a book." }),
    ];
    expect(text("Is the book club at Alex's?", items)).toMatch(/^Yes\. “Book club/u);
    expect(text("Is the book swap at Alex's?", items)).not.toMatch(/^(?:Yes|No)\./u);
  });
});

describe("counts and the ends of a day", () => {
  holds([
    ["How many meetings do I have in January?", "You have eight events in January 2027"],
    ["How many meetings did I have this week?", "You have two events", "Piano lesson"],
    ["What is after the stand-up on Wednesday 30 December?", "“Launch rehearsal” at 15:00"],
    ["What is before the launch rehearsal on Wednesday 30 December?", "“Stand-up” at 09:30"],
    ["What's my first meeting on Wednesday 30 December?", "Your first event on", "“Stand-up”"],
    ["What's my last meeting on Wednesday 30 December?", "“Launch rehearsal” at 15:00"],
    ["What was my first meeting last week?", "was “Stand-up”", "Wednesday 16 December"],
    ["What is my first meeting about the launch next week?", "“Launch rehearsal”"],
    ["What was my first meeting tomorrow?", "Thursday 24 December, was “Design review”"],
    ["Is there anything on for the design review tomorrow?", "one thing about “design review”"],
    ["How many piano lessons do I have in January?", "once in January 2027"],
    ["How many piano lessons are there?", "in your calendar twice"],
    ["How many times did I go to the library in December?", "Merewick library once"],
    ["How many times have I been to the library?", "Merewick library once so far"],
    ["How many times did I have a piano lesson?", "was in your calendar once so far"],
    ["How many times did I go to the library in October?", "“Merewick library” is not in"],
    ["How many piano lessons do I have in March?", "is not in your calendar in March"],
  ]);
  it("leaves the first of nothing, and a number without a limit, to other answers", () => {
    expect(ask("What is my first meeting on 25 December?").kind).toBe("not-found");
    expect(text("How many stand-ups are there?")).not.toMatch(/in your calendar \w+ times/u);
    expect(
      text("How many reviews are there?", [
        make("event", "Design review", { start: "2026-12-24" }),
        make("event", "Code review", { start: "2026-12-24" }),
      ]),
    ).not.toContain("in your calendar");
    expect(ask("Which day is first tomorrow?").kind).not.toBe("fact");
  });
  it("leaves the rest of the day after something that has no end, or that ends another day", () => {
    const items = [
      make("event", "Kick-off", { start: "2026-12-24T10:00:00Z" }),
      make("event", "Lunch", { start: "2026-12-24T12:00:00Z", end: "2026-12-24T13:00:00Z" }),
      make("event", "Night walk", { start: "2026-12-24T22:00:00Z", end: "2026-12-25T01:00:00Z" }),
    ];
    expect(text("What is after the kick-off tomorrow?", items)).toMatch(/two things.*“Lunch”/u);
    expect(text("What is after the night walk tomorrow?", items)).toContain("nothing planned");
    expect(text("What is after the lunch next week?", items)).not.toContain("Night walk");
    expect(text("What is after the picnic tomorrow?", items)).not.toContain("Lunch");
  });
  holds([
    ["Which happens first, the launch or the open day?", "“Harbour Map goes live” is first"],
    ["Which comes last, the launch or the open day?", "“Little Lantern open day” is last"],
    ["Is the open day or the launch first?", "“Harbour Map goes live” is first"],
  ]);
});

describe("check-in and check-out", () => {
  const bare = make("booking", "Sea View", {
    start: "2027-02-01",
    end: "2027-02-03",
    also: { type: "stay" },
  });
  holds(
    [
      ["What time can we check in?", "Check-in at “Casa da Aurora” is at 15:00 on Friday 8"],
      ["What time do I have to leave the flat?", "Check-out", "is at 11:00 on Monday 11"],
      ["When did we check out in Ghent?", "“Canal House Rooms” was at 10:00 on Sunday 29"],
      ["When is check-in at the Sea View?", "No check-in time is saved for “Sea View”"],
    ],
    [...trapPod, bare],
  );
  it("is the last stay when none is ahead, in the reader's time", () => {
    const stays = [
      ["Old Inn", "2026-10-01T15:00:00+02:00", "2026-10-03T11:00:00+02:00"],
      ["New Inn", "2026-11-01T15:00:00+01:00", "2026-11-03T11:00:00+01:00"],
    ].map(([title, start, end]) =>
      make("booking", title as string, { start, end, also: { type: "stay" } } as Partial<PodItem>),
    );
    expect(text("When is check-out?", stays)).toBe(
      "Check-out at “New Inn” was at 10:00 (your time) on Tuesday 3 November.",
    );
    expect(ask("When is check-in?", [make("event", "Tea", { start: "2026-12-24" })]).kind).toBe(
      "not-found",
    );
  });
});

describe("money", () => {
  const eating = make("other", "Eating out budget", {
    app: "money",
    also: { type: "budget", budget: "£140.00", left: "£37.65" },
  });
  const items = [...trapPod, eating];
  holds(
    [
      ["How much have I got left for eating out this month?", "£37.65 left of £140.00"],
      ["How much can I still spend on groceries?", "£180.55 left"],
      ["Did I spend more than £50 on groceries this month?", "Yes. You spent £99.45"],
      ["Did I spend more than £500 on groceries this month?", "No. You spent £99.45"],
      ["Did I spend less than 500 on groceries this month?", "Yes. You spent £99.45"],
      ["Did I spend £99.45 on groceries this month?", "Yes. You spent £99.45"],
      ["Did I spend £90 on groceries this month?", "£99.45", "That is more than £90.00."],
      ["Did I earn at least £3000 in December?", "Yes. You received £3,225.00"],
      ["Did I earn at most £3000 in December?", "No. You received £3,225.00"],
      ["Did the flights cost less than £300?", "£408.00”. That is more than £300.00.", "!No."],
      ["Did the flights cost exactly £408?", "That is exactly £408.00."],
      ["Is the rent £1200?", "£1,100.00", "That is less than £1,200.00.", "!No."],
      ["Do I have more than £9,000 in my savings?", "Yes. “Savings” has £9,250.00"],
      ["Do I have more than £20 left for eating out?", "Yes. “Eating out budget” has £37.65"],
      ["Do I have more than £1 in my travel budget?", "No. “Travel budget” is £138.00 over"],
      ["Do I have more than two unread emails?", "Yes. You have three unread emails"],
      ["Do I have more than ten tasks due this week?", "No. "],
      ["Do I have at least one flight in January?", "Yes. You have two flights"],
      ["Have I made more than 3 payments in December?", "Yes. You made four payments"],
      ["Did I spend more than £5 on groceries in 2024?", "no spending", "!Yes", "!No."],
      ["How much did I spend apart from rent in December?", "£159.45", "leaving out rent"],
    ],
    items,
  );
  it("does not compare what it could not count, or in another currency", () => {
    for (const question of [
      "Did I spend more than €50 on groceries?",
      "Did I not spend more than £50 on groceries?",
      "Did I spend more than £50 on yachts and cats?",
      "Did I see more than £50?",
      "Is the garden over 50?",
      "Have I got more than 3?",
      "Do I have at least one?",
      "Did I spend more than £10 in November?",
      "Did the flights cost more than £1 per week?",
    ])
      expect(text(question, items), question).not.toMatch(/^(?:Yes|No)\./u);
  });
  it("says what a payment was to, when it was found by another word", () => {
    const energy = make("transaction", "Bright Energy", {
      date: "2026-12-12",
      amount: { value: -95.1, currency: "GBP" },
      group: "Utilities",
      also: { "part of": "Bills" },
    });
    expect(text("How much was the electricity bill?", [energy])).toBe(
      "Your last payment for “electricity bill” was £95.10 on Saturday 12 December, to “Bright Energy”.",
    );
  });
  holds([
    ["Who paid for the flights?", "“Lisbon costs” says: “Flights: Paid by Alice, Amount 408”"],
    ["When did I last go to the Shoe shop?", "You paid £60.00 on Thursday 10 December"],
  ]);
  it("does not guess who paid", () => {
    expect(text("Who paid for the museum?")).not.toContain("Paid by");
    expect(text("Who paid yesterday?")).not.toContain("Paid by");
    expect(text("Who paid?", [make("sheet", "Empty")])).not.toContain("Paid by");
    expect(text("Who paid for the boat?", [make("sheet", "Empty")])).not.toContain("Paid by");
  });
});

describe("texts that are called after the thing", () => {
  const items = [
    ...pod,
    make("document", "Boiler", {
      text: "Boiler\nIf it stops, look at the **dial** first.\nThen hold the button.",
    }),
    make("note", "Books to look for", { text: "The Clockwork Orchard\nLetters from the Moon" }),
    make("document", "Things to book", { text: "Flights\nA table for three" }),
    make("note", "Gift ideas", { text: "Carol says she needs nothing.\nA blue mug" }),
    make("task", "Find a present for Carol", { text: "Gift ideas" }),
    make("sheet", "Paint colours", { text: "Hall, Colour: Sage" }),
    make("note", "Curtains", { text: "Curtains" }),
    make("note", "Attic", { text: `${"Mind the third step. ".repeat(20)}` }),
  ];
  holds(
    [
      ["How do I fix the boiler?", "“Boiler” says: “If it stops, look at the dial first."],
      ["What books was I going to look for?", "“Books to look for” says: “The Clockwork"],
      ["What present ideas do I have for Carol?", "“Gift ideas”", "A blue mug"],
      ["What paint colours did I want?", "Hall: Colour Sage"],
      ["How do I hang the curtains?", "“Curtains” says: “Curtains"],
      ["How do I clear the attic?", "“Attic” starts:"],
    ],
    items,
  );
  it("is not one about somewhere else", () => {
    const flights = [make("sheet", "Costs", { text: "Flights, Bob, Amount: 104" }), ...pod];
    expect(text("How much did Bob owe me for Ghent?", flights)).not.toContain("104");
    expect(ask("How do I bake?", items).kind).toBe("not-found");
  });
});

describe("who else is there", () => {
  it("says who the trip is with, and that a booking does not", () => {
    const { kind, text } = ask("Does Bob fly home with me?");
    expect(kind).toBe("excerpt");
    expect(text).toMatch(/Bob Meadow is in “Lisbon with Maya and Bob” at that time, but/u);
    expect(ask("Is Bob coming to the design review with me?").text).toContain(
      "Bob Meadow is in “Design review”, but your pod doesn't say who travels with you.",
    );
  });
  it("does not say so of somebody else", () => {
    expect(text("Does Theo fly home with me?")).not.toContain("who travels");
    expect(text("Is Bob with me?")).not.toContain("who travels");
    expect(text("Does Bob ski with me?")).not.toContain("who travels");
  });
});

describe("two questions in one", () => {
  it("are both answered, or neither", () => {
    expect(text("Did Bob message me or did I message Bob?")).toMatch(
      /Bob Meadow sent you two.*Saturday is good/u,
    );
    const none = ask("Did Maya email me or did I email Maya?");
    expect(none.kind).toBe("not-found");
    expect(none.text).toBe(
      "Your pod has no email from Maya Quill. Your pod has no email from you to Maya Quill.",
    );
    expect(ask("Is the launch on Thursday or is the launch on Thursday?").text).not.toMatch(
      /31 December.*31 December.*31 December/u,
    );
    expect(ask("Did Bob sing or did Maya dance?").kind).toBe("not-found");
  });
});

describe("how people type", () => {
  holds([
    ["whats on tmrw", "Design review"],
    ["what tme is my fligt to lisbon", "Friday 8 January at 09:30"],
    ["whats on tomorow", "Design review"],
    ["Am I free before 9 on Wednesday 30 December?", "before 09:00", "nothing"],
    ["Am I free from 1pm to 4pm tomorrow?", "from 13:00 to 16:00", "Design review"],
    ["Am I free between 9 and 11 on Wednesday 30 December?", "from 09:00 to 11:00", "Stand-up"],
    ["Am I free 1 to 4 tomorrow?", "from 13:00 to 16:00", "Design review"],
    ["Am I free 10 to 2pm tomorrow?", "from 10:00 to 14:00", "nothing"],
    ["Am I free from noon to 13:30 tomorrow?", "from 12:00 to 13:30", "nothing"],
    ["Am I free from 09:00 to noon tomorrow?", "from 09:00 to 12:00", "nothing"],
    ["Am I free after 2 tomorrow?", "after 14:00", "Design review"],
    ["Am I free at noon tomorrow?", "at 12:00", "nothing"],
  ]);
  it("does not read a time that is none", () => {
    expect(text("Am I free from 1:75 to 2 tomorrow?")).not.toContain("from 13");
    expect(text("Am I free from 5pm to 1pm tomorrow?")).not.toContain("to 13:00");
    expect(text("Am I free after 40 tomorrow?")).not.toContain("40:00");
    expect(text("Am I free after 13pm tomorrow?")).not.toContain("after 01");
    expect(text("What is between 1 and 4?")).not.toContain("16:00");
  });
  it("takes a word with a capital for a name", () => {
    expect(text("When do I see Meetng?")).toContain("“Meetng”");
  });
});

describe("words that Ask does not understand", () => {
  it.each([
    ["What is Bob allowed to juggle?", "I didn't understand “allowed”"],
    ["Do I want to skip lunch?", "I didn't understand “skip”"],
    ["When is the train to paris?", "Nothing in your pod mentions “paris”"],
    ["Where is my rack?", "Nothing in your pod mentions “rack”"],
    ["What did Zed say?", "Nothing in your pod mentions “Zed”"],
    ["unicorns", "Nothing in your pod mentions “unicorns”"],
  ])("%s", (question, part) => expect(text(question, pod)).toContain(part));
});
