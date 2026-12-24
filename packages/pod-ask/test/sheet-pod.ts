// AUTHORED-BY Claude Opus 5.6
/** Invented spreadsheets, ticked lists and payments. Their sums are easy to check by hand. */
import type { PodItem, PodTable } from "../src/index.js";
import { make } from "./pod.js";

/** A sheet as an app gives it: its cells, and the same as text. */
export const sheet = (title: string, tables: readonly PodTable[], group?: string): PodItem =>
  make("sheet", title, {
    ...(group ? { group } : {}),
    text: tables
      .flatMap(({ name, columns, rows }) => [
        ...(name ? [name] : []),
        ...rows.map((cells) =>
          cells
            .map((cell, at) => (cell && at && columns[at] ? `${columns[at]}: ${cell}` : cell))
            .filter(Boolean)
            .join(", "),
        ),
      ])
      .join("\n"),
    tables,
  });
export const table = (columns: string, ...rows: string[]): PodTable => ({
  columns: columns.split("|"),
  rows: rows.map((row) => row.split("|")),
});
const list = (title: string, ...lines: string[]) =>
  make("note", title, {
    text: lines.map((line) => line.slice(1)).join("\n"),
    checks: lines.map((line) => ({ text: line.slice(1), done: line.startsWith("+") })),
  });

export const sheetPod: readonly PodItem[] = [
  make("contact", "Maya Quill"),
  make("contact", "Bob Meadow"),
  make("contact", "Dana Finch"),
  sheet("Shop budget", [
    {
      name: "Budget",
      ...table(
        "Part|Planned|Spent|Left",
        "Research|2,400|2,300|100",
        "Design|6,000|6,500|-500",
        "Build|9,000|7,000|2,000",
        "Total|17,400|15,800|1,600",
      ),
    },
    {
      name: "Hours",
      ...table(
        "Week|Alice|Bob",
        "Three weeks ago|20|30",
        "Two weeks ago|25|32",
        "Last week|31|28",
        "This week|12|10",
      ),
    },
  ]),
  sheet("Fair rota", [
    table(
      "Time|Job|First|Second",
      "09:00|Set up tables|Alice|Bob",
      "10:00|Gate and tea|Maya|Dana",
      "11:30|Garden walk|Dana|Gap",
      "14:00|Seed swap|Bob|",
      "15:00|Tidy up|Everyone|",
    ),
  ]),
  sheet("Stall prices", [
    table(
      "Plant|Pots|Price|Bed",
      "Tomato|24|2.50|2",
      "Basil|18|2.00|2",
      "Dahlia|12|4.50|4",
      "Sunflower|10|1.50|4",
    ),
  ]),
  sheet(
    "Places on the map",
    [
      table(
        "Number|Place|Kind|Step free|Opens|Closes",
        "1|Harbour office|Information|Yes|08:30|17:00",
        "2|West pier|Ferry|Yes|06:40|21:10",
        "3|East pier|Boats|No|Always|",
        "4|Night market|Food|Yes|18:00|02:00",
        "5|Lighthouse|View|No|10:00|16:00",
      ),
    ],
    "Harbour Map",
  ),
  sheet("Visitor counts", [
    table(
      "Day|Hour|People|Took the ferry",
      "20 November|08:00|50|16",
      "20 November|12:00|90|30",
      "21 November|08:00|70|20",
      "21 November|12:00|95|41",
      "22 November|08:00|60|18",
      "22 November|12:00|80|22",
    ),
  ]),
  sheet("Meter readings", [
    table(
      "Reading|Gas (m³)|Water (m³)",
      "First|1000|400",
      "Second|1090|406",
      "Third|1160|413",
      "Latest|1180|421",
    ),
  ]),
  sheet("Receipts", [
    table(
      "Shop|What|Amount|Claim it back",
      "Example Rail|Train tickets|228.00|No",
      "Fernway Seeds|Seeds|52.50|Garden club",
      "Print Shop|Test prints|18.50|Studio",
    ),
  ]),
  sheet("Boat trip money", [
    table(
      "What|Who paid|Amount|Alice|Bob|Maya",
      "Boat|Alice|90.00|30.00|30.00|30.00",
      "Lunch|Maya|60.00|20.00|20.00|20.00",
    ),
  ]),
  sheet("Who still pays", [
    table("Person|Paid|Still to pay", "Alice|150|-50", "Maya|60|40", "Bob|90|10"),
  ]),
  list("Packing for Lisbon", "+Find passport", "-Walking shoes", "-Light raincoat"),
  list("Packing for Ghent", "+Train tickets", "+Camera"),
  list("Fair plan", "+Ask about the long table", "-Print the poster"),
  make("note", "Old ideas list", {
    text: "Kite",
    checks: [{ text: "Kite", done: false }],
    also: { status: "archived" },
  }),
];

const paid = (title: string, date: string, value: number, group: string, currency = "GBP") =>
  make("transaction", title, { date, amount: { value, currency }, group });
const days = (from: string, values: readonly number[]) =>
  values.map((value, at) => ({
    at: new Date(Date.parse(from) + at * 86_400_000).toISOString().slice(0, 10),
    value,
  }));
/** Groceries go up from August, power goes up once, water stays the same, and wages rise. */
export const trendPod: readonly PodItem[] = [
  ...[7, 8, 9, 10, 11, 12].flatMap((month, at) => {
    const day = (date: number) =>
      `2026-${String(month).padStart(2, "0")}-${String(date).padStart(2, "0")}`;
    return [
      paid("Corner Shop", day(2), -(100 + at * 10), "Groceries"),
      paid("Big Market", day(20), -50, "Groceries"),
      paid("Bright Power", day(12), at < 3 ? -70 : -95, "Bills"),
      paid("Clear Water", day(15), -28, "Bills"),
      paid("The Studio", day(1), 2000 + at * 50, "Salary"),
      paid("Tin Roof Pizza", day(18), at % 2 ? -20 : -40, "Eating out"),
      paid("Old Savings", day(3), -200, "Transfers"),
    ];
  }),
  paid("Broadband House", "2026-11-05", -29, "Broadband"),
  paid("Broadband House", "2026-10-05", -29, "Broadband"),
  paid("Talk Mobile", "2026-11-06", -18, "Mobile"),
  paid("Talk Mobile", "2026-10-06", -18, "Mobile"),
  paid("Lisbon Tram", "2026-10-08", -5, "Travel", "EUR"),
  paid("Local Bus", "2026-11-08", -5, "Travel"),
  make("health", "Steps", {
    also: { type: "reading" },
    readings: {
      unit: "steps",
      values: [
        ...days(
          "2026-10-01",
          Array.from({ length: 50 }, () => 8000),
        ),
        ...days(
          "2026-11-23",
          Array.from({ length: 31 }, () => 6000),
        ),
      ],
    },
  }),
  make("health", "Sleep", {
    also: { type: "reading" },
    readings: {
      unit: "h",
      values: days(
        "2026-10-01",
        Array.from({ length: 84 }, () => 7),
      ),
    },
  }),
  make("contact", "Dana Finch", {
    also: { email: "dana@example.org", phone: "+44 20 7946 0100" },
  }),
  make("event", "Boat launch", {
    start: "2026-12-31T10:00:00Z",
    end: "2026-12-31T11:00:00Z",
    location: "Harbour office",
    people: ["Dana Finch"],
  }),
  make("booking", "Canal House Rooms", {
    start: "2026-12-04T15:00:00Z",
    end: "2026-12-06T11:00:00Z",
    location: "8 Example Quay, Ghent",
    people: ["Dana Finch"],
    also: { type: "stay", "booking reference": "STAY17" },
  }),
  make("event", "Book club at Alex's", {
    start: "2026-12-30T19:30:00Z",
    end: "2026-12-30T21:30:00Z",
  }),
  make("journal", "Book club", {
    date: "2026-12-17T18:30:00Z",
    text: "We argued about the ending for an hour.",
  }),
  make("media", "Seal in the harbour", {
    date: "2026-12-20T14:32:00Z",
    text: "He stayed a while.",
  }),
  make("email", "Launch", {
    from: "Dana Finch",
    date: "2026-12-21T10:00:00Z",
    text: "The data can be published every five minutes. It suits everybody here.",
  }),
];
