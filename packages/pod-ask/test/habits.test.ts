// AUTHORED-BY Claude Opus 5.6
/** Averages, comparisons, moods and the last time of things, on small pods whose sums are easy to check. */
import { describe, expect, it } from "vitest";
import { answerQuestion, type PodItem } from "../src/index.js";
import { make, options } from "./pod.js";
import { trapPod } from "./trap-pod.js";

type Row = readonly [question: string, ...parts: string[]];
/** Every part must be in the answer, and those that start with "!" must not. */
const holds = (rows: readonly Row[], items: readonly PodItem[] = trapPod) =>
  it.each(rows)("%s", (question, ...parts) => {
    const answer = answerQuestion(question, items, options);
    for (const part of parts)
      if (part.startsWith("!")) expect(answer.text).not.toContain(part.slice(1));
      else expect(answer.text).toContain(part);
    expect(answer.unchecked).toBeUndefined();
  });
const pay = (title: string, date: string, value: number, group: string, currency = "GBP") =>
  make("transaction", title, { date, amount: { value, currency }, group });

/** September to 22 December: "now" is Wednesday 23 December. */
const ledger: readonly PodItem[] = [
  ...["2026-09-01", "2026-10-01", "2026-11-01", "2026-12-01"].flatMap((day, at) => [
    pay("Mill House", day, -1000, "Rent"),
    pay("The Studio", day, 2000 + at * 100, "Salary"),
  ]),
  pay("Corner Shop", "2026-09-10", -20, "Groceries"),
  pay("Corner Shop", "2026-10-10", -30, "Groceries"),
  pay("Big Market", "2026-11-09", -40, "Groceries"),
  pay("Big Market", "2026-11-20", -30, "Groceries"),
  pay("Big Market", "2026-12-21", -500, "Groceries"),
  pay("Song Box", "2026-11-03", -10, "Subscriptions"),
  pay("Song Box", "2026-12-03", -11, "Subscriptions"),
  pay("Film Box", "2026-12-05", -8, "Subscriptions"),
  pay("Savings", "2026-10-15", -5000, "Transfers"),
  make("contact", "Maya Quill"),
];

describe("averages", () => {
  holds(
    [
      // December is not over, so it is not one of the months: (20 + 30 + 70) / 3.
      [
        "What do I spend on groceries a month?",
        "£40.00 a month",
        "£120.00 in three whole months",
        "September to November",
        "!500",
      ],
      ["What is my average monthly spending on groceries?", "£40.00 a month"],
      ["On average how much do I spend on groceries?", "£40.00 a month"],
      ["How much do I usually pay for groceries?", "£124.00 a time", "£620.00 in five payments"],
      ["What was my average grocery bill in November?", "£35.00 a time", "in November"],
      ["How much do I earn a month?", "On average you received £2,100.00 a month"],
      [
        "What do I spend on groceries each month?",
        "£20.00 in September",
        "£30.00 in October",
        "£70.00 in November",
        "£500.00 in December so far",
      ],
      ["How much do I spend a day on groceries?", "a day on groceries", "113 days"],
      ["What did I spend on groceries a week in November?", "£17.50 a week", "Sunday 29 November"],
      // A move to savings is not spending.
      ["How much do I spend a month?", "£1,043.33 a month", "!5,0"],
    ],
    ledger,
  );
  it("does not average two currencies", () => {
    const items = [...ledger, pay("Kiosk", "2026-10-03", -9, "Groceries", "EUR")];
    const { text } = answerQuestion("What do I spend on groceries a month?", items, options);
    expect(text).not.toContain("On average");
  });
  it("has no month to divide by when none is over", () => {
    const items = [pay("Corner Shop", "2026-12-10", -20, "Groceries")];
    const { text } = answerQuestion("What do I spend on groceries a month?", items, options);
    expect(text).not.toContain("On average");
  });
  it("starts today", () => {
    const items = [pay("Corner Shop", "2026-12-23", -20, "Groceries")];
    const { text } = answerQuestion("What do I spend on groceries a day?", items, options);
    expect(text).not.toContain("On average");
  });
});

describe("who is paid", () => {
  holds(
    [
      [
        "Which shop do I spend the most at?",
        "the most at “Big Market”",
        "£570.00 in three payments",
        "“Corner Shop”, £50.00",
        "!Mill House",
      ],
      ["What are my biggest expenses?", "“Mill House”", "£4,000.00", "“Big Market”"],
      [
        "Where did I spend the most in October?",
        "“Mill House” in October",
        "£1,000.00 in one payment",
      ],
      [
        "Which subscriptions do I have?",
        "two names",
        "“Film Box”, £8.00",
        "“Song Box”, £11.00",
        "!£10.00",
      ],
      [
        "When is my rent due?",
        "doesn't say when",
        "Tuesday 1 December",
        "£1,000.00",
        "also on day 1 of the month",
      ],
      ["When was I last paid?", "You were last paid on Tuesday 1 December: £2,300.00"],
      ["What is my salary?", "You last received £2,300.00"],
      ["How much was my last grocery payment?", "£500.00 on Monday 21 December"],
      ["What was my last payment?", "£500.00", "Big Market"],
    ],
    ledger,
  );
  it("says nothing of a bill that is nowhere", () => {
    expect(answerQuestion("When is my gas bill due?", ledger, options).kind).toBe("not-found");
  });
});

describe("two sums compared, and all but some", () => {
  holds(
    [
      [
        "Did I spend more on groceries in November than in October?",
        "Yes.",
        "it was £40.00 more than",
        "£70.00",
        "£30.00",
      ],
      [
        "Did I spend less on groceries in November than in October?",
        "No.",
        "it was £40.00 more than",
      ],
      [
        "Did I spend more on groceries than on subscriptions in November?",
        "Yes.",
        "it was £60.00 more than",
      ],
      [
        "What did I spend on groceries in October compared to November?",
        "it was £40.00 less than",
        "!Yes",
        "!No.",
      ],
      // Nothing spent is a sum too.
      [
        "Did I spend more on subscriptions in November than in October?",
        "Yes.",
        "it was £10.00 more than",
        "no spending on subscriptions in October",
      ],
      [
        "Did I spend more on rent in November than in October?",
        "No. It was the same in November and in October.",
      ],
      [
        "What did I spend on groceries in November except at Big Market?",
        "no spending on groceries in November",
        "leaves out anything that mentions “Big Market”",
      ],
      [
        "What did I spend on groceries except at Corner Shop?",
        "£570.00 on groceries, leaving out “Corner Shop”",
      ],
    ],
    ledger,
  );
  it("does not compare what is nowhere", () => {
    const { text } = answerQuestion(
      "Did I spend more on yachts than on groceries?",
      ledger,
      options,
    );
    expect(text).not.toMatch(/^(?:Yes|No)\b/u);
  });
  holds([
    [
      "What is on tomorrow besides the design review?",
      "Check the ferry page",
      "leaves out anything that mentions “the design review”",
    ],
  ]);
});

const account = (title: string, balance: string) =>
  make("other", title, { also: { type: "account", balance }, text: `The balance is ${balance}.` });
const budget = (title: string, planned: string, left: string) =>
  make("other", `${title} budget`, { also: { type: "budget", budget: planned, left } });
describe("accounts and budgets together", () => {
  const accounts = [account("Savings", "£1,000.00"), account("Card", "-£250.50")];
  const budgets = [budget("Rent", "£900.00", "£0.00"), budget("Travel", "£250.00", "-£40.00")];
  holds(
    [
      ["What is my net worth?", "£749.50 in all."],
      ["How much money do I have in total?", "£749.50 in all."],
    ],
    accounts,
  );
  holds(
    [
      [
        "Am I over budget on anything?",
        "“Travel budget” is £40.00 over the £250.00 planned",
        "!Rent",
      ],
      ["Am I over budget on travel?", "Yes. “Travel budget”"],
      ["Am I over budget on rent?", "No. “Rent budget” has £0.00 left"],
    ],
    budgets,
  );
  holds(
    [["Am I over budget on anything?", "None of your budgets is overspent."]],
    [budgets[0] as PodItem],
  );
  it("does not add up two currencies", () => {
    const { text } = answerQuestion(
      "What is my net worth?",
      [...accounts, account("Lisbon", "€10.00")],
      options,
    );
    expect(text).not.toContain("in all");
  });
});

const entry = (title: string, date: string, mood: string, weather = "Rain") =>
  make("journal", title, { date: `${date}T18:00:00Z`, text: `${title}.`, also: { mood, weather } });
describe("the journal", () => {
  const journal = [
    entry("Too many tabs", "2026-12-07", "bad"),
    entry("Piano, badly", "2026-12-08", "okay", "Fog"),
    entry("Waffles", "2026-12-05", "good"),
    entry("Move day", "2026-11-05", "good"),
    make("event", "Piano lesson", { start: "2026-12-30T17:00:00Z", end: "2026-12-30T18:00:00Z" }),
  ];
  holds(
    [
      ["What was my mood on 7 December?", "bad", "Too many tabs"],
      ["How was I feeling on 8 December?", "“okay” for “Piano, badly”"],
      ["Which days was I in a bad mood?", "“bad” for “Too many tabs”", "!okay"],
      ["When was my mood good?", "Two journal entries say “good”", "“Waffles”", "“Move day”"],
      [
        "How have I been feeling this month?",
        "“bad” once",
        "“okay” once",
        "“good” once",
        "The latest: “okay”",
      ],
      ["How did I feel about the move day?", "“good” for “Move day”"],
      ["Which days was I in a great mood?", "great"],
      ["What was my mood on 20 December?", "No journal entry on Sunday 20 December has a mood."],
      ["What was the weather like on 8 December?", "Weather: Fog", "Piano, badly"],
      // The lesson is still to come, so it is not the last time.
      ["When did I last play the piano?", "“Piano, badly”", "Tuesday 8 December", "!lesson"],
    ],
    journal,
  );
});

describe("days of the calendar", () => {
  holds([
    ["When is my busiest day next week?", "with", "in your calendar"],
    ["What is the quietest day next week?", "in your calendar"],
    ["Which days am I free next week?", "Nothing is in your calendar on"],
    [
      "Do I have anything on between Christmas and New Year?",
      "from Saturday 26 to Thursday 31 December",
    ],
  ]);
  const every = Array.from({ length: 7 }, (_, at) =>
    make("event", `Shift ${at}`, {
      start: `2026-12-${23 + at}T09:00:00Z`,
      end: `2026-12-${23 + at}T17:00:00Z`,
    }),
  );
  holds([["Which days am I free?", "Every day has something"]], every);
  holds(
    [["When is my busiest day next week?", "nothing in your calendar"]],
    [make("note", "A page", { text: "Words." })],
  );
});

describe("people and papers", () => {
  const items = [
    make("contact", "Carol Wilder", { text: "My sister." }),
    make("contact", "Bram Kerst", { also: { organisation: "Open Data Works" } }),
    make("other", "Woodland first aid", { also: { type: "certificate", expires: "2027-12-24" } }),
    make("other", "Travel insurance", {
      also: { type: "insurance", number: "INS-731", expires: "2026-12-23" },
    }),
    make("other", "Alice's passport", { also: { type: "passport", expires: "2028-09-18" } }),
    make("task", "Take the library books back", { due: "2026-12-26" }),
    make("task", "Draw the tide table", {
      due: "2026-12-28",
      also: { "assigned to": "Bram Kerst" },
    }),
    make("task", "Call the bank", { due: "2026-12-28" }),
    make("note", "Packing", { text: "Find passport. Renew the insurance." }),
  ];
  holds(
    [
      ["Which company does Bram work for?", "Bram Kerst is with Open Data Works."],
      ["Who is Bram's employer?", "Bram Kerst is with Open Data Works."],
      [
        "What's Carol's job?",
        "Carol Wilder is in your contacts, but no organisation is saved there.",
      ],
      ["What is Bram working on?", "Draw the tide table", "!bank"],
      ["What am I working on?", "Call the bank", "!tide"],
      ["When does my first aid certificate expire?", "Friday 24 December 2027"],
      ["What is my travel insurance policy number?", "INS-731"],
      ["Is my passport valid for the trip?", "Monday 18 September 2028", "!Yes"],
      // It runs out at the end of today.
      ["Is my travel insurance still valid?", "Yes.", "expires today"],
      ["Whose birthday is coming up?", "No birthday is saved in your pod."],
      ["Have I renewed my passport?", "Nothing in your pod says so directly."],
      ["What time does the library close?", "!books back"],
    ],
    items,
  );
});

describe("money owed, photos and unanswered email", () => {
  holds([
    [
      "How much does Maya still owe me?",
      "under “Who owes what”",
      "Maya: Paid 13.5, Still to pay 245",
      "!Bob",
    ],
    ["Who owes money?", "Maya", "Bob"],
  ]);
  holds(
    [
      ["Show me photos from Ghent", "“Belfry”", "an album too: “Ghent trip”", "!Song"],
      ["How many photos did I take in Ghent?", "one photo"],
      ["Which albums do I have?", "“Ghent trip”", "!Belfry"],
    ],
    [
      make("media", "Belfry", {
        date: "2026-12-05T10:00:00Z",
        also: { type: "photo", tags: "ghent" },
      }),
      make("media", "Ghent trip", { also: { type: "album" } }),
      make("media", "Song of Ghent", { also: { type: "song" } }),
    ],
  );
  const mail = (title: string, from: string, date: string, people: string[] = []) =>
    make("email", title, { from, people, date: `${date}T10:00:00Z`, text: "Words." });
  const people = [
    make("contact", "Bram Kerst"),
    make("contact", "Maya Quill"),
    make("contact", "Dana Finch"),
  ];
  const answered = [
    mail("The map", "Bram Kerst", "2026-12-20"),
    mail("Re: The map", "Alice Moreau", "2026-12-21", ["Bram Kerst"]),
  ];
  holds(
    [
      [
        "Which emails do I need to reply to?",
        "“Tarts” from Maya Quill",
        "!The map",
        "!Sale",
        "doesn't say which of them need an answer",
      ],
      ["Which emails have I not answered?", "“Tarts”"],
    ],
    [
      ...people,
      ...answered,
      mail("Tarts", "Maya Quill", "2026-12-22"),
      mail("Sale", "Quay Street Bakery", "2026-12-22"),
    ],
  );
  holds(
    [
      [
        "Which emails do I need to reply to?",
        "You have written back to every email from your contacts.",
      ],
    ],
    [...people, ...answered],
  );
});

describe("the second round of questions", () => {
  const transfer = (account: string, date: string, value: number) =>
    make("transaction", "Transfer", {
      date,
      amount: { value, currency: "GBP" },
      group: "Transfers",
      also: { account },
    });
  holds(
    [
      // Without a verb in the past, this was read as next October.
      ["average spend on groceries in October", "£30.00 a month", "in October.", "!only whole"],
      ["groceries spending in October", "£30.00"],
      [
        "Did I spend more on groceries in November or October?",
        "In November it was £40.00 more than in October.",
      ],
      [
        "How much more did I spend on groceries in november than october?",
        "In November it was £40.00 more than in October.",
      ],
      [
        "Compare my groceries spending in October and November",
        "In October it was £40.00 less than in November.",
      ],
      [
        "Did I spend more this month than last month?",
        "Yes. This month it was",
        "This month is not over yet.",
      ],
      ["What day did I spend the most in November?", "Sunday 1 November: £1,000.00"],
      ["How much have I spent in euros?", "no spending in euros"],
      ["How much have I spent on groceries in pounds?", "£620.00"],
      ["How much money came in this month?", "£2,300.00"],
      [
        "How much did I put into savings?",
        "You moved £900.00 into “Easy savings” since Thursday 15 October, in two transfers.",
        "!-",
      ],
      ["How much have I saved this year?", "£900.00"],
      [
        "How much did I transfer to savings in September?",
        "No transfer into “Easy savings” in September",
      ],
      [
        "What did I spend in November excluding rent and council tax?",
        "£80.00, leaving out rent and council tax",
      ],
      ["How much did Dana pay me?", "You received £180.00"],
    ],
    [
      ...ledger,
      transfer("Easy savings", "2026-10-15", 500),
      transfer("Current account", "2026-10-15", -500),
      transfer("Easy savings", "2026-11-15", 400),
      pay("Town Council", "2026-11-04", -100, "Council tax"),
      pay("Poster for Dana Finch", "2026-11-05", 180, "Freelance"),
      make("contact", "Dana Finch"),
    ],
  );
  holds(
    [["Which budgets am I not over?", "One budget is not overspent: “Rent budget”.", "!Travel"]],
    [budget("Rent", "£900.00", "£0.00"), budget("Travel", "£250.00", "-£40.00")],
  );
  holds(
    [["Which budgets am I not over?", "All of your budgets are overspent."]],
    [budget("Travel", "£250.00", "-£40.00")],
  );

  const papers = [
    make("trip", "Weekend in Lisbon", {
      start: "2027-01-08",
      end: "2027-01-11",
      location: "Lisbon",
    }),
    make("other", "Travel insurance", { also: { type: "insurance", expires: "2027-01-08" } }),
    make("other", "Alice's passport", { also: { type: "passport", expires: "2028-09-18" } }),
  ];
  holds(
    [
      [
        "Is my travel insurance still valid when we fly home?",
        "No. “Travel insurance” expires on Friday 8 January",
        "ends on Monday 11 January",
      ],
      ["Is my passport valid for the trip?", "Yes. “Alice's passport”", "Monday 11 January"],
      [
        "Does my travel insurance expire before the trip?",
        "Friday 8 January",
        "Monday 11 January",
        "!Yes",
        "!No.",
      ],
      ["Will my passport last until we get back?", "Yes."],
    ],
    papers,
  );
  it("does not guess at a trip that is not there", () => {
    const { text } = answerQuestion("Is my passport valid for the trip?", papers.slice(1), options);
    expect(text).not.toMatch(/^(?:Yes|No)\b/u);
  });

  const life = [
    make("contact", "Maya Quill", { text: "Old friend from college." }),
    make("contact", "Carol Wilder", { also: { email: "carol@example.org" } }),
    make("task", "Choose a flat", {
      done: true,
      date: "2026-12-21T10:00:00Z",
      also: { labels: "Book", "assigned to": "Maya Quill" },
    }),
    make("task", "Find a present for Carol", { text: "Gift ideas" }),
    make("note", "Gift ideas", { text: "The blue mug for Carol." }),
    make("event", "Stand-up", {
      start: "2026-12-21T09:30:00Z",
      end: "2026-12-21T09:45:00Z",
      text: "Share the work and the plans.",
    }),
    entry("Rain all day", "2026-11-10", "okay"),
    entry("Starting again", "2026-10-21", "good"),
    entry("Hello again", "2026-12-04", "great"),
    entry("Goodbye again", "2026-12-06", "good"),
  ];
  holds(
    [
      ["How do I know Maya?", "Old friend from college."],
      ["whats carols email", "carol@example.org"],
      ["What was I up to on 10 November?", "Rain all day", "!Starting again"],
      ["What is the busiest day this week?", "Monday 21 December"],
      ["How many good days did I have in December?", "“Goodbye again”", "!“Hello again”"],
      ["Did Maya book the flat?", "!Yes"],
      ["Present ideas for Carol", "The blue mug"],
      ["Who do I work with?", "Nothing in your pod says so directly."],
    ],
    life,
  );
});

describe("what the second fresh set of questions got wrong", () => {
  const journey = (title: string, start: string, end: string, from: string, to: string) =>
    make("booking", title, {
      start,
      end,
      group: "Ghent by train",
      also: { type: "train", from, to, "booked with": "Example Rail" },
    });
  const items = [
    journey(
      "Train to Ghent",
      "2026-12-04T10:00:00Z",
      "2026-12-04T14:05:00+01:00",
      "London",
      "Ghent Sint-Pieters",
    ),
    journey(
      "Train home",
      "2026-12-06T16:10:00+01:00",
      "2026-12-06T19:20:00Z",
      "Ghent Sint-Pieters",
      "London",
    ),
    make("booking", "Canal House Rooms", {
      start: "2026-12-04T15:00:00+01:00",
      end: "2026-12-06T11:00:00+01:00",
      location: "Quay, Ghent",
      group: "Ghent by train",
      also: { type: "stay" },
    }),
    pay("Canal House Rooms, Ghent", "2026-12-04", -164, "Travel"),
    pay("Example Rail · Ghent return", "2026-11-20", -118, "Travel"),
    pay("Bean Bar", "2026-08-03", -3, "Coffee"),
    pay("Bean Bar", "2026-11-03", -3, "Coffee"),
    pay("Bean Bar", "2026-11-09", -3, "Coffee"),
    pay("Fibre Line", "2026-11-08", -29, "Broadband"),
    pay("Fibre Line", "2026-12-08", -29, "Broadband"),
    pay("Lamp Shop", "2026-12-10", -80, "Home"),
    pay("Lamp Shop", "2026-12-14", 80, "Home"),
    pay("The Studio", "2026-12-04", 900, "Salary"),
    make("note", "Paris weekend", { text: "Found a flat, £330 between us." }),
    make("other", "Driving licence", { also: { type: "licence", expires: "2033-05-03" } }),
    make("contact", "Dana Finch", { also: { label: "Book club" } }),
    make("contact", "Alex Fern", { also: { label: "Neighbours" } }),
    make("contact", "Maya Quill"),
    make("event", "Open day with Dana", {
      start: "2027-01-02T10:00:00Z",
      end: "2027-01-02T15:00:00Z",
    }),
    make("event", "Planting", { start: "2026-12-26T10:00:00Z", end: "2026-12-26T11:00:00Z" }),
    make("event", "Far away", { start: "2027-03-26T10:00:00Z", end: "2027-03-26T11:00:00Z" }),
    make("journal", "Seedlings", {
      date: "2026-12-22T18:00:00Z",
      text: "Dana gave me two trays. Ask Alex about pots.",
    }),
    make("journal", "Biscuits", { date: "2026-12-17T18:00:00Z", text: "Alex baked for us." }),
    make("media", "Time", { also: { type: "song", by: "Khruangbin" } }),
    make("email", "Tarts", {
      from: "Maya Quill",
      date: "2026-12-22T10:00:00Z",
      text: "Hello.\nAre you bringing the big camera?",
    }),
    make("email", "The question of cake", {
      from: "Maya Quill",
      date: "2026-12-23T10:00:00Z",
      text: "It is settled.",
    }),
    make("chat", "Weekend", {
      from: "Alice Moreau",
      people: ["Maya Quill"],
      group: "Weekend",
      date: "2026-12-18T10:00:00Z",
      text: "Flights are booked for us.",
    }),
  ];
  holds(
    [
      // The room was given as the price of the train, because the trip is called "by train".
      ["How much did the train to Ghent cost?", "£118.00", "!164"],
      ["How much did the hotel in Ghent cost?", "£164.00", "!118"],
      ["What time did my train leave Ghent?", "Sunday 6 December at 15:10"],
      ["What train did I get home from Ghent?", "15:10, your time"],
      ["When did the train to Ghent arrive?", "13:05 (your time)"],
      // "This week" was left out, and everything ever after was counted.
      ["What's on after Christmas day this week?", "“Planting”", "!“Far away”", "!Open day"],
      ["When did I last see Dana?", "Tuesday 22 December", "Dana gave me two trays", "!Coming up"],
      ["When did I last see Alex?", "Thursday 17 December", "!Ask Alex"],
      ["Did Maya ask me a question?", "Are you bringing the big camera?", "!settled"],
      ["What did I tell Maya about flights?", "Flights are booked for us."],
      ["How much did I spend in total this month?", "£273.00", "also got £80.00 back"],
      [
        "How many times did I go to Bean Bar in November?",
        "You paid “Bean Bar” twice in November.",
      ],
      ["Did I get paid in December?", "Yes. You were paid on Friday 4 December: £900.00"],
      ["Did I get paid in October?", "No pay came in in October."],
      ["When do I get paid next?", "doesn't say when the next one is"],
      ["How much do I pay for broadband?", "£29.00 on Tuesday 8 December"],
      ["Which month did I spend the most on coffee?", "in November: £6.00"],
      ["What did I spend on coffee in the summer?", "£3.00"],
      ["Who's in the book club?", "One contact has that label: Dana Finch."],
      ["Who is Khruangbin?", "“Time” is by Khruangbin."],
      [
        "Is my driving licence valid next summer?",
        "Yes. “Driving licence” expires on Tuesday 3 May 2033.",
      ],
    ],
    items,
  );
  it("does not take a sum from a note for a year that has no payments", () => {
    const { text } = answerQuestion("How much did I spend in Paris last year?", items, options);
    expect(text).not.toContain("330");
  });
  it("has no opinion on when summer is in the south", () => {
    const { text } = answerQuestion("What did I spend on coffee in the summer?", items, {
      ...options,
      timeZone: "Australia/Sydney",
    });
    expect(text).not.toContain("£3.00 on coffee");
  });
});

describe("what the review of these answers found", () => {
  const event = (title: string, day: string) =>
    make("event", title, { start: `${day}T10:00:00Z`, end: `${day}T11:00:00Z` });
  const transfer = (day: string, amount: number) =>
    make("transaction", amount > 0 ? "From Everyday" : "To Everyday", {
      date: `${day}T09:00:00Z`,
      amount: { value: amount, currency: "GBP" },
      group: "Transfer",
      also: { account: "Savings", type: "transfer" },
    });
  const items = [
    event("New year walk", "2026-01-10"),
    event("Breakfast", "2026-07-04"),
    event("Boat", "2026-07-04"),
    event("Fireworks", "2026-07-04"),
    pay("The Studio", "2026-10-01", 2000, "Salary"),
    pay("The Studio", "2026-11-01", 2000, "Salary"),
    pay("Dana Finch", "2026-10-23", 180, "Income"),
    make("contact", "Dana Finch"),
    pay("Bean Bar", "2026-10-01", -1, "Coffee"),
    pay("Bean Bar", "2026-11-02", -10, "Coffee"),
    pay("Bean Bar", "2026-11-20", -4, "Coffee"),
    pay("Bean Bar", "2026-12-04", -5, "Coffee"),
    pay("Thread", "2026-10-05", -100, "Clothes"),
    pay("Thread", "2026-10-09", 100, "Clothes"),
    pay("Thread", "2026-11-05", -60, "Clothes"),
    pay("Fizz", "2026-12-02", -7, "Drinks"),
    pay("Ice Hut", "2025-07-05", -40, "Treats"),
    transfer("2026-10-02", 300),
    transfer("2026-11-02", -250),
    make("note", "Winter reading", { text: "Moby Dick, Dracula" }),
    make("other", "Driving licence", { also: { type: "licence", expires: "2033-05-03" } }),
    make("email", "Hello", { from: "Nobody Known", date: "2026-12-20T10:00:00Z", text: "Hi" }),
  ];
  holds(
    [
      // Only the first two months of the year used to be looked at.
      ["What was my busiest day this year?", "Saturday 4 July", "three things"],
      // The salary used to be the answer.
      [
        "Have I been paid by Dana?",
        "Yes. You last got £180.00 on Friday 23 October: “Dana Finch”.",
        "!The Studio",
      ],
      ["What is my salary each month until October?", "£2,000.00 in October", "!2027", "!December"],
      ["What is my average pay since October?", "£2,000.00 a month", "!2027"],
      ["How much did I spend on coffee up to autumn?", "!£1"],
      // The whole of November used to be counted.
      [
        "What did I spend on coffee each month since 15 November?",
        "£4.00 in November",
        "£5.00 in December",
        "!£14",
      ],
      // "Since October" used to be next October.
      ["How much have I saved since October?", "£300.00", "£250.00 out of it", "!2027"],
      // A payment from a friend used to count as salary.
      ["What is my average salary?", "£2,000.00 a month"],
      ["What is my average monthly pay?", "£2,000.00 a month"],
      // One Friday used to stand for all of them.
      ["Did I spend more on Fridays than on Mondays?", "!Yes", "!more than"],
      // A season in a title is part of a name.
      ["What is in my winter reading note?", "Moby Dick"],
      ["How much did I spend in summer 2025?", "£40.00"],
      ["How much did I spend in the summer last year?", "£40.00"],
      [
        "Which month did I spend the most on clothes?",
        "in October: £100.00",
        "also got £100.00 back",
      ],
      ["What is my average monthly spend on clothes?", "also got £100.00 back"],
      ["Is my driving licence valid in 2033?", "Only for part of that time.", "3 May 2033"],
    ],
    items,
  );

  // Each used to have a confident answer: one Friday, an average of nothing, and "every email".
  it.each([
    ["How much do I spend on average on Fridays?", "On average you"],
    ["How much do I spend on drinks a month?", "£0.00"],
    ["Which emails do I need to reply to?", "every email"],
    ["How much do I get paid on average by Dana?", "2,000"],
    ["What did I spend on clothes each month last year?", "in 2025: ."],
  ])("%s", (question, wrong) => {
    const answer = answerQuestion(question, items, options);
    expect(answer.text).not.toContain(wrong);
    expect(answer.unchecked ?? answer.kind === "not-found").toBeTruthy();
  });
});
