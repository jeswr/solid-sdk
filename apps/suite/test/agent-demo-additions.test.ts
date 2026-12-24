// AUTHORED-BY Claude Opus 5.6
/** Tasks and events that the owner asks the demo agent for: how the words are read, and what is written. */
import { describe, expect, it, vi } from "vitest";
import {
  type Addition,
  type AdditionSink,
  additionDetail,
  additionFor,
  addTask,
} from "../src/apps/agent/lib/additions";
import { additionIn } from "../src/apps/agent/lib/demo-additions";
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
    // An end that is no time of day leaves the usual hour.
    [
      "Add an event for the fair tomorrow from 9 to 26:80",
      { title: "The fair", start: "2026-12-25T09:00:00.000Z", end: "2026-12-25T10:00:00.000Z" },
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
  ])("is read from “%s”", (text, expected) => {
    expect(read(text)).toEqual({ kind: "event", ...expected });
  });
});

it.each([
  ["Add a task", "title"],
  ["Can you add events to my calendar?", "title"],
  ["Create an event for lunch with Bob", "date"],
  ["Add a task to rest this week next Saturday", "date"],
  ["Add a task to water the plants every Monday", "repeats"],
  ["Add a task to buy milk tomorrow and an event for lunch on Monday", "several"],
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
])("leaves “%s” to the rest of what the agent can do", (text) => {
  expect(read(text)).toBeUndefined();
});
it("reads a date the way the reader writes one", () => {
  expect(read("Add a task to pay rent on 1/2")).toMatchObject({ start: "2027-02-01" });
  setDateLocale("en-US");
  try {
    expect(read("Add a task to pay rent on 1/2")).toMatchObject({ start: "2027-01-02" });
  } finally {
    setDateLocale(undefined);
  }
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
