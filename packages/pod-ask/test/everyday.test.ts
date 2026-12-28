// AUTHORED-BY Claude Opus 5.6
/** The questions people ask of an ordinary day, on a small pod where every answer can be checked. */
import { describe, expect, it } from "vitest";
import { answerQuestion, type PodItem } from "../src/index.js";
import { make, options } from "./pod.js";

type Row = readonly [question: string, ...parts: string[]];
/** Every part must be in the answer, and those that start with "!" must not. */
const holds = (rows: readonly Row[], items: readonly PodItem[]) =>
  it.each(rows)("%s", (question, ...parts) => {
    const { text, unchecked, sources } = answerQuestion(question, items, options);
    for (const part of parts)
      if (part.startsWith("!")) expect(text).not.toContain(part.slice(1));
      else expect(text).toContain(part);
    expect(unchecked).toBeUndefined();
    for (const source of sources) expect(items).toContain(source);
  });
/** It is 18:30 on Wednesday 23 December 2026, and the owner is Alice Moreau. */
const event = (title: string, start: string, end: string, more: Partial<PodItem> = {}) =>
  make("event", title, { start, end, ...more });
const pay = (title: string, date: string, value: number, group: string) =>
  make("transaction", title, { date, amount: { value, currency: "GBP" }, group });
const fact = (label: string, value: string) => ({ label, value });

const calendar: readonly PodItem[] = [
  event("Stand-up", "2026-12-24T09:30:00Z", "2026-12-24T09:45:00Z", { location: "Team room" }),
  event("Design review", "2026-12-24T14:00:00Z", "2026-12-24T15:00:00Z", {
    location: "Northbank Studio",
  }),
  event("Call with the bank", "2026-12-24T14:30:00Z", "2026-12-24T14:45:00Z"),
  event("Lunch at Carol's", "2026-12-27T13:00:00Z", "2026-12-27T15:30:00Z", {
    text: "Bring the good bread.",
  }),
  event("Dinner with Maya", "2026-12-25T19:00:00Z", "2026-12-25T21:00:00Z"),
  make("trip", "A long weekend in Lisbon", {
    start: "2027-01-08",
    end: "2027-01-11",
    location: "Lisbon",
  }),
  event("Weekly planning", "2027-01-11T10:00:00Z", "2027-01-11T10:45:00Z"),
  event("Tile workshop", "2027-01-09T10:00:00Z", "2027-01-09T12:00:00Z", { location: "Lisbon" }),
  make("contact", "Carol Wilder"),
  make("contact", "Maya Quill"),
];

describe("spaces in the calendar", () => {
  holds(
    [
      [
        "When am I free tomorrow?",
        "free before 09:30, from 09:45 to 14:00 and after 15:00",
        "“Design review”, 14:00 to 15:00",
      ],
      ["What time am I free tomorrow afternoon?", "before 14:00 and after 15:00", "!09:30"],
      ["When am I free on Saturday?", "You're free", "Saturday 26 December"],
      ["Do I have any free time on Friday?", "free before 19:00 and after 21:00"],
      ["When am I free this week?", "Nothing is in your calendar", "Saturday 26", "19:00 to 21:00"],
      ["What evenings am I free this week?", "!Friday 25 December.", "Taken: Friday 25 December"],
      ["When's my next free evening?", "is today"],
      ["When am I free on 9 January?", "the whole day", "Lisbon"],
      ["Are there any clashes in my calendar?", "Design review", "Call with the bank", "!Stand-up"],
      ["Am I double booked?", "One pair overlaps", "While you're on", "Weekly planning"],
      ["Do any of my events clash on Friday?", "Nothing in your calendar overlaps on Friday"],
      ["Where do I need to be at 2pm tomorrow?", "Northbank Studio", "!Team room"],
      ["Where do I have to be on Friday?", "Dinner with Maya", "No place is saved"],
      ["Where should I be at 8am tomorrow?", "Nothing in your calendar", "Stand-up"],
      ["What time do I need to leave the house tomorrow?", "how long the way takes", "Stand-up"],
      ["When should I set off for the design review?", "how long the way takes", "14:00"],
      ["What time do I have to get up tomorrow?", "doesn't say when you should get up", "09:30"],
      ["Who am I having lunch with on Sunday?", "Carol Wilder", "Lunch at Carol's"],
      ["Who am I having dinner with on Friday?", "With Maya Quill."],
      ["What should I bring to Carol's?", "Bring the good bread."],
      ["What do I need to bring on Sunday?", "Bring the good bread."],
      ["What are we doing on Saturday in Lisbon?", "9 January", "Tile workshop", "!26 December"],
      ["What is on in Lisbon on Saturday?", "9 January", "!26 December"],
    ],
    calendar,
  );
  holds(
    [
      ["Do any of my events clash?", "Nothing in your calendar overlaps"],
      ["When am I free tomorrow?", "nothing is in your calendar"],
      ["What time do I need to leave the house tomorrow?", "Nothing with a time"],
    ],
    [make("note", "A page", { text: "Words." })],
  );
});

const tasks: readonly PodItem[] = [
  make("task", "Give the umbrella back", { due: "2026-12-21", done: false }),
  make("task", "Water the seedlings", { due: "2026-12-23", done: false }),
  make("task", "Fix the labels", {
    due: "2026-12-23",
    done: false,
    facts: [fact("priority", "high")],
  }),
  make("task", "Take the books back", { due: "2026-12-24", done: false }),
  make("task", "Renew the insurance", {
    due: "2026-12-29",
    done: false,
    facts: [fact("priority", "high")],
  }),
  make("task", "Find a present for Carol", { done: false }),
  make("task", "Order the cake", { due: "2026-12-28", done: false }),
  make("task", "Get the boots repaired", { done: false }),
  make("task", "Fill the rota", {
    due: "2026-12-22",
    done: false,
    facts: [fact("assigned to", "Bob Meadow")],
  }),
  make("task", "Choose a flat", {
    done: true,
    date: "2026-12-21T10:00:00Z",
    facts: [fact("assigned to", "Bob Meadow")],
  }),
  make("contact", "Bob Meadow"),
  make("contact", "Carol Wilder"),
  make("contact", "Maya Quill"),
  make("note", "Gift ideas", { text: "Carol Wilder needs nothing.\nThe blue mug" }),
  make("note", "Shopping list", {
    text: "Milk\nBread",
    checks: [
      { text: "Milk", done: false },
      { text: "Bread", done: true },
    ],
  }),
  make("note", "Books to look for", {
    text: "Letters from the Moon\nThe Clockwork Orchard",
    checks: [
      { text: "Letters from the Moon", done: false },
      { text: "The Clockwork Orchard", done: true },
    ],
  }),
  make("note", "Things to book", { text: "Table", checks: [{ text: "Table", done: false }] }),
];

describe("what to do, buy, give and read", () => {
  holds(
    [
      [
        "What's most urgent?",
        "Overdue: “Give the umbrella back”",
        "Due today: “Fix the labels” (high priority) and “Water the seedlings”",
        "Due tomorrow: “Take the books back”",
        "High priority after that: “Renew the insurance”",
        "!Fill the rota",
      ],
      ["What should I do first?", "Overdue: “Give the umbrella back”"],
      ["Is there anything I've forgotten?", "go by your tasks", "With no date: “Find a present"],
      ["What needs my attention?", "Give the umbrella back"],
      ["What is Bob supposed to be doing?", "“Fill the rota”", "!Choose"],
      ["How many things are on my to do list?", "Eight tasks"],
      ["What have I finished this week?", "No finished tasks of your own", "“Choose a flat”"],
      [
        "What do I need to buy?",
        "“Shopping list” has Milk",
        "Order the cake",
        "Find a present",
        "!boots",
        "!Bread",
      ],
      ["What's on my shopping list?", "Milk", "!Bread"],
      ["What should I get Carol for Christmas?", "“Gift ideas” says", "The blue mug"],
      ["Do I have any gift ideas for Carol?", "The blue mug"],
      ["What should I get Maya for her birthday?", "no present ideas for Maya Quill"],
      ["What books do I want to read?", "Letters from the Moon", "!Clockwork", "!Table"],
      ["What books have I read?", "The Clockwork Orchard", "!Letters"],
      ["What films do I want to see?", "no list of films"],
    ],
    tasks,
  );
  holds(
    [
      ["What's most urgent?", "None of your tasks is overdue", "The next one is “Far away”"],
      ["What do I need to buy?", "no shopping list"],
    ],
    [make("task", "Far away", { due: "2027-02-01", done: false })],
  );
});

const letters: readonly PodItem[] = [
  make("email", "Sync service: one question", {
    text: "What happens if it stops?",
    from: "Alice Moreau",
    people: ["Bram Kerst"],
    date: "2026-12-19T10:00:00Z",
  }),
  make("email", "Re: Sync service: one question", {
    text: "Show the last times.",
    from: "Bram Kerst",
    date: "2026-12-21T10:00:00Z",
  }),
  make("email", "The date", {
    text: "Is the date still good?",
    from: "Bram Kerst",
    date: "2026-12-23T08:00:00Z",
    facts: [fact("status", "unread")],
  }),
  make("email", "Rota", {
    text: "Could you fill the rota?",
    from: "Alice Moreau",
    people: ["Dana Finch"],
    date: "2026-12-22T10:00:00Z",
  }),
  make("chat", "Harbour", {
    text: "Labels are done.",
    from: "Bob Meadow",
    people: ["Bob Meadow", "Sam Briar"],
    group: "Harbour",
    date: "2026-12-23T07:00:00Z",
  }),
  make("chat", "Harbour ", {
    text: "Made a task for it.",
    from: "Alice Moreau",
    people: ["Bob Meadow", "Sam Briar"],
    group: "Harbour",
    date: "2026-12-22T07:00:00Z",
  }),
  make("journal", "A day out", { text: "With Dana.", date: "2026-12-22" }),
  ...["Bram Kerst", "Dana Finch", "Bob Meadow", "Sam Briar", "Carol Wilder"].map((name) =>
    make("contact", name),
  ),
];

describe("who wrote last", () => {
  holds(
    [
      ["Has Bram replied?", "Yes. Bram Kerst has written twice", "Is the date still good?"],
      ["Has Dana got back to me yet?", "Not yet", "Could you fill the rota?"],
      // Nobody can tell whether a line in a room with others is an answer.
      ["Has Bob replied?", "Bob Meadow has written once", "Labels are done.", "!Yes"],
      ["Has Carol replied?", "no messages between you and Carol Wilder"],
      ["Who am I waiting to hear back from?", "“Rota” to Dana Finch", "!Sync", "!Made a task"],
      ["Who hasn't replied to me?", "“Rota”"],
      ["When did I last speak to Dana?", "Yesterday", "fill the rota", "not calls", "!A day out"],
      ["When did I last hear from Bram?", "Today", "Is the date still good?"],
      ["When did I last email Bram?", "Saturday 19 December", "What happens if it stops?"],
      ["When did Carol last write to me?", "no messages from Carol Wilder"],
      [
        "What did I miss?",
        "one unread email: “The date” from Bram Kerst",
        "Bob Meadow wrote “Labels",
      ],
      ["Any news?", "“The date” from Bram Kerst"],
    ],
    letters,
  );
  holds([["What did I miss?", "Nothing new"]], [make("note", "A page", { text: "Words." })]);
});

const money: readonly PodItem[] = [
  ...["2026-09-01", "2026-10-01", "2026-11-01", "2026-12-01"].flatMap((day) => [
    pay("Mill House", day, -1000, "Rent"),
    pay("The Studio", day, 2000, "Salary"),
  ]),
  ...["2026-10-28", "2026-11-28"].map((day) => pay("Twice only", day, -9, "Fun")),
  ...["2026-06-05", "2026-07-05", "2026-08-05"].map((day) => pay("Old gym", day, -30, "Health")),
  pay("Shoe Shop", "2026-12-10", -80, "Shopping"),
  pay("Shoe Shop", "2026-12-15", 80, "Shopping"),
  pay("Corner Shop", "2026-12-21", -12, "Groceries"),
  make("other", "Everyday card", {
    facts: [fact("type", "account"), fact("balance", "-£615.20")],
  }),
  make("other", "Current account", {
    facts: [fact("type", "account"), fact("balance", "£1,548.50")],
  }),
  ...[
    ["Groceries budget", "£154.29"],
    ["Eating out budget", "-£7.65"],
  ].map(([title, left]) =>
    make("other", title as string, {
      facts: [
        fact("type", "budget"),
        fact("budget", "£340.00"),
        fact("left", left as string),
        fact("part of", "Food"),
      ],
    }),
  ),
];

describe("money to come and money left", () => {
  holds(
    [
      [
        "What bills are coming up?",
        "no dates for coming payments",
        "“Mill House”, £1,000.00 (around Friday 1 January)",
        "!Old gym",
        "!Twice only",
      ],
      ["Can I afford £200 for shoes?", "I can't tell you that", "£1,548.50", "-£615.20"],
      ["How much do I owe on my credit card?", "you owe £615.20"],
      [
        "How much have I got left to spend on food?",
        "£154.29 left for groceries",
        "£7.65 over for eating out",
      ],
      [
        "Am I spending more than I earn?",
        "In November you spent £1,009.00 and received £2,000.00",
        "£991.00 more came in",
      ],
      ["Did I get a refund?", "Yes. “Shoe Shop” paid you £80.00 back", "!Studio"],
      ["Did I get a refund in November?", "I found no refund in November"],
      ["Who did I pay on Monday?", "You paid “Corner Shop” £12.00 on Monday 21 December"],
      ["Who did I pay yesterday?", "I found no payments yesterday"],
      ["What's my rent?", "£1,000.00"],
      ["When does rent go out?", "Tuesday 1 December", "day 1 of the month"],
      ["Where is all my money going?", "the most on rent"],
    ],
    money,
  );
});

const card = (title: string, type: string, expires?: string) =>
  make("other", title, {
    app: "wallet",
    facts: [
      fact("type", type),
      ...(expires ? [{ label: "expires", value: expires, kind: "date" as const }] : []),
      fact("number", `N-${title}`),
      fact("issued by", "Somebody"),
    ],
  });
const wallet: readonly PodItem[] = [
  card("Passport", "passport", "2028-09-18"),
  card("Travel insurance", "insurance", "2027-01-08"),
  card("Old pass", "ticket", "2026-11-01"),
  card("Willow gym", "membership"),
  card("Green Lane Market", "loyalty-card"),
];

describe("cards and papers", () => {
  holds(
    [
      [
        "Do I have any documents expiring soon?",
        "“Travel insurance” (Friday 8 January)",
        "Already past: “Old pass”",
        "!Passport",
      ],
      ["What is about to expire?", "Travel insurance"],
      ["What expires next?", "Travel insurance"],
      ["What's in my wallet?", "Passport", "Willow gym", "Green Lane Market"],
      ["What loyalty cards do I have?", "Green Lane Market", "!Willow", "!Passport"],
      ["What tickets do I have?", "“Old pass” (expired Sunday 1 November)"],
      ["What certificates do I have?", "Your wallet has no certificates."],
      ["What's my policy number?", "N-Travel insurance"],
    ],
    wallet,
  );
});

const eating: readonly PodItem[] = [
  make("other", "Red lentil dal", { date: "2026-12-23", facts: [fact("type", "planned meal")] }),
  make("other", "Tomato stew", { date: "2026-12-24", facts: [fact("type", "planned meal")] }),
  make("recipe", "Red lentil dal", { group: "Dinner", facts: [fact("total time", "40 minutes")] }),
  make("recipe", "Oat pancakes", { group: "Breakfast" }),
  make("other", "Porridge", {
    date: "2026-12-22",
    group: "Breakfast",
    facts: [fact("type", "food diary")],
  }),
  make("other", "Pizza", {
    date: "2026-12-22",
    group: "Dinner",
    facts: [fact("type", "food diary")],
  }),
  make("trip", "Ghent by train", { start: "2026-12-04", end: "2026-12-06", location: "Ghent" }),
  make("place", "The waffle bar", {
    start: "2026-12-05T12:00:00Z",
    end: "2026-12-05T13:00:00Z",
    location: "Ghent",
    facts: [fact("category", "food")],
  }),
  make("place", "The castle", {
    start: "2026-12-05T10:00:00Z",
    location: "Ghent",
    facts: [fact("category", "culture")],
  }),
  pay("Supper by the canal", "2026-12-04", -38.2, "Eating out"),
  pay("Another place", "2026-12-12", -10, "Eating out"),
];

describe("what there is to eat", () => {
  holds(
    [
      ["What's for dinner tonight?", "“Red lentil dal”", "!Tomato"],
      ["What are we having for dinner tomorrow?", "“Tomato stew”", "!dal"],
      ["What's on the meal plan this week?", "Red lentil dal", "Tomato stew"],
      ["What's for dinner on Sunday?", "Your meal plan has nothing", "Sunday 27 December"],
      ["What can I cook for breakfast?", "Oat pancakes", "!dal"],
      ["What can I cook tonight?", "Red lentil dal” (40 minutes)", "Oat pancakes"],
      ["What did I eat yesterday?", "breakfast: porridge; dinner: pizza"],
      ["What did I have for dinner yesterday?", "pizza", "!porridge"],
      ["What did I eat on Monday?", "Your food diary has nothing"],
      [
        "Where did we eat in Ghent?",
        "The waffle bar",
        "Supper by the canal",
        "!castle",
        "!Another",
      ],
    ],
    eating,
  );
});

const profile: readonly PodItem[] = [
  make("other", "Alice Moreau", {
    facts: [
      fact("type", "profile"),
      fact("email", "alice@example.org"),
      { label: "birthday", value: "1990-12-24", kind: "date" },
      fact("role", "Designer"),
    ],
  }),
  make("place", "The blue house", { location: "Merewick", facts: [fact("category", "home")] }),
];

describe("the person who asks, and Ask itself", () => {
  holds(
    [
      ["What's my name?", "You are Alice Moreau."],
      ["Who am I?", "You are Alice Moreau."],
      ["What's my email address?", "alice@example.org"],
      // The birthday is tomorrow.
      ["How old am I?", "You are 35."],
      ["When is my birthday?", "24 December 1990"],
      ["What do I do for a living?", "Designer"],
      ["Where do I live?", "“The blue house” is marked as home: Merewick"],
      ["What's my phone number?", "Your profile doesn't say your phone number."],
      ["Hello", "Hello."],
      ["Good morning", "Hello."],
      ["What can you do?", "I answer questions from what is in your pod"],
      ["Help", "I answer questions"],
      ["Are you an AI?", "not with an AI model"],
      ["Who can see my questions?", "answered on this device"],
      ["What time is it?", "It is 18:30, Wednesday 23 December."],
      ["What day is it?", "Today is Wednesday 23 December."],
      ["Will it rain tomorrow?", "it doesn't have the weather"],
      ["Do I need an umbrella?", "it doesn't have the weather"],
      ["What have I shared with Bob?", "The Permissions app shows that."],
    ],
    profile,
  );
});

describe("something to do, and not a question", () => {
  const items = [
    make("event", "Book club", { start: "2026-12-31T19:30:00Z" }),
    make("task", "Order the cake", { due: "2026-12-28", done: false }),
    make("contact", "Bram Kerst"),
  ];
  it.each([
    ["Remind me to call Bob", "tasks"],
    ["Add milk to my shopping list", "notes"],
    ["Delete all my photos", "photos"],
    ["Can you create a meeting with Bram?", "calendar"],
    ["Please email Bram to say I'm late", "mail"],
    ["Send Bram the slides", "mail"],
    ["Pay the rent", undefined],
    ["Turn off the lights", undefined],
  ])("%s", (question, open) => {
    const answer = answerQuestion(question, items, options);
    expect(answer.kind).toBe("not-found");
    expect(answer.text).toContain("I can't do that");
    expect(answer.open).toBe(open);
    expect(answer.sources).toEqual([]);
  });
  it.each([
    "Book club",
    "Open tasks",
    "Order the cake",
    "When is the book club?",
  ])("%s is a thing", (question) => {
    expect(answerQuestion(question, items, options).text).not.toContain("I can't do that");
  });
});

describe("files and their names", () => {
  const items = [
    make("document", "Launch plan", {
      text: "We go live on Thursday.\nThen there is cake.",
      modified: "2026-12-23T08:00:00Z",
    }),
    make("document", "Harbour brief", {
      text: "A website that shows what is happening in the harbour.",
      modified: "2026-11-01T08:00:00Z",
    }),
    make("slides", "Harbour launch", { text: "One", app: "slides", modified: "2026-12-20" }),
    make("sheet", "Launch budget", {
      text: "Launch day, Planned: 350",
      app: "sheets",
      modified: "2026-12-22",
    }),
    make("media", "Cat", { date: "2026-12-20", facts: [fact("type", "photo")] }),
    make("media", "Dog", { date: "2026-12-01", facts: [fact("type", "photo")] }),
    make("bookmark", "A slow loaf", { text: "About bread.", date: "2026-12-20" }),
  ];
  holds(
    [
      ["What's the launch plan?", "“Launch plan” starts: “We go live on Thursday."],
      ["What is Harbour?", "A website that shows what is happening in the harbour."],
      ["Where are the harbour slides?", "It is “Harbour launch” in Slides."],
      ["Where is the launch budget spreadsheet?", "“Launch budget” in Sheets"],
      ["What's my latest photo?", "“Cat”", "!Dog"],
      ["What is my oldest photo?", "“Dog”", "!Cat"],
      ["What was the last document I worked on?", "“Launch plan”"],
      ["Which files did I edit today?", "One file", "“Launch plan”", "!Harbour"],
      ["Which files did I edit yesterday?", "“Launch budget” in Sheets", "!Launch plan"],
      ["What did I save about bread?", "A slow loaf"],
    ],
    items,
  );
});

describe("days and progress that nobody has measured", () => {
  holds(
    [
      ["What was the best day this month?", "I can't tell", "“great” for “Ghent”", "!Rain"],
      ["What was my worst day?", "I can't tell", "“bad” for “Rain”", "!Ghent"],
      ["Is the launch on track?", "I can't say whether it is on track.", "Order the launch cake"],
      ["How is the launch going?", "I can't say how it is going.", "Order the launch cake"],
    ],
    [
      make("journal", "Ghent", { date: "2026-12-05", facts: [fact("mood", "great")] }),
      make("journal", "Rain", { date: "2026-12-06", facts: [fact("mood", "bad")] }),
      make("task", "Order the launch cake", { due: "2026-12-28", done: false }),
    ],
  );
});

describe("music that was played", () => {
  const song = (title: string, by: string, ...plays: string[]) =>
    make("media", title, { facts: [fact("type", "song"), fact("by", by)], plays });
  const items = [
    song("Blue Hour", "Mira & the Tides", "2026-11-02T10:00:00Z", "2026-12-22T08:00:00Z"),
    song("Low Tide", "Juniper Coast", "2026-12-21T08:00:00Z", "2026-12-23T07:15:00Z"),
    song("Driftwood", "Juniper Coast", "2026-12-23T07:20:00Z"),
    make("media", "Winter Song", { facts: [fact("type", "song")] }),
    make("media", "Ghent weekend", {
      text: "Low Tide\nBlue Hour",
      facts: [fact("type", "playlist"), fact("songs", "2")],
    }),
    make("media", "Empty list", { facts: [fact("type", "playlist")] }),
    // Not to be taken for the band.
    make("contact", "Remy Coast"),
  ];
  holds(
    [
      ["What have I been listening to?", "“Driftwood” by Juniper Coast, “Low Tide”", "Blue Hour"],
      ["What did I listen to yesterday?", "“Blue Hour”", "!Low Tide"],
      ["What did I listen to in October?", "nothing in October"],
      ["What was the last song I played?", "“Driftwood” by Juniper Coast, today", "at 07:20"],
      ["Who do I listen to most?", "Juniper Coast most: three times", "Mira & the Tides (2)"],
      ["Who did I listen to most in November?", "Mira & the Tides most in November", "!Juniper"],
      ["What is my favourite band?", "Juniper Coast"],
      ["What are my most played songs?", "2 songs share the first place", "!Driftwood"],
      ["Who did I listen to most in October?", "nothing in October"],
      ["How many songs did I play this week?", "four songs, 3 of them different"],
      ["How many songs did I play in October?", "nothing in October"],
      ["When did I last play Juniper Coast?", "“Driftwood” by Juniper Coast today"],
      ["When did I last listen to Blue Hour?", "yesterday, Tuesday 22 December at 08:00"],
      ["How often do I listen to Juniper Coast?", "three times"],
      ["How often did I listen to Juniper Coast in October?", "doesn't have", "in October"],
      ["Who sings Blue Hour?", "“Blue Hour” by Mira & the Tides."],
      ["What's on my Ghent weekend playlist?", "two songs: “Low Tide” and “Blue Hour”"],
      ["What is on my empty list playlist?", "has no songs"],
      ["What playlists do I have?", "“Ghent weekend”", "!Low Tide"],
    ],
    items,
  );
  it.each([
    "Who sings Winter Song?",
    "When did I last play tennis?",
    "What's on my running playlist?",
  ])("does not make up an answer to %s", (question) => {
    expect(answerQuestion(question, items, options).kind).toBe("not-found");
  });
  it("says nothing about plays in a pod that has none", () => {
    const { text } = answerQuestion("What have I been listening to?", calendar, options);
    expect(text).not.toContain("played");
  });
});

describe("symptoms in the food diary", () => {
  const symptom = (title: string, date: string, severity?: string, text?: string) =>
    make("other", title, {
      app: "health",
      date,
      ...(text ? { text } : {}),
      facts: [fact("type", "symptom"), ...(severity ? [fact("severity", severity)] : [])],
    });
  const items = [
    symptom("Headache", "2026-12-15T16:30:00Z", "4 out of 10", "After a day at the screen."),
    symptom("Headache", "2026-11-02T09:00:00Z"),
    symptom("Bloating", "2026-12-21T15:00:00Z", "3 out of 10"),
    make("event", "Haircut", { start: "2026-12-01T10:00:00Z" }),
  ];
  holds(
    [
      [
        "When did I last have a headache?",
        "on Tuesday 15 December at 16:30 (4 out of 10)",
        "After a day at the screen.",
      ],
      ["When was my last headache?", "15 December"],
      ["How often do I get a headache?", "twice", "15 December"],
      ["How many headaches did I have in November?", "once in November"],
      ["How bad was my last headache?", "4 out of 10"],
      ["Have I had a headache this month?", "Yes.", "15 December"],
      ["Did I have a headache this week?", "no headache this week", "The last was on", "!Yes"],
      ["What symptoms have I had this week?", "one symptom", "bloating", "!headache"],
      ["What symptoms did I have in October?", "no symptoms in October"],
      ["When did I last have a haircut?", "1 December", "!health diary"],
    ],
    items,
  );
});

describe("recipes and what goes in them", () => {
  const items = [
    make("recipe", "Red lentil dal", {
      text: "Soft lentils.\nIngredients: 300 g red lentils; 1 onion; For the top:; 30 g butter\nRinse the lentils.",
    }),
    make("recipe", "Pear cake", { text: "Ingredients: 4 pears" }),
    make("recipe", "Plum cake", { text: "Ingredients: 6 plums" }),
    make("recipe", "Toast"),
  ];
  holds(
    [
      [
        "What do I need for the dal?",
        "300 g red lentils; 1 onion; For the top: 30 g butter",
        "I can't tell what you already have.",
      ],
      ["What do I need to buy to make the pear cake?", "4 pears", "!plums"],
      ["What's in the pear cake?", "4 pears"],
      ["Which recipes use lentils?", "“Red lentil dal”", "!cake"],
    ],
    items,
  );
  it("does not choose between two cakes, nor invent what is in the toast", () => {
    for (const question of ["What do I need for the cake?", "What's in the toast?"])
      expect(answerQuestion(question, items, options).text).not.toMatch(/The recipe .* needs/u);
  });
});

describe("a plan with more than dinners", () => {
  const dish = (title: string, date: string, group: string) =>
    make("other", title, { date, group, facts: [fact("type", "planned meal")] });
  holds(
    [
      ["What's for dinner tonight?", "has “Red lentil dal”.", "!Soup", "!Bean stew"],
      ["What's for tea tonight?", "“Red lentil dal”", "!Soup"],
      ["What's for lunch today?", "“Soup”", "!dal"],
      ["What's for brunch today?", "“Soup” for lunch", "!dal"],
      ["What's for breakfast today?", "Your meal plan has nothing for breakfast"],
      ["What am I eating today?", "“Soup” for lunch and “Red lentil dal” for dinner"],
      [
        "What's on the meal plan this week?",
        "“Soup” for lunch",
        "“Oat pancakes” for breakfast on Saturday",
      ],
    ],
    [
      dish("Red lentil dal", "2026-12-23", "Dinner"),
      dish("Soup", "2026-12-23", "Lunch"),
      dish("Oat pancakes", "2026-12-26", "Breakfast"),
      dish("Bean stew", "2026-12-24", "Dinner"),
    ],
  );
});
