// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { answerQuestion, canFollow, type PodItem } from "../src/index.js";
import { options, pod } from "./pod.js";
import { movingPod, oddPod, trendPod } from "./sheet-pod.js";

type Turn = [question: string, asked: string | undefined, answer: string];
/** Conversations: each question, the whole question that it stands for, and the answer. */
const conversations: [items: readonly PodItem[], turns: Turn[]][] = [
  [
    movingPod,
    [
      [
        "How much did I spend on groceries last month?",
        undefined,
        "You spent £150.00 on groceries in November: “Corner Shop”.",
      ],
      [
        "And the month before?",
        "How much did I spend on groceries in October?",
        "You spent £200.00 on groceries in October: “Corner Shop”.",
      ],
      [
        "And the month before that?",
        "How much did I spend on groceries in September?",
        "You spent £150.00 on groceries in September: “Corner Shop”.",
      ],
      [
        "What about shoes?",
        "How much did I spend on shoes in September?",
        "Your pod shows no spending on shoes in September.",
      ],
      [
        "And in November?",
        "How much did I spend on shoes in November?",
        "You spent £90.00 on shoes in November: “Shoe Barn”.",
      ],
      [
        "Is that more than usual?",
        "Did I spend more on shoes in November than usual?",
        "Yes. You spent £90.00 on shoes in November. In October it was £30.00: £60.00 more in November.",
      ],
      ["this year?", undefined, "Your pod has nothing planned in 2026."],
      ["And 2025?", "In 2025?", "Your pod has nothing planned in 2025."],
    ],
  ],
  [
    movingPod,
    [
      [
        "How much did I spend on groceries in October 2026?",
        undefined,
        "You spent £200.00 on groceries in October: “Corner Shop”.",
      ],
      [
        "the next month",
        "How much did I spend on groceries in November?",
        "You spent £150.00 on groceries in November: “Corner Shop”.",
      ],
      [
        "and the one after",
        "How much did I spend on groceries in December?",
        "You spent £150.00 on groceries in December: “Corner Shop”. You also got £40.00 back.",
      ],
    ],
  ],
  [
    movingPod,
    [
      [
        "How many steps did I walk yesterday?",
        undefined,
        "You took 6,000 steps yesterday, Tuesday 22 December.",
      ],
      [
        "And the day before?",
        "How many steps did I walk on 21 December?",
        "You took 6,000 steps on Monday 21 December.",
      ],
      [
        "And last week?",
        "How many steps did I walk last week?",
        "You took 42,000 steps last week (Monday 14 to Sunday 20 December). That is an average of 6,000 steps a day, from seven whole days.",
      ],
      [
        "the week before",
        "How many steps did I walk from 7 December to 13 December?",
        "You took 42,000 steps Monday 7 to Sunday 13 December. That is an average of 6,000 steps a day, from seven whole days.",
      ],
    ],
  ],
  [
    movingPod,
    [
      [
        "What was my biggest payment last month?",
        undefined,
        "Your biggest payment in November was £150.00 for “Corner Shop” on Thursday 5 November.",
      ],
      [
        "And the smallest?",
        "What was my smallest payment last month?",
        "Your smallest payment in November was £90.00 for “Shoe Barn” on Saturday 7 November.",
      ],
      [
        "And in October?",
        "What was my smallest payment in October?",
        "Your smallest payment in October was £30.00 for “Shoe Barn” on Wednesday 7 October.",
      ],
    ],
  ],
  [
    movingPod,
    [
      [
        "What did I spend the most on last month?",
        undefined,
        "You spent the most on groceries in November: £150.00. Next: shoes, £90.00.",
      ],
      [
        "And in October?",
        "What did I spend the most on in October?",
        "You spent the most on groceries in October: £200.00. Next: shoes, £30.00.",
      ],
    ],
  ],
  [
    movingPod,
    [
      [
        "How much did it cost?",
        undefined,
        "I don't know what “it” is here. Ask again with its name.",
      ],
      ["thanks", undefined, "Ask a question about something in your pod."],
    ],
  ],
  [
    trendPod,
    [
      [
        "How much did I spend on groceries last month?",
        undefined,
        "You spent £190.00 on groceries in November, in two payments.",
      ],
      ["What is the weather on the moon?", undefined, "Nothing in your pod mentions “weather”."],
      [
        "And the month before?",
        "How much did I spend on groceries in October?",
        "You spent £180.00 on groceries in October, in two payments.",
      ],
    ],
  ],
  [
    pod,
    [
      [
        "When do I fly to Lisbon?",
        undefined,
        "You fly from London Heathrow to Lisbon on Friday 8 January at 09:30, arriving at 12:15, on flight EX204, booking EX4Q8R. Calendar says 09:40 for “Flight to Lisbon”, so check which is right.",
      ],
      [
        "When does it land?",
        'When does "Flight to Lisbon" land?',
        "Your flight to Lisbon arrives on Friday 8 January at 12:15.",
      ],
      ["And who is going?", undefined, "I couldn't find an answer to that in your pod."],
    ],
  ],
  [
    pod,
    [
      [
        "When is the piano lesson?",
        undefined,
        "“Piano lesson” is on Tuesday 29 December, from 17:30 to 18:15. After that it is on Tuesday 5 January.",
      ],
      [
        "Where is it?",
        'Where is "Piano lesson"?',
        "“Piano lesson” is on Tuesday 29 December, from 17:30 to 18:15, but no place is saved with it.",
      ],
      [
        "How long is it?",
        'How long is "Piano lesson"?',
        "“Piano lesson” lasts 45 minutes, on Tuesday 29 December, from 17:30 to 18:15.",
      ],
      [
        "And the design review?",
        'How long is "the design review"?',
        "“Design review” lasts one hour, tomorrow, Thursday 24 December, from 14:00 to 15:00.",
      ],
    ],
  ],
  [
    pod,
    [
      [
        "What is on tomorrow?",
        undefined,
        "You have one thing tomorrow, Thursday 24 December: “Design review” at 14:00. One task is due too: “Check the ferry page”.",
      ],
      [
        "And the day after?",
        "What is on 25 December?",
        "Your pod has nothing planned on Friday 25 December.",
      ],
      [
        "And Saturday?",
        "What is on Saturday?",
        "You have one thing on Saturday 26 December: “Late film” at 21:30.",
      ],
      [
        "And next week?",
        "What is on next week?",
        "You have five things next week (Monday 28 December to Sunday 3 January): “Office closed” (Monday 28 to Tuesday 29 December), “Piano lesson” (Tuesday, 17:30), “Launch rehearsal” (Wednesday, 15:00), “Harbour Map goes live” (Thursday, 10:00) and “Little Lantern open day” (Saturday, 10:00). One task is due too: “Order the launch cake” (Tuesday).",
      ],
      [
        "the week after",
        "What is on from 4 January to 10 January?",
        "You have five things from Monday 4 to Sunday 10 January: “Piano lesson” (Tuesday, 17:30), “Flight to Lisbon” (Friday, 09:30), “Flight to Lisbon” (Friday, 09:40), “A long weekend in Lisbon” (Friday 8 to Monday 11 January) and “Casa da Aurora (fictional)” (Friday 8 to Monday 11 January).",
      ],
    ],
  ],
  [
    pod,
    [
      ["What is Dana's email?", undefined, "Dana Finch's email address is dana.finch@example.org."],
      [
        "And Bob's?",
        "What is Bob's email?",
        "Bob Meadow's email address is bob.meadow@example.org.",
      ],
      [
        "What about his phone number?",
        "What is Bob's phone number?",
        "Bob Meadow's phone number is +12025550103.",
      ],
      [
        "When is her birthday?",
        "When is Bob Meadow's birthday?",
        "Bob Meadow is in your contacts, but no birthday is saved there.",
      ],
    ],
  ],
  [
    pod,
    [
      [
        "What did Bob say last?",
        undefined,
        "Bob Meadow wrote today, Wednesday 23 December: “Labels are done on my side.”",
      ],
      [
        "And Maya?",
        undefined,
        "Maya Quill is in your contacts. Email maya.quill@example.org. Birthday: 2 March 1991.",
      ],
    ],
  ],
  [
    pod,
    [
      [
        "Which tasks are overdue?",
        undefined,
        "Two tasks are overdue: “Give Maya her umbrella back” (due yesterday) and “Call Carol about Sunday lunch” (due today at 18:00).",
      ],
      [
        "How much did I spend on groceries last month?",
        undefined,
        "You spent £10.00 on groceries in November: “Corner Bakery”.",
      ],
    ],
  ],
  [
    oddPod,
    [
      [
        "Who is doing the church flowers on 27 December?",
        undefined,
        "“Church flowers” says for 27 December, Red: Who Dana.",
      ],
      [
        "And on 3 January?",
        "Who is doing the church flowers on 3 January?",
        "“Church flowers” says for 3 January: Who Priya.",
      ],
    ],
  ],
  [
    pod,
    [
      [
        "When is Bob's birthday?",
        undefined,
        "Bob Meadow is in your contacts, but no birthday is saved there.",
      ],
    ],
  ],
  [
    pod,
    [
      [
        "When is her birthday?",
        undefined,
        "I don't know who “her” is here. Ask again with the name.",
      ],
      ["What is his email?", undefined, "I don't know who “his” is here. Ask again with the name."],
    ],
  ],
];

describe("a question that leans on the one before it", () => {
  it.each(
    conversations.map(
      ([items, turns]) => [turns.map(([question]) => question).join(" | "), items, turns] as const,
    ),
  )("%s", (_, items, turns) => {
    let after: string | undefined;
    for (const [question, asked, text] of turns) {
      const answer = answerQuestion(question, items, { ...options, ...(after ? { after } : {}) });
      expect([question, answer.asked, answer.text]).toEqual([question, asked, text]);
      if (canFollow(answer)) after = answer.asked ?? question;
    }
  });
  it("leaves a whole question as it was asked", () => {
    const question = "Which tasks are overdue?";
    expect(answerQuestion(question, pod, { ...options, after: "What is on tomorrow?" })).toEqual(
      answerQuestion(question, pod, options),
    );
  });
  it("is not slowed down by a long run of joining words", () => {
    const start = performance.now();
    for (const word of ["and ", "what about ", "it ", "the day before "])
      answerQuestion(word.repeat(200), pod, { ...options, after: "What is on tomorrow?" });
    expect(performance.now() - start).toBeLessThan(3000);
  });
});
