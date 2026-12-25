// AUTHORED-BY Claude Opus 5.6
/** A nurse on shifts with a family, a band and a mother to look after: what two testers asked. */
import { describe, expect, it } from "vitest";
import { answerQuestion, type PodItem } from "../src/index.js";
import { make, options } from "./pod.js";

type Row = readonly [question: string, ...parts: string[]];
/** It is 18:30 on Wednesday 23 December 2026, and the owner is Alice Moreau. */
const answer = (question: string, items: readonly PodItem[], after?: string) =>
  answerQuestion(question, items, { ...options, ...(after ? { after } : {}) });
const check = (text: string, parts: readonly string[]) => {
  for (const part of parts)
    if (part.startsWith("!")) expect(text).not.toContain(part.slice(1));
    else expect(text).toContain(part);
};
const holds = (rows: readonly Row[], items: readonly PodItem[]) =>
  it.each(rows)("%s", (question, ...parts) => {
    const { text, unchecked, sources } = answer(question, items);
    check(text, parts);
    expect(unchecked).toBeUndefined();
    for (const source of sources) expect(items).toContain(source);
  });
/** Answers that must say that they are not one. */
const points = (rows: readonly Row[], items: readonly PodItem[]) =>
  it.each(rows)("%s", (question, ...parts) => {
    const { kind, text, unchecked } = answer(question, items);
    check(text, parts);
    expect(kind === "not-found" || kind === "excerpt").toBe(true);
    if (kind === "excerpt") expect(unchecked?.length).toBeTruthy();
  });

const event = (title: string, start: string, end: string, more: Partial<PodItem> = {}) =>
  make("event", title, { start, end, ...more });
const task = (title: string, more: Partial<PodItem> = {}) =>
  make("task", title, { done: false, ...more });
const pay = (title: string, date: string, value: number, group: string, currency = "GBP") =>
  make("transaction", title, { date, amount: { value, currency }, group });
const fact = (label: string, value: string) => ({ label, value });
const WARD = { location: "Infirmary, Ward 7" };

const work: readonly PodItem[] = [
  event("Late shift", "2026-12-23T13:00:00Z", "2026-12-23T21:00:00Z", WARD),
  event("Night shift", "2026-12-25T20:30:00Z", "2026-12-26T08:00:00Z", WARD),
  event("Night shift", "2026-12-26T20:30:00Z", "2026-12-27T08:00:00Z", WARD),
  event("Early shift", "2026-12-29T07:00:00Z", "2026-12-29T15:00:00Z", WARD),
  event("CANCELLED: Early shift", "2026-12-31T07:00:00Z", "2026-12-31T15:00:00Z", WARD),
  event("School pick-up", "2026-12-23T15:15:00Z", "2026-12-23T15:45:00Z", {
    people: ["Ania Reed"],
  }),
  event("School pick-up", "2026-12-24T15:15:00Z", "2026-12-24T15:45:00Z", {
    people: ["Alice Moreau"],
  }),
  event("Parents' evening", "2027-01-12T18:30:00Z", "2027-01-12T20:30:00Z"),
  event("Band practice", "2027-01-12T20:00:00Z", "2027-01-12T22:30:00Z", {
    location: "Sam's garage",
  }),
  event("Gig at the Old Anchor", "2027-01-16T21:00:00Z", "2027-01-17T00:30:00Z"),
  task("Swap the shift on 6 January", { due: "2026-12-28" }),
  make("contact", "Ania Reed"),
];
describe("work in shifts", () => {
  holds(
    [
      ["Am I working on Friday?", "Yes", "from 20:30 to 08:00 the next day"],
      // A night that began the day before is not a shift that starts on Sunday.
      ["Am I working on Sunday?", "No shift starts on Sunday 27 December", "ends at 08:00"],
      ["Am I working tomorrow?", "No, your calendar has no shift", "Thursday 24 December"],
      // A cancelled one is not work.
      ["Am I working on 31 December?", "No"],
      // The day that a task speaks of is worth a look.
      ["Am I working on 6 January?", "No", "Swap the shift on 6 January"],
      ["What time do I finish tonight?", "You finish at 21:00"],
      ["What time do I finish on Saturday morning?", "You finish at 08:00", "Friday 25 December"],
      ["When do I start on Tuesday?", "07:00"],
      ["What shifts have I got next week?", "one shift", "“Early shift”", "!CANCELLED"],
      ["When is my next shift?", "Late shift"],
      ["When's my next day off?", "Thursday 24 December"],
      ["Am I on nights this weekend?", "Yes", "Night shift"],
      ["Who is doing the school pick-up today?", "Ania Reed."],
      ["Who's doing pick up tomorrow?", "You."],
      ["Who's picking up the kids today?", "Ania Reed."],
      ["Who's picking the kids up tomorrow?", "You."],
      ["Does anything clash with parents evening?", "Band practice"],
      ["When's the next gig?", "Saturday 16 January, from 21:00 to 00:30 the next day"],
    ],
    work,
  );
  it("says no shifts are in the calendar, when there are none", () => {
    const { text } = answer("When is my next shift?", [
      event("Lunch", "2026-12-24T12:00:00Z", "2026-12-24T13:00:00Z"),
    ]);
    expect(text).not.toContain("Lunch");
  });
});

const home: readonly PodItem[] = [
  make("contact", "Halina Moreau", { text: "Mum.", facts: [fact("birthday", "1951-11-19")] }),
  make("contact", "Leo Moreau", { facts: [fact("birthday", "2020-02-06")] }),
  make("contact", "Chris Dale", { facts: [fact("phone", "+441632960111")] }),
  make("contact", "Chris Abbot"),
  make("contact", "Maya Quill"),
  make("contact", "Dr Amina Farah", { text: "Mum's GP." }),
  task("Buy Leo's birthday present", { due: "2027-02-01", text: "He wants a scooter." }),
  task("Sign the trip form", { due: "2026-12-24" }),
  task("Send party invitations", { done: true, date: "2026-12-21T10:00:00Z" }),
  task("Order new smoke alarm", { done: true, date: "2026-12-18T10:00:00Z" }),
  task("Book the ferry", { due: "2027-01-05" }),
  task("Ring the mortgage adviser", {
    due: "2027-01-28",
    text: "The fixed rate ends on 31 August.",
  }),
  make("chat", "Halina Moreau", {
    from: "Halina Moreau",
    date: "2026-12-23T08:10:00Z",
    text: "Sugar was 11.2 this morning.",
  }),
  make("chat", "Chris Dale", {
    from: "Chris Dale",
    date: "2026-12-23T09:10:00Z",
    text: "Knee is bad again.",
  }),
  make("email", "Shift on 6 January", {
    from: "Maya Quill",
    date: "2026-12-20T09:00:00Z",
    text: "Could you take mine?",
  }),
  make("email", "Re: Shift on 6 January", {
    from: "Alice Moreau",
    people: ["Maya Quill"],
    date: "2026-12-21T09:00:00Z",
    text: "Yes, I can.",
  }),
  make("document", "Boiler", {
    text: "# Boiler\n\nIf it stops, look at the dial first.\n\n1. The needle should be between 1 and 1.5.",
  }),
  make("health", "Blood pressure", {
    date: "2026-12-20T08:00:00Z",
    facts: [fact("type", "reading"), fact("value", "118/76")],
  }),
  make("other", "Willow gym", {
    facts: [fact("type", "membership"), fact("number", "GYM-108")],
  }),
];
describe("the people at home, and what is done", () => {
  holds(
    [
      ["How old is mum?", "Halina Moreau is 75"],
      ["How old is Leo turning?", "Leo Moreau turns 7", "6 February"],
      ["What does Leo want for his birthday?", "He wants a scooter."],
      ["What did mum say this morning?", "Sugar was 11.2"],
      ["Has Chris Dale messaged?", "Knee is bad again"],
      ["Did I reply to Maya?", "You have written since their last message", "Yes, I can."],
      ["Did I reply to Chris Dale?", "Not since their last message"],
      [
        "Phone number for Maya",
        "Maya Quill is in your contacts, but no phone number",
        "!I can't do that",
      ],
      ["Chris Dale's number?", "+441632960111"],
      ["Who do I need to ring?", "“Ring the mortgage adviser”", "!Send party"],
      ["Did I sign the trip form?", "Not yet", "due tomorrow"],
      ["Have the party invitations gone out?", "Yes", "ticked off on Monday 21 December"],
      ["When did I last sort the smoke alarm?", "Friday 18 December"],
      ["Have we booked the ferry?", "Not yet", "Book the ferry"],
      // The day that the task is due is not the day that the rate ends.
      ["When does our fixed rate end?", "31 August", "!28 January"],
      ["Gym membership no", "GYM-108"],
    ],
    home,
  );
  points(
    [["What pressure should the boiler be at?", "can't answer that", "between 1 and 1.5", "!#"]],
    home,
  );
  it("asks which Chris", () => {
    check(answer("What's Chris's surname?", home).text, ["Chris Dale", "Chris Abbot"]);
  });
});

const money: readonly PodItem[] = [
  make("other", "Everyday card", { facts: [fact("type", "account"), fact("balance", "-£615.20")] }),
  make("other", "Savings", { facts: [fact("type", "account"), fact("balance", "£900.00")] }),
  pay("Gale Energy", "2026-11-12", -131.9, "Energy"),
  pay("Gale Energy", "2026-12-12", -97.35, "Energy"),
  pay("Streamly", "2026-12-02", -10.99, "Subscriptions"),
  pay("Corner garage: fuel", "2026-12-04", -58.2, "Fuel"),
  pay("Example Ferries", "2026-12-07", -684, "Holiday"),
  pay("Pho Corner", "2026-12-08", -17.9, "Eating out"),
  pay("Greenway", "2026-12-09", -84.12, "Groceries"),
  pay("Restauracja Pod Lipą", "2026-12-06", -212.5, "Holiday", "PLN"),
];
describe("money", () => {
  holds(
    [
      ["Am I in the red on any account?", "Yes", "Everyday card", "-£615.20", "!£900"],
      ["Am I overdrawn?", "Yes", "Everyday card"],
      ["How much is Streamly?", "£10.99"],
      ["How much was the energy bill in November compared to December?", "£34.55 more"],
      ["How much did I spend on petrol this month?", "£58.20"],
      ["How much have we spent on the holiday?", "£684.00", "!£900"],
      ["Do I spend more on eating out or groceries?", "groceries", "£84.12"],
      ["How much did we spend in zloty?", "212.50"],
    ],
    money,
  );
  it("does not make up an account below zero", () => {
    expect(answer("Am I overdrawn?", money.slice(1)).text).toMatch(/^No\b/u);
  });
});

const travel: readonly PodItem[] = [
  make("booking", "Ferry to St Malo", {
    start: "2027-07-24T19:15:00Z",
    end: "2027-07-25T06:15:00Z",
    facts: [
      fact("type", "ferry"),
      fact("from", "Portsmouth"),
      fact("to", "St Malo"),
      fact("booking reference", "CHN7731"),
    ],
  }),
  make("booking", "Ferry to Portsmouth", {
    start: "2027-08-06T08:30:00Z",
    end: "2027-08-06T17:20:00Z",
    facts: [
      fact("type", "ferry"),
      fact("from", "St Malo"),
      fact("to", "Portsmouth"),
      fact("booking reference", "CHN7731"),
    ],
  }),
  make("trip", "Brittany", { start: "2027-07-24", end: "2027-08-06", location: "Brittany" }),
  make("other", "Leo's passport", {
    facts: [fact("type", "passport"), fact("expires", "2027-07-09")],
  }),
  make("other", "Alice's passport", {
    facts: [fact("type", "passport"), fact("expires", "2031-02-11")],
  }),
  make("other", "Travel insurance", {
    facts: [fact("type", "insurance"), fact("expires", "2027-07-30")],
  }),
];
describe("journeys and papers", () => {
  holds(
    [
      ["What time is the ferry?", "Saturday 24 July", "20:15"],
      ["Is the ferry booked?", "Yes", "CHN7731"],
      ["Which passports run out next year?", "Leo's passport", "!Alice"],
      ["Is Leo's passport ok for the summer holiday?", "Friday 9 July", "which is after that"],
      ["How many weeks until Brittany?", "213 days away (30 weeks and three days)"],
      // Valid when the journey starts, and not when it ends.
      ["Is my travel insurance valid for the whole Brittany trip?", "No", "Friday 30 July"],
    ],
    travel,
  );
  it("finds the way back after the way out", () => {
    const { text, unchecked } = answer("and coming back?", travel, "What time is the ferry?");
    check(text, ["Portsmouth", "Friday 6 August"]);
    expect(unchecked).toBeUndefined();
  });
  it("does not make a way back out of one journey", () => {
    const { kind } = answer("and coming back?", [travel[0] as PodItem], "What time is the ferry?");
    expect(kind).toBe("not-found");
  });
});

const kitchen: readonly PodItem[] = [
  make("recipe", "Chocolate & pear cake", {
    text: "A dark, soft cake.\nIngredients: 200 g dark chocolate; 3 pears\nMethod: Melt the chocolate. Bake for 45 minutes.",
    facts: [
      fact("prep time", "25 minutes"),
      fact("cook time", "45 minutes"),
      fact("total time", "1 hour 10 minutes"),
    ],
  }),
  make("other", "Baked salmon", {
    date: "2026-12-22T19:00:00Z",
    group: "Dinner",
    facts: [fact("type", "food diary")],
  }),
  make("other", "Pizza", {
    date: "2026-12-20T19:00:00Z",
    group: "Dinner",
    facts: [fact("type", "food diary")],
  }),
  make("other", "Migraine", {
    date: "2026-12-05T12:00:00Z",
    facts: [fact("type", "symptom"), fact("severity", "6 out of 10")],
  }),
  make("other", "Migraine", {
    date: "2026-12-22T16:00:00Z",
    facts: [fact("type", "symptom"), fact("severity", "7 out of 10")],
  }),
];
describe("the kitchen, and how somebody feels", () => {
  holds(
    [
      ["Is there garlic in the pear cake?", "don't mention “garlic”", "I only compare words"],
      ["Is there chocolate in the pear cake?", "Yes", "200 g dark chocolate"],
      ["How long does the pear cake take?", "1 hour 10 minutes"],
      ["How many migraines this month?", "twice in December", "7 out of 10"],
      ["What did I have for dinner last night?", "baked salmon"],
      ["When did I last eat pizza?", "Sunday 20 December"],
    ],
    kitchen,
  );
});
