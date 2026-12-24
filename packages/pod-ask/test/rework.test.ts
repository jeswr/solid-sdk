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
