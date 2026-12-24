// AUTHORED-BY Claude Opus 5.6
/** Everyday questions in the words that people use for them, on a small pod that has their answers. */
import { describe, expect, it } from "vitest";
import { answerQuestion, type PodItem } from "../src/index.js";
import { make, options, pod } from "./pod.js";

const journal = (title: string, date: string, location: string, weather: string) =>
  make("journal", title, { date, location, text: `${title}.`, also: { weather } });
const paid = (title: string, date: string, value: number, group: string) =>
  make("transaction", title, { date, amount: { value, currency: "GBP" }, group });
const work = (title: string, day: string, location: string) =>
  make("event", title, {
    start: `${day}T09:00:00Z`,
    end: `${day}T10:00:00Z`,
    location,
    group: "Work",
  });

const everyday: readonly PodItem[] = [
  make("contact", "Bob Meadow"),
  make("contact", "Maya Quill"),
  make("task", "Book flights", { done: true, date: "2026-12-17T10:00:00Z" }),
  make("task", "Order the launch cake", { done: false, due: "2026-12-29" }),
  make("task", "Choose a flat", {
    done: true,
    date: "2026-12-20T10:00:00Z",
    also: { "assigned to": "Maya Quill", labels: "Book" },
  }),
  make("task", "Get the boots repaired", { done: true, date: "2026-12-18T10:00:00Z" }),
  make("task", "Write to the council", {
    done: false,
    also: { priority: "High" },
  }),
  make("note", "Packing", {
    checks: [
      { text: "Renew travel insurance", done: false },
      { text: "Find passport", done: true },
    ],
  }),
  make("booking", "Flight to Lisbon", {
    start: "2027-01-08T09:30:00Z",
    end: "2027-01-08T12:15:00Z",
    also: { type: "flight", from: "London Heathrow", to: "Lisbon" },
  }),
  make("booking", "Flight to London Heathrow", {
    start: "2027-01-11T17:20:00Z",
    end: "2027-01-11T20:00:00Z",
    also: { type: "flight", from: "Lisbon", to: "London Heathrow" },
  }),
  make("trip", "A long weekend in Lisbon", {
    start: "2027-01-08",
    end: "2027-01-11",
    location: "Lisbon",
  }),
  work("Interviews", "2026-12-01", "Northbank Studio"),
  work("Review", "2026-12-08", "Northbank Studio"),
  work("Planning", "2026-12-15", "Northbank Studio"),
  work("Map check", "2026-12-22", "Harbour steps"),
  make("event", "Dinner with Maya", {
    start: "2026-12-23T19:00:00Z",
    end: "2026-12-23T21:00:00Z",
    location: "The Blue Door",
  }),
  journal("Hello, Ghent", "2026-11-27", "Ghent", "Bright and cool"),
  journal("Waffles", "2026-11-28", "Ghent", "Cloudy, 12°C"),
  journal("Packing for Ghent", "2026-11-25", "Merewick", "Rain"),
  journal("Thinking about Lisbon", "2026-12-20", "Merewick", "Fog"),
  journal("Got my passport out", "2026-12-20", "Merewick", "Fog"),
  make("other", "Passport", { also: { "valid from": "2018-09-18", expires: "2028-09-18" } }),
  make("other", "Travel insurance", { also: { number: "POL-731", expires: "2027-01-08" } }),
  make("chat", "Bob Meadow", {
    from: "Bob Meadow",
    group: "Harbour Map",
    date: "2026-12-22T10:00:00Z",
    text: "The labels are written.",
  }),
  make("chat", "Bob Meadow", {
    from: "Bob Meadow",
    group: "Harbour Map",
    date: "2026-12-23T10:00:00Z",
    text: "Labels are done on my side.",
  }),
  make("task", "Ask about the sync service", {
    done: true,
    date: "2026-12-20T10:00:00Z",
    also: { "assigned to": "Bob Meadow" },
  }),
  make("sheet", "Lisbon costs", {
    tables: [{ name: "Who owes what", columns: ["Item", "Maya"], rows: [["Flat", "130.00"]] }],
  }),
  paid("Studio", "2026-12-01", 2760, "Salary"),
  paid("Corner Cafe", "2026-11-12", -4.5, "Coffee"),
  paid("Corner Cafe", "2026-12-12", -5.5, "Coffee"),
  paid("Lumen Stream", "2026-11-19", -10.99, "Subscriptions"),
  paid("Lumen Stream", "2026-12-19", -10.99, "Subscriptions"),
  paid("One-off Print", "2026-12-02", -40, "Subscriptions"),
];

const ask = (question: string, items = everyday) => answerQuestion(question, items, options);
type Row = readonly [question: string, ...parts: string[]];
/** Every part must be in the answer, and those that start with "!" must not. */
const holds = (rows: readonly Row[], items?: readonly PodItem[]) =>
  it.each(rows)("%s", (question, ...parts) => {
    const { text } = ask(question, items);
    for (const part of parts)
      if (part.startsWith("!")) expect(text).not.toContain(part.slice(1));
      else expect(text).toContain(part);
  });

describe("what is still to do", () => {
  holds([
    ["Do I still need to book flights?", "No, “Book flights” is done"],
    ["Do we still have to choose a flat?", "No, “Choose a flat” is done"],
    ["Do I still need to order the cake?", "Yes. “Order the launch cake” is still open"],
    [
      "Do I still need to renew my travel insurance?",
      "Yes. “Renew travel insurance” is not ticked",
    ],
    ["Do I still have to find my passport?", "No. “Find passport” is ticked"],
    ["Have I booked flights?", "Yes. You fly from London Heathrow"],
    ["Did I ever get my boots fixed?", "Yes, “Get the boots repaired” is done"],
    ["Which jobs are high priority?", "“Write to the council”"],
  ]);
});

describe("whose doing it was", () => {
  holds([
    ["When did I book the flat?", "Maya Quill finished “Choose a flat”", "!You finished"],
    ["Has Bob finished the labels?", "Bob Meadow wrote", "Labels are done on my side", "!written"],
    ["Has Bob finished the slides?", "!Labels"],
    ["Did Maya find a flat?", "!130"],
  ]);
});

describe("the journey that is meant", () => {
  holds([
    ["What time does our flight land in London?", "Monday 11 January at 20:00"],
    ["What time does our flight land in Lisbon?", "Friday 8 January at 12:15"],
    ["Is my travel insurance valid while I'm in Lisbon?", "No. “Travel insurance” expires"],
  ]);
});

describe("work", () => {
  holds([
    ["Where do I work?", "most often at “Northbank Studio”: 3 of 4 events", "!Harbour steps"],
    ["Where is my office?", "Northbank Studio"],
    ["How many hours have I worked this month?", "!lasts", "!lasted"],
    ["Did my wages come in this month?", "Yes. You received £2,760.00"],
  ]);
  const few = everyday.filter(({ title }) => !["Interviews", "Review"].includes(title));
  holds([["Where do I work?", "!most often"]], few);
});

describe("days and places", () => {
  holds([
    ["When did I get my passport?", "“Passport” is valid from Tuesday 18 September 2018"],
    ["When did I last renew my passport?", "valid from Tuesday 18 September 2018"],
    [
      "What was the weather like when we were in Ghent?",
      "Bright and cool",
      "Cloudy, 12°C",
      "!Rain",
    ],
    ["What was the weather like in Lisbon?", "!Fog"],
    ["What was I doing this time last month?", "around Monday 23 November"],
    ["What was I doing this time last week?", "!Work"],
    ["Where are we eating tonight?", "“Dinner with Maya” is at The Blue Door"],
    ["Is dinner on tonight?", "Dinner with Maya"],
  ]);
});

describe("words for money and cards", () => {
  holds([
    ["How much have I spent so far this month?", "£56.49"],
    ["How much did I spend on coffe last month?", "£4.50 on coffee"],
    ["What are my monthly subscriptions?", "one name", "“Lumen Stream”", "!Print"],
    ["What are my subscriptions?", "“Lumen Stream”", "Print"],
    ["What are my monthly coffees?", "Corner Cafe"],
    ["What's my policy number?", "“Travel insurance” is POL-731"],
    ["What in my wallet expires first?", "“Travel insurance” expires on Friday 8 January"],
  ]);
  const once = [paid("One-off Print", "2026-12-02", -40, "Subscriptions")];
  holds([["What are my monthly subscriptions?", "!Print"]], once);
});

describe("words that only look like those", () => {
  const more = (...items: PodItem[]) => [...everyday, ...items];
  holds(
    [
      ["How much did I spend on coats?", "!£310"],
      ["Did I buy any coats?", "!Yes"],
      ["Who sings the most?", "!is by"],
    ],
    more(paid("Coast Cottages", "2026-12-04", -310, "Travel")),
  );
  holds([
    ["Is Bob on today?", "!is there"],
    ["Is Maya on tonight?", "Dinner with Maya"],
    ["Do we still need the travel insurance?", "!Yes, “"],
    ["Am I spending more than this time last month?", "!Yes", "!this week"],
    ["What's the weather in Ghent?", "!Bright"],
  ]);
  holds(
    [
      ["Do we still need washing powder?", "No. “Washing powder” is ticked"],
      ["Do we still need sandwich bags?", "Yes. “Sandwich bags” is not ticked"],
      ["Do we still need the pump?", "!Yes", "!No"],
      ["When did I renew my passport?", "Sunday 20 December", "!valid from"],
      ["When was the boiler last serviced?", "You finished “Service the boiler”"],
      ["Where is the office?", "5 Quay Street", "!most often"],
      ["What's my policy number?", "POL-731", "!QQ"],
      ["What books have I finished?", "!Book the hall"],
      ["How much were my wages this month?", "£2,760.00"],
      ["How much did I get back from Shoe Barn?", "£18.00", "!You paid"],
      ["When do the Easter holidays start?", "Monday 29 March"],
      ["How many hours do I work on Friday?", "eight hours"],
      ["What are my monthly subscriptions?", "one name", "!Yearly"],
      ["Do we have swimming on Tuesday?", "Swimming lesson", "!Health"],
      ["Is my passport in date?", "Yes."],
    ],
    more(
      make("note", "Shopping", {
        checks: [
          { text: "Washing powder", done: true },
          { text: "Sandwich bags", done: false },
        ],
      }),
      make("task", "Return the pump", { done: true, date: "2026-12-19T10:00:00Z" }),
      make("task", "Renew my passport", { done: true, date: "2026-12-20T10:00:00Z" }),
      make("task", "Service the boiler", { done: true, date: "2026-12-09T10:00:00Z" }),
      make("task", "Book the hall", { done: true, date: "2026-12-09T10:00:00Z" }),
      make("place", "Office", { location: "5 Quay Street" }),
      make("other", "National Insurance card", { also: { type: "card", number: "QQ123456C" } }),
      paid("Aunt Rose", "2026-12-05", 100, "Gifts"),
      paid("Shoe Barn", "2026-12-06", -52, "Clothes"),
      paid("Shoe Barn", "2026-12-08", 18, "Clothes"),
      paid("Yearly Box", "2025-12-08", -60, "Subscriptions"),
      paid("Yearly Box", "2026-12-08", -60, "Subscriptions"),
      make("event", "Easter holidays", { start: "2027-03-29", end: "2027-04-09" }),
      make("trip", "Whitby", { start: "2027-04-05", end: "2027-04-08", location: "Whitby" }),
      make("event", "Work", { start: "2026-12-25T09:00:00Z", end: "2026-12-25T17:00:00Z" }),
      make("event", "Swimming lesson", { start: "2026-12-29T16:30:00Z" }),
    ),
  );
});

it("does not take a reading list for a health reading", () => {
  expect(ask("What is on my reading list?", pod).text).not.toContain("The latest in Health");
});
