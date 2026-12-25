// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { answerBlocks } from "../../src/apps/ask/lib/answer-blocks";

it("lays out what is on this week as lists", () => {
  expect(
    answerBlocks(
      "You have 10 things this week (Monday 21 to Sunday 27 December): “Team stand-up” (Monday, 09:30), “Map check with Bob, on real phones” (Thursday, 11:30) and 8 more. Two tasks are due too: “Water the seedlings” (Thursday) and “Call Carol” (Thursday).",
    ),
  ).toEqual([
    {
      lead: "You have 10 things this week (Monday 21 to Sunday 27 December)",
      items: [
        "“Team stand-up” (Monday, 09:30)",
        "“Map check with Bob, on real phones” (Thursday, 11:30)",
        "8 more",
      ],
    },
    // Two things stay in their sentence.
    {
      text: "Two tasks are due too: “Water the seedlings” (Thursday) and “Call Carol” (Thursday).",
    },
  ]);
});
it("lays out the latest emails, and tasks in short groups", () => {
  expect(
    answerBlocks(
      "You have four unread emails. The latest are “Map; ready?” from Bram; “Cake” from Quay (a@b.example); and “Books” from Library (c@d.example). Be careful with “Prize”: it asks for a password.",
    ),
  ).toEqual([
    { text: "You have four unread emails." },
    {
      lead: "The latest are",
      items: [
        "“Map; ready?” from Bram",
        "“Cake” from Quay (a@b.example)",
        "“Books” from Library (c@d.example)",
      ],
    },
    { text: "Be careful with “Prize”: it asks for a password." },
  ]);
  expect(
    answerBlocks("Overdue: “A” (due yesterday) and “B”. Due today: “C”. Due tomorrow: “D”."),
  ).toEqual([
    { lead: "Overdue", items: ["“A” (due yesterday)", "“B”"] },
    { lead: "Due today", items: ["“C”"] },
    { lead: "Due tomorrow", items: ["“D”"] },
  ]);
});
it("leaves a sentence, and whatever is quoted, as it is", () => {
  for (const text of [
    "You fly from London Heathrow to Lisbon on Friday 8 January at 09:30.",
    "“Boiler” says: “Look at the dial. Then: “one”, “two”, “three” and “four”.”",
    "Bob wrote: “Bring bread, wine and cheese. See you there.” It is from Friday.",
    "",
    "Unbalanced ”) brackets, “and quotes",
  ])
    expect(answerBlocks(text)).toEqual(text ? [{ text }] : [{ text: "" }]);
});
it("keeps the text before and after a list", () => {
  expect(answerBlocks("Not yet. Still open: “A”, “B” and “C”. It is late. Ask again.")).toEqual([
    { text: "Not yet." },
    { lead: "Still open", items: ["“A”", "“B”", "“C”"] },
    { text: "It is late. Ask again." },
  ]);
});
it("stays quick on a very long text", () => {
  const start = performance.now();
  answerBlocks(`List: ${"“a”, ".repeat(20_000)}`);
  answerBlocks("a. A ".repeat(20_000));
  expect(performance.now() - start).toBeLessThan(1000);
});
