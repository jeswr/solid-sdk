// AUTHORED-BY Claude Opus 5.6
/** A small invented pod for the question tests. "Now" is Wednesday 23 December 2026, 18:30 in London. */
import type { AnswerOptions, PodFact, PodItem, PodItemKind } from "../src/index.js";

export const options: AnswerOptions = {
  now: new Date("2026-12-23T18:30:00Z"),
  timeZone: "Europe/London",
  owner: "Alice Moreau",
};
let count = 0;
export const make = (
  kind: PodItemKind,
  title: string,
  rest: Partial<PodItem> & { also?: Record<string, string> } = {},
): PodItem => {
  const { also = {}, facts = [], ...fields } = rest;
  const labelled: PodFact[] = Object.entries(also).map(([label, value]) => ({
    label,
    value,
    ...(/^\d{4}-\d{2}-\d{2}$/u.test(value) ? { kind: "date" as const } : {}),
  }));
  return {
    url: `https://alice.example/${kind}/${++count}#it`,
    kind,
    app:
      { task: "tasks", event: "calendar", booking: "trips", transaction: "money" }[
        kind as "task"
      ] ?? `${kind}s`,
    title,
    ...fields,
    ...(labelled.length || facts.length ? { facts: [...labelled, ...facts] } : {}),
  };
};
const paid = (title: string, date: string, value: number, group: string, currency = "GBP") =>
  make("transaction", title, { date, amount: { value, currency }, group });

export const pod: readonly PodItem[] = [
  make("trip", "A long weekend in Lisbon", {
    start: "2027-01-08",
    end: "2027-01-11",
    location: "Lisbon",
  }),
  make("booking", "Flight to Lisbon", {
    start: "2027-01-08T09:30:00Z",
    end: "2027-01-08T12:15:00Z",
    group: "A long weekend in Lisbon",
    also: {
      type: "flight",
      from: "London Heathrow",
      to: "Lisbon",
      "booking reference": "EX4Q8R",
      "flight number": "EX204",
    },
  }),
  make("booking", "Flight to London Heathrow", {
    start: "2027-01-11T17:20:00Z",
    end: "2027-01-11T20:00:00Z",
    group: "A long weekend in Lisbon",
    also: {
      type: "flight",
      from: "Lisbon",
      to: "London Heathrow",
      "booking reference": "EX9BACK",
      "flight number": "EX205",
    },
  }),
  make("booking", "Casa da Aurora (fictional)", {
    start: "2027-01-08T15:00:00Z",
    end: "2027-01-11T11:00:00Z",
    location: "12 Example Square, Lisbon",
    also: { type: "stay", "booking reference": "STAY42" },
  }),
  make("event", "Flight to Lisbon", { start: "2027-01-08T09:40:00Z", location: "London Heathrow" }),
  make("event", "Lisbon with Maya and Bob", { start: "2027-01-08", end: "2027-01-11" }),
  make("booking", "Canal House Rooms (fictional)", {
    start: "2026-11-27T15:00:00Z",
    end: "2026-11-29T10:00:00Z",
    location: "8 Example Quay, Ghent",
    also: { type: "stay", "booking reference": "STAY17" },
  }),
  make("booking", "Train to Ghent", {
    start: "2026-11-27T10:00:00Z",
    end: "2026-11-27T13:05:00Z",
    also: { type: "train", from: "London St Pancras", to: "Ghent", "booking reference": "RAIL88" },
  }),
  make("event", "Design review", {
    start: "2026-12-24T14:00:00Z",
    end: "2026-12-24T15:00:00Z",
    location: "Northbank Studio",
    people: ["Alice Moreau", "Bob Meadow", "Priya Sand"],
  }),
  make("event", "Dinner with Maya", {
    start: "2026-12-23T19:00:00Z",
    end: "2026-12-23T21:00:00Z",
    location: "The Blue Door, Merewick",
  }),
  make("event", "Little Lantern open day", {
    start: "2027-01-02T10:00:00Z",
    end: "2027-01-02T15:00:00Z",
    location: "Little Lantern garden",
  }),
  make("event", "Launch rehearsal", { start: "2026-12-30T15:00:00Z", end: "2026-12-30T15:45:00Z" }),
  make("event", "Harbour Map goes live", {
    start: "2026-12-31T10:00:00Z",
    end: "2026-12-31T11:00:00Z",
    location: "Harbour office, Merewick",
  }),
  make("event", "Piano lesson", {
    start: "2026-12-29T17:30:00Z",
    end: "2026-12-29T18:15:00Z",
    occurrences: [
      { start: "2026-12-22T17:30:00Z", end: "2026-12-22T18:15:00Z" },
      { start: "2026-12-29T17:30:00Z", end: "2026-12-29T18:15:00Z" },
      { start: "2027-01-05T17:30:00Z", end: "2027-01-05T18:15:00Z" },
    ],
  }),
  make("event", "Office closed", { start: "2026-12-28", end: "2026-12-29" }),
  make("event", "Late film", { start: "2026-12-26T21:30:00Z", end: "2026-12-27T00:00:00Z" }),
  make("task", "Give Maya her umbrella back", { due: "2026-12-22", done: false, group: "Inbox" }),
  make("task", "Call Carol about Sunday lunch", {
    due: "2026-12-23T18:00:00Z",
    done: false,
    group: "Inbox",
  }),
  make("task", "Fix the map labels", {
    due: "2026-12-23",
    done: false,
    group: "Harbour Map",
    also: { priority: "high" },
  }),
  make("task", "Check the ferry page", { due: "2026-12-24", done: false, group: "Harbour Map" }),
  make("task", "Order the launch cake", {
    due: "2026-12-29",
    done: false,
    group: "Harbour Map",
    text: "Lemon. Bob is allergic to nuts.",
  }),
  make("task", "Tickets for the tile museum", {
    due: "2027-01-01",
    done: false,
    also: { "assigned to": "Bob Meadow" },
  }),
  make("task", "Sort the shed", { done: false }),
  make("task", "Book flights", {
    done: true,
    date: "2026-12-17T10:00:00Z",
    group: "Lisbon weekend",
  }),
  make("task", "Mend the gate", {
    done: true,
    date: "2026-12-12T10:00:00Z",
    also: { "assigned to": "Dana Finch" },
  }),
  make("contact", "Dana Finch", {
    text: "Runs the garden.",
    also: { organisation: "Little Lantern garden", address: "4 Example Lane, Merewick" },
    facts: [{ label: "email", value: "dana.finch@example.org", kind: "email" }],
  }),
  make("contact", "Bob Meadow", {
    also: {
      phone: "+12025550103",
      email: "bob.meadow@example.org",
      organisation: "Northbank Studio",
    },
  }),
  make("contact", "Maya Quill", {
    also: { email: "maya.quill@example.org", birthday: "1991-03-02" },
  }),
  make("contact", "Carol Wilder", {
    text: "My sister.",
    also: { email: "carol.wilder@example.org" },
  }),
  make("contact", "Theo Sage", {
    facts: [
      { label: "email", value: "theo@example.org" },
      { label: "email", value: "t.sage@example.org" },
      { label: "phone", value: "+12025550127" },
    ],
  }),
  make("contact", "Alex Fern", {
    also: { email: "alex.fern@example.org", birthday: "1988-01-15" },
  }),
  make("contact", "Alex Stone", { also: { email: "alex.stone@example.org" } }),
  make("contact", "Priya Sand"),
  make("chat", "Lisbon weekend", {
    group: "Lisbon weekend",
    from: "Bob Meadow",
    people: ["Bob Meadow", "Maya Quill", "Alice Moreau"],
    date: "2026-12-22T09:00:00Z",
    text: "The museum is shut on Mondays, so let us go on Saturday.",
  }),
  make("chat", "Lisbon weekend", {
    group: "Lisbon weekend",
    from: "Alice Moreau",
    people: ["Bob Meadow", "Maya Quill", "Alice Moreau"],
    date: "2026-12-22T09:05:00Z",
    text: "Saturday is good. I have added it to the list.",
  }),
  make("chat", "Bob Meadow", {
    group: "Bob Meadow",
    from: "Bob Meadow",
    people: ["Bob Meadow", "Alice Moreau"],
    date: "2026-12-23T11:00:00Z",
    text: "Labels are done on my side.",
  }),
  make("email", "Open day: we have a date", {
    from: "Dana Finch",
    people: ["Dana Finch", "Alice Moreau"],
    date: "2026-12-16T09:00:00Z",
    text: "Hi Alice,\nIt is settled: Saturday 2 January. Are you still happy to do the poster?\nDana",
    also: { status: "read" },
  }),
  make("email", "Booking confirmed", {
    from: "Example Air",
    date: "2026-12-17T09:00:00Z",
    text: "Two flights for three people.\nTotal paid: £408.00",
    also: { status: "unread" },
  }),
  make("email", "Two books due back", {
    from: "Merewick library",
    date: "2026-12-22T09:00:00Z",
    text: "A field guide to harbour birds. The Clockwork Orchard.",
    also: { status: "unread" },
  }),
  paid("Green Lane Market", "2026-12-04", -52.1, "Groceries"),
  paid("Green Lane Market", "2026-12-18", -47.35, "Groceries"),
  paid("Corner Bakery", "2026-11-20", -10, "Groceries"),
  paid("Willow Court · Rent", "2026-12-01", -1100, "Rent"),
  paid("Willow Court · Rent", "2026-11-01", -1050, "Rent"),
  paid("Canal House Rooms, Ghent", "2026-11-27", -164, "Travel"),
  paid("Waffle bar, Ghent", "2026-11-28", -12.5, "Eating out", "EUR"),
  paid("The Corner Kitchen", "2026-11-14", -30, "Eating out"),
  paid("Shoe shop", "2026-12-10", -60, "Clothes"),
  paid("Shoe shop refund", "2026-12-12", 25, "Clothes"),
  paid("Northbank Studio · Salary", "2026-12-01", 3200, "Income"),
  paid("To savings", "2026-12-02", -500, "Transfers"),
  make("other", "Current account", {
    app: "money",
    also: { type: "account", balance: "£5,004.15" },
  }),
  make("other", "Savings", { app: "money", also: { type: "account", balance: "£9,250.00" } }),
  make("other", "Groceries budget", {
    app: "money",
    also: { type: "budget", budget: "£280.00", left: "£180.55" },
  }),
  make("other", "Travel budget", {
    app: "money",
    also: { type: "budget", budget: "£600.00", left: "-£138.00" },
  }),
  make("other", "Alice's passport", {
    app: "wallet",
    also: {
      type: "passport",
      number: "DEMO-P000042",
      expires: "2028-08-14",
      "issued by": "Example Passport Office",
    },
  }),
  make("other", "Travel insurance", {
    app: "wallet",
    also: { number: "DEMO-INS-731", expires: "2027-01-08" },
  }),
  make("other", "Library card", {
    app: "wallet",
    also: { number: "LIB-9", expires: "2026-12-01" },
  }),
  make("note", "Packing for Lisbon", {
    text: "We leave on Friday\nFind passport\nLight raincoat",
    modified: "2026-12-20T10:00:00Z",
  }),
  make("note", "Weekday soup", {
    text: "Onion, carrot, celery, a tin of beans.",
    modified: "2026-12-01T10:00:00Z",
  }),
  make("note", "Garden: which seeds went where", {
    text: "Sunflowers went along the south fence. Tomatoes are by the compost.",
    modified: "2026-05-01T10:00:00Z",
  }),
  make("sheet", "Lisbon costs", {
    text: "Costs\nFlights, Paid by: Alice, Amount: 408\nTotal, Amount: 775.5\nWho owes what\nMaya, Paid: 13.5, Still to pay: 245\nBob, Paid: 24, Still to pay: 234.5",
  }),
  make("document", "Launch plan", {
    text: "We go live on Thursday 31 December.\nBob runs the sync service.",
  }),
  make("journal", "Castle, then waffles", {
    date: "2026-11-28T20:00:00Z",
    text: "Ghent is lovely in the rain.",
  }),
  make("journal", "A slower day", { date: "2026-12-22T20:00:00Z", text: "Made soup and read." }),
  make("place", "Merewick library", {
    location: "1 Example Row, Merewick",
    occurrences: [{ start: "2026-12-16T17:45:00Z", end: "2026-12-16T18:45:00Z" }],
  }),
  make("place", "The little blue house", {
    text: "Home. The spare key is with Dana.",
    occurrences: [{ start: "2026-12-22T08:00:00Z", end: "2026-12-22T09:00:00Z" }],
  }),
  make("media", "Ghent trip", { app: "photos", date: "2026-11-28T12:00:00Z" }),
];
