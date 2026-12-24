// AUTHORED-BY Claude Opus 5.6
/** Tasks and events that the owner asks the demo agent for: how the words are read, and what is written. */
import { describe, expect, it, vi } from "vitest";
import {
  type Addition,
  type AdditionSink,
  additionDetail,
  additionFor,
  addTask,
  taskAdded,
} from "../src/apps/agent/lib/additions";
import { additionIn, asksReminder, asksShopping } from "../src/apps/agent/lib/demo-additions";
import { setDateLocale } from "../src/lib/dates";

/** A Thursday. */
const now = new Date("2026-12-24T10:00:00Z");
const read = (text: string) => additionIn(text, now, "Europe/London");

describe("a task", () => {
  it.each<[string, Omit<Addition, "kind">]>([
    ["Add a task to buy milk tomorrow", { title: "Buy milk", start: "2026-12-25" }],
    ["Create task buy eggs", { title: "Buy eggs" }],
    ["New task: buy eggs today", { title: "Buy eggs", start: "2026-12-24" }],
    ["Add milk to my tasks", { title: "Milk" }],
    ["Add milk to tasks", { title: "Milk" }],
    ["Add milk to my shopping list", { title: "Buy milk" }],
    ["Please put eggs and flour on the shopping list", { title: "Buy eggs and flour" }],
    ["Can you add bread to our grocery list?", { title: "Buy bread" }],
    ["Add buy stamps to my shopping list", { title: "Buy stamps" }],
    ["Add some milk to my shopping list", { title: "Buy some milk" }],
    ["Add washing up liquid to my shopping list", { title: "Buy washing up liquid" }],
    ["Add pick up milk to my shopping list", { title: "Pick up milk" }],
    ["Add get well card to my shopping list", { title: "Get well card" }],
    ["Add dates and photo frames to my shopping list", { title: "Buy dates and photo frames" }],
    ["Add a label maker to my shopping list", { title: "Buy a label maker" }],
    // These name the task themselves.
    ["Add a task to add milk to my shopping list", { title: "Add milk to my shopping list" }],
    [
      "Add an urgent task to add milk to my shopping list",
      { title: "Add milk to my shopping list", priority: "high" },
    ],
    ["Add a reminder to put milk on the shopping list", { title: "Put milk on the shopping list" }],
    ["Add candles to my shopping list for tomorrow", { title: "Buy candles", start: "2026-12-25" }],
    ["Add a task to calendar the visits", { title: "Calendar the visits" }],
    ["Add buy stamps to my to-do list for tomorrow", { title: "Buy stamps", start: "2026-12-25" }],
    [
      "Can you add a task: renew passport by 15 January?",
      { title: "Renew passport", start: "2027-01-15" },
    ],
    [
      'Add a new task called "Ring Bob" for Monday at 9',
      { title: "Ring Bob", start: "2026-12-28T09:00:00.000Z" },
    ],
    ["Please create a to-do to file taxes p1", { title: "File taxes", priority: "high" }],
    ["Remind me to call mum on Sunday", { title: "Call mum", start: "2026-12-27" }],
    ["Set me a reminder about the boiler", { title: "The boiler" }],
    ["Add a task to exercise for 30 minutes", { title: "Exercise for 30 minutes" }],
    [
      "Add a task to exercise for 30 minutes tomorrow",
      { title: "Exercise for 30 minutes", start: "2026-12-25" },
    ],
    ["Add a task to call Bob in 2 hours", { title: "Call Bob", start: "2026-12-24T12:00:00.000Z" }],
    ["Add a high priority task to file taxes", { title: "File taxes", priority: "high" }],
    ["Hi, add a task to buy milk", { title: "Buy milk" }],
    ["Add an urgent task to call the bank", { title: "Call the bank", priority: "high" }],
    ["Add a task to prepare for Friday's meeting", { title: "Prepare for Friday's meeting" }],
    [
      "Add a task to finish the report by the end of the month",
      { title: "Finish the report by the end of the month" },
    ],
    [
      "Add a task to add dark mode to my calendar app",
      { title: "Add dark mode to my calendar app" },
    ],
    ["Add a task to review PR #45 with @bob", { title: "Review PR #45 with @bob" }],
    ["Add a task to read the reminder leaflet", { title: "Read the reminder leaflet" }],
    ["Add a reminder to call mum", { title: "Call mum" }],
    ["Add a task to pay rent on 25/12", { title: "Pay rent", start: "2026-12-25" }],
    ["Add a task to pay rent on 12/25", { title: "Pay rent", start: "2026-12-25" }],
    ["Add a task to read pages 9-15 tomorrow", { title: "Read pages 9-15", start: "2026-12-25" }],
    [
      "Add a task to call Bob at 3 tomorrow",
      { title: "Call Bob", start: "2026-12-25T15:00:00.000Z" },
    ],
    ["Remind me to call mum this evening", { title: "Call mum (evening)", start: "2026-12-24" }],
    [
      "Remind me to take the bins out tonight at 9",
      { title: "Take the bins out", start: "2026-12-24T21:00:00.000Z" },
    ],
    ["Add to my tasks: buy milk", { title: "Buy milk" }],
    [
      "Add a task to visit 10 Downing Street on Monday",
      { title: "Visit 10 Downing Street", start: "2026-12-28" },
    ],
    [
      "Add a task to book the hotel for 3 nights in May",
      { title: "Book the hotel for 3 nights in May" },
    ],
    ["Add a task to order 2 cakes by Friday", { title: "Order 2 cakes", start: "2026-12-25" }],
    ["Add a task to buy milk tomorrow please", { title: "Buy milk", start: "2026-12-25" }],
    ["Add a task to be on call 24/7", { title: "Be on call 24/7" }],
    ["Add a task to phone the 9 o'clock club", { title: "Phone the 9 o'clock club" }],
    [
      "Add a task to clean the garage this weekend",
      { title: "Clean the garage", start: "2026-12-26" },
    ],
    ["Create a 30 minute task to stretch", { title: "Stretch for 30 minutes" }],
    ["Add a task to call Bob 2 hours after lunch", { title: "Call Bob 2 hours after lunch" }],
    ["Add a task to order 3 to 4 cakes", { title: "Order 3 to 4 cakes" }],
    [
      "Add a task to buy 2 tickets for the 7:30 show on Friday",
      { title: "Buy 2 tickets for the 7:30 show", start: "2026-12-25" },
    ],
    ["Add a task to practise from 5 to 6", { title: "Practise from 5 to 6" }],
    ["Add a task to buy 3pm tickets", { title: "Buy 3pm tickets" }],
    ["Add a task to read Matthew 5:12", { title: "Read Matthew 5:12" }],
    ["Add a task to check the 5 March invoice", { title: "Check the 5 March invoice" }],
    [
      "Add a task to prepare for the Monday meeting by Friday",
      { title: "Prepare for the Monday meeting", start: "2026-12-25" },
    ],
    [
      "Add a task to buy Sunday papers tomorrow",
      { title: "Buy Sunday papers", start: "2026-12-25" },
    ],
    ["Add a task to book 2 weeks off", { title: "Book 2 weeks off" }],
    ["Add a task to call Bob after 5pm tomorrow", { title: "Call Bob after 5pm tomorrow" }],
    ["Remind me tomorrow to call mum", { title: "Call mum", start: "2026-12-25" }],
    ["Add a task for Monday: ring Bob", { title: "Ring Bob", start: "2026-12-28" }],
    [
      "Add a task to go to the dentist (tomorrow)",
      { title: "Go to the dentist", start: "2026-12-25" },
    ],
    [
      "Remind me to take the cake out in half an hour",
      { title: "Take the cake out", start: "2026-12-24T10:30:00.000Z" },
    ],
    ["Add a task to clean the flat this week", { title: "Clean the flat this week" }],
    [
      "Remind me to put the washing on tonight",
      { title: "Put the washing on (evening)", start: "2026-12-24" },
    ],
    [
      "Add a task to hand the form in by Monday",
      { title: "Hand the form in", start: "2026-12-28" },
    ],
    ["Add a task to stay in on Friday", { title: "Stay in", start: "2026-12-25" }],
    ["Add a task to log in", { title: "Log in" }],
    ["Remind me to feed the cat in the morning", { title: "Feed the cat (morning)" }],
    [
      "Add a task to submit the form by the end of the day",
      { title: "Submit the form by the end of the day" },
    ],
    [
      "Add a task to pay the gas bill on the 5th of January",
      { title: "Pay the gas bill", start: "2027-01-05" },
    ],
    ["Add a task to buy bread at the weekend", { title: "Buy bread", start: "2026-12-26" }],
    ["Add a task to pay Ali 20 on Friday", { title: "Pay Ali 20", start: "2026-12-25" }],
    [
      "Add a task to get up at 6:30 tomorrow",
      { title: "Get up", start: "2026-12-25T06:30:00.000Z" },
    ],
    [
      "Remind me on Friday at 9 to pay rent",
      { title: "Pay rent", start: "2026-12-25T09:00:00.000Z" },
    ],
    // Said as it is, rather than guessed at.
    [
      "Add a task to book flights 3 days before 12 January",
      { title: "Book flights 3 days before 12 January" },
    ],
  ])("is read from “%s”", (text, expected) => {
    expect(read(text)).toEqual({ kind: "task", ...expected });
  });
});

describe("an event", () => {
  it.each<[string, Omit<Addition, "kind">]>([
    ...[
      "Book lunch with Bob on Monday at 1pm",
      "Can you arrange a lunch with Bob on Monday at 1pm?",
      "Book a one hour lunch with Bob on Monday at 1pm",
    ].map((text): [string, Omit<Addition, "kind">] => [
      text,
      {
        title: "Lunch with Bob",
        start: "2026-12-28T13:00:00.000Z",
        end: "2026-12-28T14:00:00.000Z",
      },
    ]),
    [
      "Create an event for lunch with Bob on Monday at 1pm",
      {
        title: "Lunch with Bob",
        start: "2026-12-28T13:00:00.000Z",
        end: "2026-12-28T14:00:00.000Z",
      },
    ],
    [
      "Please add an event called Dentist on 8 January at 9:30am for 45 minutes",
      { title: "Dentist", start: "2027-01-08T09:30:00.000Z", end: "2027-01-08T10:15:00.000Z" },
    ],
    [
      "Create a meeting called Retro tomorrow at 3pm for half an hour",
      { title: "Retro", start: "2026-12-25T15:00:00.000Z", end: "2026-12-25T15:30:00.000Z" },
    ],
    [
      "Schedule lunch with Bob tomorrow at 12:30 for an hour",
      {
        title: "Lunch with Bob",
        start: "2026-12-25T12:30:00.000Z",
        end: "2026-12-25T13:30:00.000Z",
      },
    ],
    [
      "Schedule a meeting with Priya next Tuesday from 1 to 2pm",
      {
        title: "Meeting with Priya",
        start: "2026-12-29T13:00:00.000Z",
        end: "2026-12-29T14:00:00.000Z",
      },
    ],
    [
      "Add an event for the concert on 3 January from 10pm to 1am",
      { title: "The concert", start: "2027-01-03T22:00:00.000Z", end: "2027-01-04T01:00:00.000Z" },
    ],
    [
      "Add an event for the fair tomorrow from 9 to 5pm",
      { title: "The fair", start: "2026-12-25T09:00:00.000Z", end: "2026-12-25T17:00:00.000Z" },
    ],
    [
      "Add an event for the disco tomorrow from 10 to 1am",
      { title: "The disco", start: "2026-12-25T22:00:00.000Z", end: "2026-12-26T01:00:00.000Z" },
    ],
    [
      "Add an event for the fair tomorrow from 9:15 to 11:00",
      { title: "The fair", start: "2026-12-25T09:15:00.000Z", end: "2026-12-25T11:00:00.000Z" },
    ],
    [
      "Schedule a 2 hour walk on Saturday at 10am",
      { title: "Walk", start: "2026-12-26T10:00:00.000Z", end: "2026-12-26T12:00:00.000Z" },
    ],
    [
      "Create an event for 1.5 hours tomorrow at 3pm called Study",
      { title: "Study", start: "2026-12-25T15:00:00.000Z", end: "2026-12-25T16:30:00.000Z" },
    ],
    [
      "Create an event called Standup in 2 hours",
      { title: "Standup", start: "2026-12-24T12:00:00.000Z", end: "2026-12-24T13:00:00.000Z" },
    ],
    [
      "Create an event for lunch at 1pm on Christmas Day",
      { title: "Lunch", start: "2026-12-25T13:00:00.000Z", end: "2026-12-25T14:00:00.000Z" },
    ],
    [
      "Create an event for lunch on the 28th at 1pm",
      { title: "Lunch", start: "2026-12-28T13:00:00.000Z", end: "2026-12-28T14:00:00.000Z" },
    ],
    [
      "Create an event for lunch at 1pm",
      { title: "Lunch", start: "2026-12-24T13:00:00.000Z", end: "2026-12-24T14:00:00.000Z" },
    ],
    [
      "Create an event for breakfast at 9am",
      { title: "Breakfast", start: "2026-12-25T09:00:00.000Z", end: "2026-12-25T10:00:00.000Z" },
    ],
    [
      "Create an event called Workshop tomorrow 9-5",
      { title: "Workshop", start: "2026-12-25T09:00:00.000Z", end: "2026-12-25T17:00:00.000Z" },
    ],
    [
      "Create an event called Workshop tomorrow from 13 to 3pm",
      { title: "Workshop", start: "2026-12-25T13:00:00.000Z", end: "2026-12-25T15:00:00.000Z" },
    ],
    [
      "Create an event called Party tomorrow at 8pm ends at 11pm",
      { title: "Party", start: "2026-12-25T20:00:00.000Z", end: "2026-12-25T23:00:00.000Z" },
    ],
    [
      "Create an event called Party tomorrow at 8pm until midnight",
      { title: "Party", start: "2026-12-25T20:00:00.000Z", end: "2026-12-26T00:00:00.000Z" },
    ],
    [
      "Create an event called Lunch tomorrow at half past 2",
      { title: "Lunch", start: "2026-12-25T14:30:00.000Z", end: "2026-12-25T15:30:00.000Z" },
    ],
    [
      "Create an event called Call tomorrow at 2",
      { title: "Call", start: "2026-12-25T14:00:00.000Z", end: "2026-12-25T15:00:00.000Z" },
    ],
    [
      "Create an event called Call tomorrow from 9am to 5",
      { title: "Call", start: "2026-12-25T09:00:00.000Z", end: "2026-12-25T17:00:00.000Z" },
    ],
    [
      "Create an event called Gig tomorrow evening at 8",
      { title: "Gig", start: "2026-12-25T20:00:00.000Z", end: "2026-12-25T21:00:00.000Z" },
    ],
    [
      "Create an event called Gig tonight at 8",
      { title: "Gig", start: "2026-12-24T20:00:00.000Z", end: "2026-12-24T21:00:00.000Z" },
    ],
    [
      "Create an event called Gig on 27 March 2027 from 10pm to 3am",
      { title: "Gig", start: "2027-03-27T22:00:00.000Z", end: "2027-03-28T02:00:00.000Z" },
    ],
    [
      "Add a dentist appointment on Monday at 3pm",
      {
        title: "Dentist appointment",
        start: "2026-12-28T15:00:00.000Z",
        end: "2026-12-28T16:00:00.000Z",
      },
    ],
    [
      "Add a team meeting tomorrow at 2",
      { title: "Team meeting", start: "2026-12-25T14:00:00.000Z", end: "2026-12-25T15:00:00.000Z" },
    ],
    [
      "Create a 30 minute meeting with Dana tomorrow at 11",
      {
        title: "Meeting with Dana",
        start: "2026-12-25T11:00:00.000Z",
        end: "2026-12-25T11:30:00.000Z",
      },
    ],
    [
      "Add an all-day event for Tom's birthday on Saturday",
      { title: "Tom's birthday", start: "2026-12-26" },
    ],
    [
      "Create an event for the quiz night on Friday at 7:30",
      {
        title: "The quiz night",
        start: "2026-12-25T19:30:00.000Z",
        end: "2026-12-25T20:30:00.000Z",
      },
    ],
    [
      "Schedule a call with Dana at 10 on Tuesday for an hour and a half",
      {
        title: "Call with Dana",
        start: "2026-12-29T10:00:00.000Z",
        end: "2026-12-29T11:30:00.000Z",
      },
    ],
    [
      "Add lunch with Bob to my calendar tomorrow at 1",
      {
        title: "Lunch with Bob",
        start: "2026-12-25T13:00:00.000Z",
        end: "2026-12-25T14:00:00.000Z",
      },
    ],
    [
      "Add to my calendar lunch with Bob tomorrow at 1",
      {
        title: "Lunch with Bob",
        start: "2026-12-25T13:00:00.000Z",
        end: "2026-12-25T14:00:00.000Z",
      },
    ],
    [
      "Create an event for dinner next Friday at 7",
      { title: "Dinner", start: "2027-01-01T19:00:00.000Z", end: "2027-01-01T20:00:00.000Z" },
    ],
    [
      "Add an event for the 5pm train tomorrow",
      { title: "The train", start: "2026-12-25T17:00:00.000Z", end: "2026-12-25T18:00:00.000Z" },
    ],
    [
      "Create an event for the show on 3 January at 19.30",
      { title: "The show", start: "2027-01-03T19:30:00.000Z", end: "2027-01-03T20:30:00.000Z" },
    ],
    [
      "Schedule a meeting for tomorrow at 10 to 11",
      { title: "Meeting", start: "2026-12-25T10:00:00.000Z", end: "2026-12-25T11:00:00.000Z" },
    ],
    [
      "Schedule a haircut on 5 January 2pm",
      { title: "Haircut", start: "2027-01-05T14:00:00.000Z", end: "2027-01-05T15:00:00.000Z" },
    ],
    [
      "Create an event called May Day picnic on 3 May at noon",
      {
        title: "May Day picnic",
        start: "2027-05-03T11:00:00.000Z",
        end: "2027-05-03T12:00:00.000Z",
      },
    ],
    [
      "Create a one hour event for yoga on Monday at 6pm",
      { title: "Yoga", start: "2026-12-28T18:00:00.000Z", end: "2026-12-28T19:00:00.000Z" },
    ],
    [
      "Create an event for a call from 10:00 to 10:45 on Tuesday",
      { title: "A call", start: "2026-12-29T10:00:00.000Z", end: "2026-12-29T10:45:00.000Z" },
    ],
    [
      "Create an event: gym Monday 7am",
      { title: "Gym", start: "2026-12-28T07:00:00.000Z", end: "2026-12-28T08:00:00.000Z" },
    ],
    [
      "Create an event called Drinks on Friday from 6 to 8",
      { title: "Drinks", start: "2026-12-25T18:00:00.000Z", end: "2026-12-25T20:00:00.000Z" },
    ],
    [
      "Create an event called Workshop on Friday from 10 to 12",
      { title: "Workshop", start: "2026-12-25T10:00:00.000Z", end: "2026-12-25T12:00:00.000Z" },
    ],
    [
      "Create an event called Workshop on Friday from 10 to 4",
      { title: "Workshop", start: "2026-12-25T10:00:00.000Z", end: "2026-12-25T16:00:00.000Z" },
    ],
    [
      "Create an event called Lunch tomorrow from 12 to 1",
      { title: "Lunch", start: "2026-12-25T12:00:00.000Z", end: "2026-12-25T13:00:00.000Z" },
    ],
    [
      "Create an event called Lunch tomorrow from 12:30 to 1:30",
      { title: "Lunch", start: "2026-12-25T12:30:00.000Z", end: "2026-12-25T13:30:00.000Z" },
    ],
    [
      "Create an event called Run on Friday at 06:30",
      { title: "Run", start: "2026-12-25T06:30:00.000Z", end: "2026-12-25T07:30:00.000Z" },
    ],
    [
      "Create an event called Flight on Friday at 11.45am - 1.15pm",
      { title: "Flight", start: "2026-12-25T11:45:00.000Z", end: "2026-12-25T13:15:00.000Z" },
    ],
    [
      "Create an event called Dinner on Friday 7-9pm",
      { title: "Dinner", start: "2026-12-25T19:00:00.000Z", end: "2026-12-25T21:00:00.000Z" },
    ],
    [
      "Create an event called Party on 31 December from 10pm to 2am",
      { title: "Party", start: "2026-12-31T22:00:00.000Z", end: "2027-01-01T02:00:00.000Z" },
    ],
    [
      "Put dinner with Sam in my calendar on 1 July at 19:00",
      {
        title: "Dinner with Sam",
        start: "2027-07-01T18:00:00.000Z",
        end: "2027-07-01T19:00:00.000Z",
      },
    ],
    [
      "Add an event on Saturday for Tom's birthday",
      { title: "Tom's birthday", start: "2026-12-26" },
    ],
    [
      "Create an event called Hike on Monday at 9 for 2 and a half hours",
      { title: "Hike", start: "2026-12-28T09:00:00.000Z", end: "2026-12-28T11:30:00.000Z" },
    ],
    [
      "Create an event called Hike on Monday at 9 for 1 and a half hours",
      { title: "Hike", start: "2026-12-28T09:00:00.000Z", end: "2026-12-28T10:30:00.000Z" },
    ],
    [
      "Create an event called Hike on Monday at 10 in the morning",
      { title: "Hike", start: "2026-12-28T10:00:00.000Z", end: "2026-12-28T11:00:00.000Z" },
    ],
    [
      "Create an event called Hike on Monday at 8 in the evening",
      { title: "Hike", start: "2026-12-28T20:00:00.000Z", end: "2026-12-28T21:00:00.000Z" },
    ],
    [
      "Create an event called Hike tomorrow at 15:00pm",
      { title: "Hike", start: "2026-12-25T15:00:00.000Z", end: "2026-12-25T16:00:00.000Z" },
    ],
    [
      "Create an event called Hike tomorrow at quarter to 1",
      { title: "Hike", start: "2026-12-25T12:45:00.000Z", end: "2026-12-25T13:45:00.000Z" },
    ],
    [
      "Create an event called Hike tomorrow at quarter past 9",
      { title: "Hike", start: "2026-12-25T09:15:00.000Z", end: "2026-12-25T10:15:00.000Z" },
    ],
    [
      "Create an event called Hike tomorrow at 9 o'clock",
      { title: "Hike", start: "2026-12-25T09:00:00.000Z", end: "2026-12-25T10:00:00.000Z" },
    ],
    [
      "Create an event called Hike tomorrow from 9:15 to 10",
      { title: "Hike", start: "2026-12-25T09:15:00.000Z", end: "2026-12-25T10:00:00.000Z" },
    ],
    [
      "Create an event called Hike tomorrow from 11pm to 1",
      { title: "Hike", start: "2026-12-25T23:00:00.000Z", end: "2026-12-26T01:00:00.000Z" },
    ],
    [
      "Create an event called Hike on the 31st at 1pm",
      { title: "Hike", start: "2026-12-31T13:00:00.000Z", end: "2026-12-31T14:00:00.000Z" },
    ],
    [
      "Create an event called Hike on the 24th at 1pm",
      { title: "Hike", start: "2026-12-24T13:00:00.000Z", end: "2026-12-24T14:00:00.000Z" },
    ],
    [
      "Create an event called Hike on the 23rd at 1pm",
      { title: "Hike", start: "2027-01-23T13:00:00.000Z", end: "2027-01-23T14:00:00.000Z" },
    ],
    [
      "Create an event for a day trip to Bath on Saturday",
      { title: "A day trip to Bath", start: "2026-12-26" },
    ],
    [
      "Create an event for concert Friday 19:30",
      { title: "Concert", start: "2026-12-25T19:30:00.000Z", end: "2026-12-25T20:30:00.000Z" },
    ],
    ["Add an event to my calendar for lunch on Monday", { title: "Lunch", start: "2026-12-28" }],
    [
      "Create an event called Hike tomorrow 9:15 - 10:30",
      { title: "Hike", start: "2026-12-25T09:15:00.000Z", end: "2026-12-25T10:30:00.000Z" },
    ],
    [
      "Create an event called Hike at 9 tomorrow until 11",
      { title: "Hike", start: "2026-12-25T09:00:00.000Z", end: "2026-12-25T11:00:00.000Z" },
    ],
    [
      "Create a forty-five minute meeting with Bob tomorrow at 9",
      {
        title: "Meeting with Bob",
        start: "2026-12-25T09:00:00.000Z",
        end: "2026-12-25T09:45:00.000Z",
      },
    ],
    [
      "Create an event called Call tomorrow at 9 for 1h30",
      { title: "Call", start: "2026-12-25T09:00:00.000Z", end: "2026-12-25T10:30:00.000Z" },
    ],
    [
      "Create an event called Call tomorrow at 9 for a couple of hours",
      { title: "Call", start: "2026-12-25T09:00:00.000Z", end: "2026-12-25T11:00:00.000Z" },
    ],
    [
      "Create an event called Call tomorrow at 9 for three quarters of an hour",
      { title: "Call", start: "2026-12-25T09:00:00.000Z", end: "2026-12-25T09:45:00.000Z" },
    ],
    [
      "Create an event called Call tomorrow at 9 for a quarter of an hour",
      { title: "Call", start: "2026-12-25T09:00:00.000Z", end: "2026-12-25T09:15:00.000Z" },
    ],
    [
      "Create an event called Happy hour on Friday at 5pm",
      { title: "Happy hour", start: "2026-12-25T17:00:00.000Z", end: "2026-12-25T18:00:00.000Z" },
    ],
    [
      "Create an event for early morning run on Friday at 6",
      {
        title: "Early morning run",
        start: "2026-12-25T06:00:00.000Z",
        end: "2026-12-25T07:00:00.000Z",
      },
    ],
    [
      "Create an event for lunch on 2027-01-05 at 1pm",
      { title: "Lunch", start: "2027-01-05T13:00:00.000Z", end: "2027-01-05T14:00:00.000Z" },
    ],
    [
      "Create an event for Bob's 40th on Friday at 7pm",
      { title: "Bob's 40th", start: "2026-12-25T19:00:00.000Z", end: "2026-12-25T20:00:00.000Z" },
    ],
    [
      "Create an event for New Year's Eve party on 31 December at 9pm",
      {
        title: "New Year's Eve party",
        start: "2026-12-31T21:00:00.000Z",
        end: "2026-12-31T22:00:00.000Z",
      },
    ],
    [
      "Create an event for a birthday party at 3pm",
      {
        title: "A birthday party",
        start: "2026-12-24T15:00:00.000Z",
        end: "2026-12-24T16:00:00.000Z",
      },
    ],
    [
      "Create an event for dentist on Monday 28 December at 3pm",
      { title: "Dentist", start: "2026-12-28T15:00:00.000Z", end: "2026-12-28T16:00:00.000Z" },
    ],
    [
      "Create an event for a class at 7pm on Monday until 9",
      { title: "A class", start: "2026-12-28T19:00:00.000Z", end: "2026-12-28T21:00:00.000Z" },
    ],
    [
      "Create an event for gym tomorrow at 6:40am for 2h 35m",
      { title: "Gym", start: "2026-12-25T06:40:00.000Z", end: "2026-12-25T09:15:00.000Z" },
    ],
    [
      "Create an event for gym tomorrow at 6:40am for 1 1/2 hours",
      { title: "Gym", start: "2026-12-25T06:40:00.000Z", end: "2026-12-25T08:10:00.000Z" },
    ],
    [
      "Create an event for gym tomorrow at 6:40am for 1,5 hours",
      { title: "Gym", start: "2026-12-25T06:40:00.000Z", end: "2026-12-25T08:10:00.000Z" },
    ],
    [
      "Create an event for gym tomorrow at 6:40am for an hour and a quarter",
      { title: "Gym", start: "2026-12-25T06:40:00.000Z", end: "2026-12-25T07:55:00.000Z" },
    ],
    [
      "Create an event for gym tomorrow at 6:40am for 45m",
      { title: "Gym", start: "2026-12-25T06:40:00.000Z", end: "2026-12-25T07:25:00.000Z" },
    ],
    [
      "Create an event for gym tomorrow at 6:40am for 1½ hours",
      { title: "Gym", start: "2026-12-25T06:40:00.000Z", end: "2026-12-25T08:10:00.000Z" },
    ],
    [
      "Create an event for Sunday lunch on 3 January at 1pm",
      { title: "Sunday lunch", start: "2027-01-03T13:00:00.000Z", end: "2027-01-03T14:00:00.000Z" },
    ],
    [
      "Create an event for a Christmas party tomorrow at 6pm",
      {
        title: "A Christmas party",
        start: "2026-12-25T18:00:00.000Z",
        end: "2026-12-25T19:00:00.000Z",
      },
    ],
    [
      "Create an event for a second interview on Monday at 11am",
      {
        title: "A second interview",
        start: "2026-12-28T11:00:00.000Z",
        end: "2026-12-28T12:00:00.000Z",
      },
    ],
    [
      "Create an event for hotel check in on Monday at 3pm",
      {
        title: "Hotel check in",
        start: "2026-12-28T15:00:00.000Z",
        end: "2026-12-28T16:00:00.000Z",
      },
    ],
    [
      "Create an event for a flight to Rome on Feb 14 at 18:40",
      {
        title: "A flight to Rome",
        start: "2027-02-14T18:40:00.000Z",
        end: "2027-02-14T19:40:00.000Z",
      },
    ],
  ])("is read from “%s”", (text, expected) => {
    expect(read(text)).toEqual({ kind: "event", ...expected });
  });
});

it.each([
  ["Add a task", "title"],
  ["Can you add events to my calendar?", "title"],
  ["Create an event for lunch with Bob", "date"],
  ["Create an event called Rest this week next Saturday", "date"],
  ["Add a task to water the plants every Monday", "repeats"],
  ["Add a task to buy milk tomorrow and an event for lunch on Monday", "several"],
  ["Create an event called Party tomorrow at 8pm until late", "time"],
  ["Create an event called Trip on Monday for 3 days", "days"],
  ["Create an event called Trip from Monday to Wednesday", "days"],
  ["Create an event called Call tomorrow at 3pm New York time", "time"],
  ["Create an event called Call tomorrow at 3pm EST", "time"],
  ["Create an event called Call tomorrow at 3pm for 0 minutes", "time"],
  ["Create an event called Gig tomorrow evening", "time"],
  ["Create an event called Gig on 28 March 2027 at 1:30am", "time"],
  ["Create an event for lunch on Friday or Saturday at 1pm", "days"],
  ["Add a task to call Bob between 3pm and 4pm", "time"],
  ["Schedule lunch with Bob", "date"],
  ["Create an event for the race next weekend", "days"],
  ["Create an event for the race this weekend", "days"],
  ["Create an event called Hike tomorrow at 15:00am", "time"],
  ["Create an event called Hike tomorrow at 0am", "time"],
  ["Create an event called Hike tomorrow night at 12", "time"],
  ["Create an event called Hike tomorrow from 9 to 10am New York time", "time"],
  ["Create an event called Hike tomorrow from 9am to 25", "time"],
  ["Create an event called Hike tomorrow at 9 until 25", "time"],
  ["Create an event called Hike tomorrow at 9 until 11am New York time", "time"],
  ["Create an event called Hike on 27 March 2027 from 11pm to 1:30am", "time"],
  ["Add a task to call Bob at 3pm on the 40th", "date"],
  ["Add a task to call Bob at 3pm in 2 hours", "time"],
  ["Schedule a 30 minute meeting", "date"],
  ["Create an event called Hike tomorrow morning", "time"],
  ["Create an event called Hike tomorrow, 9-10 January", "days"],
  ["Create an event for lunch on the 28th on Friday at 1pm", "days"],
  ["Create an event called Hike at 9 tomorrow until 25", "time"],
  ["Create an event called Hike at 9 tomorrow until 11am New York time", "time"],
  ["Add a task to call Bob 3 to 4pm", "time"],
  ["Add a task to call Bob 15:00 to 16:00", "time"],
  ["Create an event for dentist the day after tomorrow at 2pm", "date"],
  ["Create an event for dentist two weeks from today at 2pm", "date"],
  ["Create an event for dentist in a fortnight at 2pm", "date"],
  ["Create an event for dentist at 3pm on tommorow", "date"],
  ["Create an event for dentist wednseday at 3pm", "date"],
  ["Create an event for dentist on 28.12 at 3pm", "date"],
  ["Create an event for dentist on Valentine's Day at 3pm", "date"],
  ["Create an event for dentist last Friday at 9am", "date"],
  ["Create an event for dentist Friday week at 3pm", "date"],
  ["Create an event for dentist on Tuesday 28 December at 3pm", "date"],
  ["Create an event for the last Friday of January at 10am", "date"],
  ["Create an event for lunch next week at 2pm", "date"],
  ["Add a task to submit form by Tuesday 28 December", "date"],
  ["Create an event for dentist on Fridays at 10", "repeats"],
  ["Create an event for dentist on weekdays at 10", "repeats"],
  ["Add a task to call Bob twice a day", "repeats"],
  ["Add a task to stretch daily", "repeats"],
  ["Add a task to buy bread on 3rd and 4th January", "days"],
  // It is Thursday, and later than that.
  ["Create an event for band practice on Thursday at 7am", "date"],
  ["Create an event for coffee with Sunday Adeyemi tomorrow at 3pm", "days"],
  ["Schedule leave on 29 and 30 December", "days"],
  ["Create an event for a trip from 8 January at 10am until 11 January", "days"],
  ["Create an event called Call tomorrow at 9 for a few hours", "time"],
  ["Create a half-day meeting tomorrow at 9", "time"],
  ["Create a 30-45 minute meeting with Bob tomorrow at 9", "time"],
  ["Create an event called Call tomorrow at 3pm CET", "time"],
  ["Create an event called Call on Friday at three", "time"],
  ["Create an event called Call on Friday at three pm", "time"],
  ["Create an event called Call on Friday at half 3", "time"],
  ["Create an event called Call on Friday at 1500", "time"],
  ["Create an event called Call on Friday at 15h30", "time"],
  ["Create an event called Call on Friday around lunchtime", "time"],
  ["Create an event called Call Friday 7", "time"],
  ["Create an event called Call on Friday night at 1", "time"],
  // Two half hours and two times: which is it?
  ["Create an event called Run tomorrow for an hour at 9am for 30 minutes", "time"],
  ["Create a 30 minute event called Run tomorrow at 9am for an hour", "time"],
  ["Create an event called Run tomorrow at 9am until 10am for an hour", "time"],
  ["Create an event called Run tomorrow at 9am or 11am", "time"],
  ["Create an event called Run tomorrow until 11am", "time"],
  ["Create an event called Run tomorrow at 25:10", "time"],
  ["Create an event called Run tomorrow for an hour", "time"],
  ["Create an event called Run tomorrow at midnight", "time"],
  ["Create an event called Run on the 40th at 1pm", "date"],
  ["Create an all-day event called Run tomorrow at 9am", "time"],
])("says what is missing from “%s”", (text, missing) => {
  expect(read(text)).toBe(missing);
});
it.each([
  "What tasks do I have tomorrow?",
  "Add Bob to my contacts",
  "Add up my spending",
  "Make a list of my tasks",
  "New messages?",
  "New tasks?",
  "Schedule for tomorrow",
  "Remind me what Bob said",
  "I need to buy milk",
  "Put the bins out",
  "Put the meeting back to 3pm",
  "Add a comment to my task",
  "Add a description to my task",
  "Add the tasks from my notes",
  "Create a task list for the move",
  "Make meeting notes",
  "Make a meeting agenda for Monday",
  "Create event invitations for Friday",
  "New appointment on Friday?",
  "Schedule this week please",
  "Schedule my week",
  "Create meeting minutes",
  "Add a meeting room booking for Monday",
  "Remind me of the plan",
  "Remind me again tomorrow",
  "Add a note to my shopping list",
  "Add it to my shopping list",
  "Put the bins out and add milk to my shopping list",
  "Add dentist on Friday at 3pm and milk to my shopping list",
  "Add milk to tasks and eggs to my shopping list",
  "Add milk today or tomorrow to my shopping list",
  "Add wine for dinner at 7 to my shopping list",
  "Put milk back on my shopping list",
  "Book lunch with Bob on Tuesday at 1pm and call Amy",
  "Book lunch with Bob on Tuesday at 1 and dinner with Amy at 7",
  "Add milk to my shopping list and bread to my shopping list",
  "Add milk to my shopping list for tomorrow or Friday",
  "Add tea with lemon to the packing list",
  "Add a coffee with milk to my order for tomorrow",
  "Add sun cream to the packing list",
  "What is on my shopping list?",
  "Book a table for two on Monday at 1pm",
  "Book lunch at the harbour on Monday at 1pm",
  `Add a task to ${"dig ".repeat(200)}`,
])("leaves “%s” to the rest of what the agent can do", (text) => {
  expect(read(text)).toBeUndefined();
});
it("reads a date the same way whatever the reader's settings are", () => {
  // It would move to another day when they change.
  for (const locale of ["en-GB", "en-US"] as const) {
    setDateLocale(locale);
    try {
      expect(read("Add a task to pay rent on 1/2")).toBe("month");
      expect(read("Add a task to pay rent on 2/2")).toMatchObject({ start: "2027-02-02" });
      expect(read("Add a task to pay rent on 25/1")).toMatchObject({ start: "2027-01-25" });
      expect(read("Add a task to pay rent on 1/25")).toMatchObject({ start: "2027-01-25" });
    } finally {
      setDateLocale(undefined);
    }
  }
});
it("knows a request for the shopping list from one for a task", () => {
  expect(asksShopping("Add milk to my shopping list")).toBe(true);
  expect(asksShopping("Add a task to buy milk")).toBe(false);
});
it.each([
  ["Remind me to call mum", true],
  ["Add a reminder to call mum", true],
  ["Add a task to read the reminder leaflet", false],
  ["Add a task to remind Bob", false],
])("knows whether “%s” asks to be reminded", (text, reminder) => {
  expect(asksReminder(text)).toBe(reminder);
});

describe("a card in the conversation", () => {
  it("is read as of the day of the message, and only from one that asks", () => {
    expect(
      additionFor({
        text: "Add a task to read [Garden](https://pod.example/x) tomorrow",
        createdAt: "2026-12-01T10:00:00Z",
      }),
    ).toMatchObject({ kind: "task", start: "2026-12-02" });
    expect(additionFor({ text: "Add a task", createdAt: "2026-12-01T10:00:00Z" })).toBeUndefined();
    expect(additionFor({ text: "Hello", createdAt: "2026-12-01T10:00:00Z" })).toBeUndefined();
  });
  it.each<[string, Omit<Addition, "title">]>([
    ["Task, no date", { kind: "task" }],
    ["Task, due Fri 25 Dec", { kind: "task", start: "2026-12-25" }],
    [
      "Task, due Mon 28 Dec, 09:00, high priority",
      { kind: "task", start: "2026-12-28T09:00:00", priority: "high" },
    ],
    ["Event, Sat 26 Dec, all day", { kind: "event", start: "2026-12-26" }],
    [
      "Event, Mon 28 Dec, 13:00 to 14:00",
      { kind: "event", start: "2026-12-28T13:00:00", end: "2026-12-28T14:00:00" },
    ],
    [
      "Event, Mon 28 Dec, 22:00 to Tue 29 Dec, 01:00",
      { kind: "event", start: "2026-12-28T22:00:00", end: "2026-12-29T01:00:00" },
    ],
  ])("says %s", (detail, addition) => {
    expect(additionDetail({ title: "X", ...addition }, now.getTime())).toBe(detail);
  });
});

describe("adding a task", () => {
  const inbox = { tracker: { stateStore: "https://pod.example/tasks/inbox/" } };
  const sink = (over: Partial<AdditionSink<{ tracker: { stateStore?: string } }>> = {}) => ({
    bootstrapInbox: vi.fn(async () => inbox),
    listTasks: vi.fn(async () => [{ task: { rank: 3 } }, { task: {} }, { task: { rank: 7 } }]),
    createTask: vi.fn(async () => undefined),
    ...over,
  });
  const milk: Addition = { kind: "task", title: "Buy milk", start: "2026-12-25" };
  it("puts it last in the Inbox, at an address made from the message", async () => {
    const store = sink();
    await expect(addTask(store, milk, "turn-1", "me")).resolves.toBe("added");
    await addTask(store, milk, "turn-1", "me");
    await addTask(
      store,
      { ...milk, start: "2026-12-28T09:00:00Z", priority: "low" },
      "turn-2",
      "me",
    );
    await addTask(store, { kind: "task", title: "Rest" }, "turn-3", "me");
    const calls = vi.mocked(store.createTask).mock.calls as unknown as [unknown, object, string][];
    expect(calls.map(([, data]) => data)).toEqual([
      ...Array(2).fill({
        title: "Buy milk",
        state: "open",
        creator: "me",
        rank: 8,
        allDay: "2026-12-25",
        dueDate: new Date("2026-12-25T00:00:00"),
      }),
      {
        title: "Buy milk",
        state: "open",
        creator: "me",
        rank: 8,
        dueDate: new Date("2026-12-28T09:00:00Z"),
        priority: "low",
      },
      { title: "Rest", state: "open", creator: "me", rank: 8 },
    ]);
    const ids = calls.map(([, , id]) => id);
    expect(ids[0]).toMatch(/^agent-[0-9a-f]{32}$/);
    expect(ids[1]).toBe(ids[0]);
    expect(new Set(ids).size).toBe(3);
  });
  it("finds the one that an earlier press added, and reports any other fault", async () => {
    const failing = (error: unknown) =>
      sink({ createTask: vi.fn(async () => Promise.reject(error)) });
    await expect(addTask(failing({ status: 412 }), milk, "turn-1", "me")).resolves.toBe("existing");
    await expect(addTask(failing(new Error("offline")), milk, "turn-1", "me")).rejects.toThrow(
      "offline",
    );
    await expect(
      addTask(sink({ bootstrapInbox: async () => ({ tracker: {} }) }), milk, "turn-1", "me"),
    ).rejects.toThrow("Inbox has no stateStore.");
  });
});

it("knows a task that was added before by its address, or by its title once it has moved", async () => {
  const milk: Addition = { kind: "task", title: "Buy milk" };
  const turn = { id: "turn-1", createdAt: "2026-12-24T10:00:00Z" };
  const store = {
    bootstrapInbox: async () => ({ tracker: { stateStore: "https://pod.example/inbox/" } }),
    listTasks: async () => [],
    createTask: vi.fn(async () => undefined),
  };
  await addTask(store, milk, turn.id, "me");
  const id = (vi.mocked(store.createTask).mock.calls as unknown as string[][])[0]?.[2];
  const added = (url: string, task: { title?: string; created?: Date; dueDate?: Date }) =>
    taskAdded(
      {
        listProjects: async () => [{ tracker: {} }, { tracker: { stateStore: "x" } }],
        listTasks: async () => [{ url, task }],
      },
      milk,
      turn,
    );
  await expect(added(`https://pod.example/inbox/${id}.ttl`, { title: "Milk!" })).resolves.toBe(
    true,
  );
  const later = new Date("2026-12-24T10:05:00Z");
  const earlier = new Date("2026-12-23T10:05:00Z");
  await expect(
    added("https://pod.example/a.ttl", { title: "Buy milk", created: later }),
  ).resolves.toBe(true);
  await expect(
    added("https://pod.example/a.ttl", { title: "Buy milk", created: earlier }),
  ).resolves.toBe(false);
  // "Buy milk on Friday", asked for in another message, is another task.
  await expect(
    added("https://pod.example/a.ttl", { title: "Buy milk", created: later, dueDate: later }),
  ).resolves.toBe(false);
  await expect(added("https://pod.example/a.ttl", { title: "Buy milk" })).resolves.toBe(false);
  await expect(added("https://pod.example/a.ttl", { title: "Rest", created: later })).resolves.toBe(
    false,
  );
});

it.each([
  ["Add a task to go ", "1, "],
  ["Add a task to go ", "!! "],
  ["Add a task to go ", "1 jan, "],
  ["Create an event for x ", "and "],
  ["Create an event for x ", "for an hour "],
])("reads “%s%s…” without holding up the page", (start, part) => {
  // Each more of these used to take several times as long as the one before.
  const before = performance.now();
  read(`${start}${part.repeat(60)}x`);
  expect(performance.now() - before).toBeLessThan(2_000);
});

it("asks for the day when the message itself has no date that can be read", () => {
  expect(additionIn("Add a task to buy milk", new Date("unknown"), "Europe/London")).toBe("date");
});
