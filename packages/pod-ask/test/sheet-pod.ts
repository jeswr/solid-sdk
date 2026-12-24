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

/** Tables of many shapes, each in a pod that has other things to answer from too. */
export const mixedPod: readonly PodItem[] = [
  make("contact", "Carol Reed", { also: { birthday: "1990-07-09" } }),
  make("contact", "Bob Meadow"),
  make("contact", "Dana Finch"),
  make("trip", "A long weekend in Lisbon", { start: "2027-01-08", end: "2027-01-11" }),
  make("note", "Garden", { text: "Sunflowers went along the south fence. Dahlias are in pots." }),
  paid("Old Mill", "2026-12-12", -62, "Eating out"),
  make("event", "Lunch at the Old Mill", {
    start: "2026-12-12T12:00:00Z",
    end: "2026-12-12T14:00:00Z",
  }),
  sheet("Pupil attendance", [
    table("Pupil|Present|Paid", "Ivy|Yes|No", "Max|No|Yes", "Ada|Yes|Yes"),
  ]),
  sheet("Chores", [
    table("Chore|Who|Done", "Hoover|Alice|No", "Bins|Alice|Yes", "Bath|Bob|Yes", "Windows||No"),
  ]),
  sheet("Wedding guests", [
    table(
      "Name|Coming|Table",
      "Aunt Jo|Yes|1",
      "Uncle Lee|Yes|1",
      "Bob|No|2",
      "Mina|Maybe|2",
      "Ola|Yes|3",
    ),
  ]),
  sheet("Boat trip money", [table("What|Alice|Bob", "Boat|30.00|30.00", "Lunch|20.00|15.00")]),
  sheet("Stall prices", [table("Plant|Pots|Price|Bed", "Sunflower|10|1.50|4", "Dahlia|12|4.50|4")]),
  sheet("Office rota", [table("Day|Who", "Monday|Dana", "Friday|Bob")]),
  sheet("Birthday list", [table("Name|Birthday|Present", "Carol|9 July|Book", "Bob|3 April|Kite")]),
  sheet("Water meter", [
    table(
      "Date|Reading|Cost",
      "1 December 2026|520|£120.00",
      "1 November 2026|505|£100.00",
      "1 October 2026|480|£60.00",
    ),
  ]),
  sheet("Running plan", [
    table(
      "Date|Run|Done",
      "2026-12-14|Easy run 5|Yes",
      "2026-12-20|Hills 8|Yes",
      "2026-12-28|Long run 16|",
    ),
  ]),
  sheet("Exam timetable", [
    table(
      "Date|Time|Exam",
      "2027-01-11|09:00|Maths",
      "2027-01-14|13:30|French",
      "2027-01-14|09:00|Biology",
    ),
  ]),
  sheet("Shed costs", [
    table("Item|Cost", "Wood|10", "Nails|5", "Subtotal|15", "Paint|20", "Subtotal|20", "Total|35"),
  ]),
  sheet("Foreign trip", [
    table("Payee|Amount", "Hotel|€200", "Taxi|£30", "Museum|$45", "Train|1.200,00 €"),
  ]),
  sheet("Fund returns", [table("Fund|Returns", "North|5%", "South|4%", "East|6%", "West|10%")]),
  sheet("Loan payments", [
    table(
      "Date|Amount|Balance",
      "2026-09-15|£250.00|£5,000.00",
      "2026-10-15|£250.00|£4,750.00",
      "2026-11-15|£250.00|£4,500.00",
      "2026-12-15|£250.00|£4,250.00",
    ),
  ]),
  sheet("Weekly timesheet", [
    table("Name|Hours|Mon|Tue", "Alice|23|11|12", "Dana|8|8|", "Bob|16|8|8"),
  ]),
  sheet("Holiday budget", [
    table(
      "Item|Budget|Actual",
      "Hotel|£400.00|",
      "Flights|£300.00|£320.00",
      "Food|£200.00|£150.00",
    ),
  ]),
  sheet("Tenants", [
    table("Flat|Rent|Paid until", "1A|£900.00|31 December 2026", "2A|£875.00|30 November 2026"),
  ]),
  sheet("Company accounts", [
    table(
      "Line|Q1|Q2",
      "Sales|1000|1100",
      "Subtotal income|1000|1100",
      "Rent|500|500",
      "Total|500|600",
    ),
  ]),
  make("note", "Things to book", {
    text: "Ask Dana about the ferry\nHotel",
    checks: [
      { text: "Ask Dana about the ferry", done: true },
      { text: "Hotel", done: false },
    ],
  }),
];

/** Groceries from the end of August, shoes that were sent back, and steps since the spring. */
export const movingPod: readonly PodItem[] = [
  paid("Old Gym", "2025-12-15", -30, "Fitness"),
  paid("Corner Shop", "2026-08-20", -60, "Groceries"),
  ...["09-05", "10-05", "11-05"].map((day, at) =>
    paid("Corner Shop", `2026-${day}`, [-150, -200, -150][at] as number, "Groceries"),
  ),
  paid("Corner Shop", "2026-12-05", -150, "Groceries"),
  paid("Corner Shop", "2026-12-10", 40, "Groceries"),
  paid("Shoe Barn", "2026-10-07", -30, "Shoes"),
  paid("Shoe Barn", "2026-11-07", -90, "Shoes"),
  paid("Shoe Barn", "2026-12-07", 90, "Shoes"),
  ...["09-28", "10-28", "11-28"].map((day) => paid("The Studio", `2026-${day}`, 2000, "Salary")),
  make("health", "Steps", {
    also: { type: "reading" },
    readings: {
      unit: "steps",
      daily: true,
      values: [
        ...days(
          "2026-03-01",
          Array.from({ length: 31 }, () => 10_000),
        ),
        ...days(
          "2026-08-01",
          Array.from({ length: 100 }, () => 6100),
        ),
        ...days(
          "2026-11-10",
          Array.from({ length: 43 }, () => 6000),
        ),
      ],
    },
  }),
];

/** Codes, counters, answers under another heading, rotas for days to come and timetables. */
export const oddPod: readonly PodItem[] = [
  make("contact", "Tom Reed"),
  make("contact", "Dana Finch"),
  make("email", "Send the form", { text: "Please send the form to Priya" }),
  sheet("Stock list", [table("Part|Code|Count", "Washer|AB1000|40", "Bolt|AB2000|12")]),
  sheet("Orders", [
    table("Order|Customer|Total", "1|Tom|20.00", "2|Dana|35.00", "3|Tom|25.00", "4|Priya|5.00"),
  ]),
  sheet("Trip payments", [
    table("Name|Paid|Amount", "Tom|Yes|150.00", "Dana|Yes|220.00", "Priya|No|90.00"),
  ]),
  sheet("Reading list", [
    table("Book|Rating|Pages", "Total Eclipse|5|210", "Dune|4|612", "Emma|3|474"),
  ]),
  sheet("Savings pots", [table("Pot|Balance|Goal", "Holiday|400|1000", "Car|250|900")]),
  sheet("Party replies", [table("Guest|RSVP|Adults", "Tom|Yes|2", "Dana|No|1", "Priya|Yes|1")]),
  sheet("School timetable", [
    table("Time|Mon|Tue|Wed", "09:00|Maths|Art|English", "10:00|English|Music|Maths"),
  ]),
  sheet("Tool library", [table("Tool|On loan to", "Drill|Tom", "Ladder|", "Saw|Dana")]),
  sheet("Church flowers", [
    table("Date|Who|Colour", "20 December|Tom|White", "27 December|Dana|Red", "3 January|Priya|"),
  ]),
  sheet("Freezer checks", [
    table(
      "Date|Checked by|Temperature",
      "21/12/2026|Tom|-18",
      "22/12/2026|Dana|-17",
      "23/12/2026|Priya|-19",
    ),
  ]),
  sheet("Shop shifts", [
    table("Day|Morning|Afternoon|Evening", "Monday|Tom|Dana|Priya", "Tuesday|Dana|Priya|Tom"),
  ]),
  sheet("Festival volunteers", [
    table("Volunteer|Shift|Hours", "Tom|Saturday|4", "Dana|Sunday|3", "Priya|Saturday|5"),
  ]),
  make("task", "Buy candles", { facts: [{ label: "status", value: "open" }] }),
  paid("Corner Shop", "2026-12-05", -150, "Groceries"),
];

/** Answers that are neither yes nor no, days without a year, hours past midnight and shared roles. */
export const rotaPod: readonly PodItem[] = [
  make("contact", "Tom Reed"),
  make("contact", "Dana Finch"),
  sheet("Garden party", [
    table("Guest|RSVP|Adults", "Tom|Yes|2", "Dana|Maybe|3", "Priya||1", "Omar|No|4"),
  ]),
  sheet("Sponsor money", [
    table("Name|Paid|Amount", "Tom|Yes|10.00", "Dana||25.00", "Priya|No|5.00"),
  ]),
  sheet("Flower rota", [
    table("Date|Who", "20 December|Tom", "27 December|Dana", "3 January|Tom", "10 January|Dana"),
  ]),
  sheet("Night shifts", [
    table("Nurse|Starts|Finishes", "Tom|20:00|04:00", "Dana|14:00|23:30", "Priya|06:00|14:00"),
  ]),
  sheet("Last buses", [table("Stop|Last bus", "Station|23:40", "Quay|00:10", "Market|22:50")]),
  sheet("League results", [
    table("Season|Team|Wins", "2024|Reds|12", "2024|Blues|5", "2025|Reds|9", "2025|Blues|9"),
  ]),
  sheet("Films watched", [table("Film|Year|Score", "Up|2009|7", "Alien|1979|9", "Heat|1995|8")]),
  sheet("Dog walking", [
    table("Day|Morning|Evening", "Monday|Dana|", "Wednesday|Tom|Dana", "Thursday|Priya|Tom"),
  ]),
  sheet("Minibus rota", [
    table("Date|Driver|Snacks", "5 January|Tom|Dana", "12 January|Dana|Tom", "19 January|Priya|"),
  ]),
  sheet("Hall bookings", [
    table("Time|Main hall|Small hall", "09:00|Yoga|Chess", "14:00||Yoga", "18:00|Choir|"),
  ]),
  sheet("Dinner plan", [table("Day|Dinner", "Wednesday|Curry", "Thursday|Pie", "Friday|Fish")]),
  paid("City Trains", "2025-12-08", -100, "Trains"),
  paid("City Trains", "2026-01-08", -80, "Trains"),
  paid("City Trains", "2026-12-08", -90, "Trains"),
];
