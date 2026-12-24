// AUTHORED-BY Claude Opus 5.6
/** What the last review before release found, each as it was asked. */
import { describe, expect, it } from "vitest";
import type { PodItem } from "../src/index.js";
import { make } from "./pod.js";
import { answer, contact, event, follows, from, holds, task } from "./rows.js";

const sheet = (
  title: string,
  columns: string[],
  rows: string[][],
  modified = "2026-12-01T09:00:00Z",
): PodItem => make("document", title, { modified, tables: [{ columns, rows }] });
const mail = (sender: string, title: string, text: string) =>
  from("email", sender, title, "2026-12-21T09:00:00Z", text);

describe("invoices without a number", () => {
  const columns = ["Client", "Amount", "Due", "Paid"];
  const dan = ["Dan Low", "£50.00", "2026-11-30", "Yes"];
  const later = ["Dan Low", "£50.00", "2026-12-31", "No"];
  holds(
    [
      ["Has Dan paid?", "Not all of it"],
      ["How much am I owed?", "Three invoices", "£150.00"],
    ],
    [
      sheet("Client invoices", columns, [
        dan,
        later,
        ["Eve Ray", "£50.00", "2026-12-31", "No"],
        ["Eve Ray", "£50.00", "2026-12-31", "No"],
      ]),
    ],
  );
  it("goes by the newest of two copies, and says so when neither is newer", () => {
    const old = sheet("Client invoices", columns, [later]);
    const paid = [["Dan Low", "£50.00", "2026-12-31", "Yes"]];
    const newer = sheet("Client invoices (copy)", columns, paid, "2026-12-20T09:00:00Z");
    for (const items of [
      [old, newer],
      [newer, old],
    ])
      expect(answer("Has Dan paid?", items).text).toMatch(/^Yes\./u);
    const same = sheet("Client invoices (copy)", columns, paid);
    expect(answer("Has Dan paid?", [old, same]).text).toMatch(/^I can't tell\./u);
  });
  holds(
    [["How much am I owed?", "US$120.00", "€400.00", "CHF", "!520"]],
    [
      sheet(
        "Client invoices",
        ["Client", "Amount", "Currency", "Paid"],
        [
          ["Ann", "120", "USD", "No"],
          ["Bob", "200", "EUR", "No"],
          ["Cat", "200", "EUR", "No"],
          ["Dan", "CHF 100", "", "No"],
        ],
      ),
    ],
  );
  holds(
    [
      ["Has Dan paid?", "Yes.", "!No."],
      ["Has Eve paid?", "I can't tell", "£20.00 paid"],
    ],
    [
      sheet(
        "Client invoices",
        ["Client", "Amount", "Amount paid", "Paid", "Paid date"],
        [
          ["Dan", "£50.00", "", "", "2026-12-01"],
          ["Eve", "£50.00", "£20.00", "", ""],
        ],
      ),
    ],
  );
});

describe("shifts", () => {
  const early = event("Early shift", "2026-12-30T07:00:00Z", "2026-12-30T15:00:00Z");
  holds(
    [
      ["Am I on nights next week?", "nothing that looks like that", "“Early shift”", "!Yes"],
      ["Am I on earlies next week?", "Yes.", "“Early shift”"],
      ["Am I working?", "No, your calendar has no shift today"],
      ["Am I working", "No, your calendar has no shift today"],
      ["Am I at work?", "No, your calendar has no shift today"],
      ["Am I off?", "Yes, your calendar has no shift today"],
    ],
    [early],
  );
  it("doesn't count moving a sofa as work", () => {
    const { text } = answer("What shifts do I have next week?", [
      early,
      event("Shift the sofa", "2026-12-29T10:00:00Z", "2026-12-29T11:00:00Z"),
      event("Swap shift with Jo?", "2026-12-29T12:00:00Z", "2026-12-29T12:10:00Z"),
    ]);
    expect(text).toContain("one shift");
    expect(text).not.toMatch(/sofa|Swap/u);
  });
});

describe("what is off", () => {
  const at = ["2026-12-29T10:00:00Z", "2026-12-29T11:00:00Z"] as const;
  holds(
    [
      ["Is the match cancelled?", "“Match cancelled due to frost”", "!Nothing"],
      ["Is parents evening postponed?", "“Parents evening postponed to January”", "!Nothing"],
      ["Is swimming cancelled?", "“Cancelled unless the boiler is fixed.”", "!Nothing", "!Yes"],
    ],
    [
      event("Match cancelled due to frost", ...at),
      event("Parents evening postponed to January", ...at),
      event("Swimming", ...at, { text: "Cancelled unless the boiler is fixed." }),
    ],
  );
  follows(
    [["Is swimming cancelled?", "And the MOT?", "Nothing in your pod says so", "“MOT”", "!Yes"]],
    [event("Swimming", ...at), event("MOT", "2027-01-05T09:00:00Z", "2027-01-05T10:00:00Z")],
  );
});

describe("messages", () => {
  it("stays quick on an email of one phrase again and again", () => {
    const long = "you owe ".repeat(7500);
    const items = Array.from({ length: 5 }, (_, at) => mail(`A${at} Low`, `Hello ${at}`, long));
    const start = performance.now();
    answer("Who do I owe money to?", items);
    expect(performance.now() - start).toBeLessThan(1000);
  });
  it.each([
    "Hi, this is my new phone. Please pay it to 12-34-56 today.",
    "Reply with your bank details.",
  ])("warns about: %s", (text) => {
    expect(
      answer("What did Mum say?", [mail("Mum", "New phone", text), contact("Joan Lee")]).text,
    ).toContain("Be careful");
  });
  holds(
    [["When does school finish?", "1:30pm on Friday 18 December", "!disco"]],
    [
      event("School disco", "2026-12-18T18:00:00Z", "2026-12-18T19:00:00Z"),
      mail("Mill Lane School", "End of term", "School finishes at 1:30pm on Friday 18 December."),
    ],
  );
});

describe("shopping", () => {
  const list = make("note", "Shopping", {
    checks: [
      { text: "Milk", done: true },
      { text: "Oat milk", done: false },
      { text: "Peanut butter", done: false },
    ],
  });
  holds(
    [
      ["Do I need milk?", "No. “Milk” is ticked off", "!Oat"],
      ["Do I need butter?", "“Peanut butter” is not ticked off yet", "!Yes"],
    ],
    [list],
  );
});

it("doesn't take a debate for a match", () => {
  const items = [event("Tabs vs spaces debate", "2026-12-29T10:00:00Z", "2026-12-29T11:00:00Z")];
  for (const question of ["Who are we playing next?", "Is the match still on?"])
    expect(answer(question, items).text).not.toContain("Tabs");
});
it("names the payment that is open beside the one that is done", () => {
  const { text } = answer("Have I paid Ruth?", [
    task("Pay Ruth", { done: true, date: "2026-11-20" }),
    task("Pay Ruth for December"),
  ]);
  expect(text).toContain("“Pay Ruth for December”");
});

describe("what the check of those fixes found", () => {
  const columns = ["No", "Client", "Amount", "Due", "Paid"];
  const fay = (due: string, paid: string) => [["1", "Fay", "£75.00", due, paid]];
  const later = "2026-12-20T09:00:00Z";
  holds(
    [
      ["Has Fay paid?", "Not all of it"],
      ["How much am I owed?", "One invoice", "£75.00"],
    ],
    [
      sheet("Client invoices 2025", columns, fay("2025-12-30", "No")),
      sheet("Client invoices 2026", columns, fay("2026-11-30", "Yes"), later),
    ],
  );
  holds(
    [["How much am I owed?", "Two invoices", "£150.00"]],
    [1, 2].map((week) =>
      sheet(
        `Client invoices week ${week}`,
        ["Client", "Amount", "Paid"],
        [["Fay", "£75.00", "No"]],
      ),
    ),
  );
  holds(
    [["How much am I owed?", "Two invoices", "£60.00"]],
    [
      sheet(
        "Client invoices",
        ["Description", "Client", "Amount", "Paid"],
        [
          ["1 hour lesson", "Fay", "£30.00", "No"],
          ["1 hour lesson", "Fay", "£30.00", "No"],
        ],
      ),
    ],
  );
  it.each([
    "Copy of Client invoices",
    "Client invoices final",
    "Client invoices 2026-12-10",
  ])("counts an invoice once that is also in %s", (title) => {
    const items = ["Client invoices", title].map((name) =>
      sheet(name, columns, fay("2026-11-30", "No")),
    );
    expect(answer("How much am I owed?", items).text).toContain("One invoice");
  });
  holds(
    [
      ["Has Fay paid?", "No."],
      ["How much am I owed?", "120 crowns", "US$20.00", "!140"],
    ],
    [
      sheet(
        "Client invoices",
        ["Client", "Amount", "Currency", "Paid", "Payment date"],
        [
          ["Fay", "120", "crowns", "", "2027-01-15"],
          ["Ann", "20", "usd", "", ""],
        ],
      ),
    ],
  );
  holds(
    [["How much am I owed?", "£100.00"]],
    [
      sheet(
        "Client invoices",
        ["Client", "Amount", "Amount paid", "Balance", "Paid"],
        [["Fay", "£500.00", "£400.00", "£100.00", "No"]],
      ),
    ],
  );

  holds(
    [
      ["Am I working?", "Yes.", "“Cover shift”"],
      ["Am I off on Monday?", "No."],
      ["How many hours am I working next week?", "16 hours", "!wardrobe", "!Sam"],
    ],
    [
      event("Cover shift", "2026-12-23T14:00:00Z", "2026-12-23T22:00:00Z"),
      event("Cover shift", "2026-12-28T14:00:00Z", "2026-12-28T22:00:00Z"),
      event("Early shift", "2026-12-30T07:00:00Z", "2026-12-30T15:00:00Z"),
      event("Shift wardrobe", "2026-12-29T10:00:00Z", "2026-12-29T11:00:00Z"),
      event("Email Sam re shift", "2026-12-29T12:00:00Z", "2026-12-29T13:00:00Z"),
    ],
  );

  it.each([
    "Please send the form back by 18-12-26.",
    "Pay the trip balance before 04-01-27.",
    "Write a Christmas card for a friend.",
    "You can text or write to the office for a library card.",
    "Send in £1 for the raffle, 14-12-26.",
    "Please send a card to Gran.",
  ])("takes no harm in: %s", (text) => {
    const { text: said } = answer("When does school finish?", [
      mail("Mill Primary", "Term", `School finishes at 1:30pm on Friday 18 December. ${text}`),
    ]);
    expect(said).toContain("1:30pm");
    expect(said).not.toContain("Be careful");
  });
  it.each([
    "Please transfer £500 to sort code 123456.",
    "Send £300 to 12 34 56 12345678.",
    "Message me your bank details to claim it.",
  ])("warns about: %s", (text) => {
    expect(answer("What did Mum say?", [mail("Mum", "Hi", text)]).text).toContain("Be careful");
  });

  const at = ["2026-12-27T10:00:00Z", "2026-12-27T11:00:00Z"] as const;
  const plans = [
    event("Swimming", ...at),
    event("Gate repair", ...at),
    event("Book club", "2026-12-28T10:00:00Z", "2026-12-28T11:00:00Z"),
    event("MOT", "2027-01-05T09:00:00Z", "2027-01-05T10:00:00Z"),
    event("Swimming lesson", "2026-12-24T10:00:00Z", "2026-12-24T11:00:00Z"),
  ];
  it.each([
    ["Is the gate broken?", "And the MOT?"],
    ["Is swimming full?", "And the MOT?"],
    ["Is swimming busy?", "What about the MOT?"],
  ])("%s | %s is not a yes", (before, question) => {
    expect(answer(question, plans, before).text).not.toMatch(/^Yes/u);
  });
  follows(
    [["Is my swimming lesson tomorrow?", "And book club?", "No.", "Monday 28 December"]],
    plans,
  );
  it.each([
    ["Is the match on?", "Match cancelled due to frost"],
    ["Is the picnic on?", "Picnic called off, rain"],
  ])("%s is not a yes for “%s”", (question, title) => {
    const { text } = answer(question, [event(title, ...at)]);
    expect(text).not.toMatch(/^Yes/u);
    expect(text).toMatch(/cancelled|called off/u);
  });
  holds(
    [["Who are the Colts playing?", "Colts v Dale", "!Oak", "!Buy"]],
    [
      event("Colts v Dale (meeting at 9)", ...at),
      event("Buy vs rent webinar", "2026-12-24T10:00:00Z", "2026-12-24T11:00:00Z"),
      event("Colts v Oak", "2027-01-24T10:00:00Z", "2027-01-24T11:00:00Z"),
    ],
  );
  holds(
    [["What bills are coming up?", "Renew TV licence", "!driving", "!attention"]],
    [
      task("Renew TV licence", { due: "2026-12-29" }),
      task("Renew driving licence", { due: "2026-12-29" }),
      task("Pay attention to the gas meter", { due: "2026-12-29" }),
    ],
  );
});

describe("what the last check found", () => {
  const at = ["2026-12-29T14:00:00Z", "2026-12-29T15:00:00Z"] as const;
  it.each([
    ["Match cancelled due to frost", "When is the match?"],
    ["Yoga cancelled this week", "When is yoga?"],
    ["Yoga cancelled", "When is yoga?"],
  ])("keeps the letters of “%s”", (title, question) => {
    const { text } = answer(question, [event(title, ...at)]);
    expect(text).toContain(title.split(" ")[0]);
    expect(text).toContain("ancelled");
  });
  holds(
    [
      ["Am I free on Tuesday afternoon?", "“Dentist postponed to 29 December”"],
      ["When is the dentist?", "14:00"],
      ["Is the dentist still on?", "“Dentist postponed to 29 December”", "14:00", "!Yes"],
    ],
    [event("Dentist postponed to 29 December", ...at)],
  );
  holds(
    [["Am I free on Tuesday afternoon?", "“Call bank about card cancelled by mistake”"]],
    [event("Call bank about card cancelled by mistake", ...at)],
  );
  for (const title of ["Shift at the food bank", "Call centre shift", "Shift 2"])
    holds(
      [
        ["Am I off on Tuesday?", "No.", title],
        ["How many hours am I working next week?", "nine hours"],
      ],
      [event(title, ...at), event("Early shift", "2026-12-31T07:00:00Z", "2026-12-31T15:00:00Z")],
    );

  const columns = ["No", "Client", "Amount", "Due", "Paid"];
  it.each([
    ["Client invoices v2", "", ""],
    ["Client invoices backup 10 Dec", "", ""],
    ["Client invoices (copy)", "2026-11-30", "2026-12-15"],
  ])("knows an invoice by its number in %s", (title, due, moved) => {
    const items = [
      sheet("Client invoices", columns, [["INV-1", "Fay", "£75.00", due, "No"]]),
      sheet(title, columns, [["INV-1", "Fay", "£75.00", moved, "Yes"]], "2026-12-20T09:00:00Z"),
    ];
    expect(answer("Has Fay paid?", items).text).toMatch(/^Yes\./u);
    expect(answer("How much am I owed?", items).text).toContain("Every invoice");
  });
  holds(
    [["How much am I owed?", "Two invoices", "£100.00"]],
    [
      sheet(
        "Work",
        ["Invoice", "Client", "Amount", "Paid"],
        [
          ["Lesson", "Fay", "£50.00", "No"],
          ["Lesson", "Fay", "£50.00", "No"],
        ],
      ),
    ],
  );
  const gym = [
    event("Swimming", "2026-12-28T10:00:00Z", "2026-12-28T11:00:00Z"),
    event("Gym", "2026-12-28T12:00:00Z", "2026-12-28T13:00:00Z"),
  ];
  follows(
    [
      ["Is swimming cancelled next week?", "And the gym?", "!Yes"],
      ["Is swimming cancelled on Tuesday?", "And the gym?", "!Yes"],
    ],
    gym,
  );
  holds(
    [["Who are we playing next?", "Colts v Oak"]],
    [
      event("Colts v Oak", "2026-12-27T10:00:00Z", "2026-12-27T11:00:00Z"),
      event("Lecture on nature vs nurture", "2026-12-26T10:00:00Z", "2026-12-26T11:00:00Z"),
      event("Smith v Jones meeting", "2026-12-26T10:00:00Z", "2026-12-26T11:00:00Z"),
    ],
  );
  it.each([
    ["Pay £500 into 12-34-56 12345678.", true],
    ["Send £500 to my new account 12-34-56.", true],
    ["Pay £500, sort code 12-34-56.", true],
    ["Reply with bank details to claim your refund.", true],
    ["Text me the pin.", true],
    ["Send a text to 600123 for updates.", false],
    ["Send your photo to 201226.", false],
  ])("%s", (text, warns) => {
    const { text: said } = answer("What did Mum say?", [mail("Mum", "Hi", text)]);
    expect(said.includes("Be careful")).toBe(warns);
  });
  holds(
    [
      ["When is the dentist?", "Tuesday 29 December", "14:00"],
      ["Is the match still on?", "“Colts v Dale postponed to January”", "!doesn't mark"],
    ],
    [event("Dentist not cancelled", ...at), event("Colts v Dale postponed to January", ...at)],
  );
});
