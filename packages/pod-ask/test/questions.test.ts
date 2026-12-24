// AUTHORED-BY Claude Opus 5.6
/** Realistic questions about the invented pod in pod.ts, with the whole answer that each must give. */
import { describe, expect, it } from "vitest";
import { answerQuestion } from "../src/index.js";
import { options, pod } from "./pod.js";

const cases: readonly (readonly [question: string, kind: string, text: string])[] = [
  [
    "When do we fly to Lisbon?",
    "fact",
    "You fly from London Heathrow to Lisbon on Friday 8 January at 09:30, arriving at 12:15, on flight EX204, booking EX4Q8R. Calendar says 09:40 for “Flight to Lisbon”, so check which is right.",
  ],
  [
    "when am i flying to lisbon",
    "fact",
    "You fly from London Heathrow to Lisbon on Friday 8 January at 09:30, arriving at 12:15, on flight EX204, booking EX4Q8R. Calendar says 09:40 for “Flight to Lisbon”, so check which is right.",
  ],
  [
    "What time is my flight home?",
    "fact",
    "You fly from Lisbon to London Heathrow on Monday 11 January at 17:20, arriving at 20:00, on flight EX205, booking EX9BACK.",
  ],
  [
    "When do we get back from Lisbon?",
    "fact",
    "You fly from Lisbon to London Heathrow on Monday 11 January at 17:20, arriving at 20:00, on flight EX205, booking EX9BACK.",
  ],
  [
    "What time do we land in Lisbon?",
    "fact",
    "Your flight to Lisbon arrives on Friday 8 January at 12:15.",
  ],
  [
    "How long are we in Lisbon for?",
    "fact",
    "“A long weekend in Lisbon” lasts four days and three nights, from Friday 8 to Monday 11 January.",
  ],
  [
    "How many nights were we in Ghent?",
    "fact",
    "“Canal House Rooms (fictional)” lasted three days and two nights, from Friday 27 to Sunday 29 November.",
  ],
  [
    "How long until Lisbon?",
    "fact",
    "“A long weekend in Lisbon” is 16 days away, on Friday 8 January.",
  ],
  [
    "How many days until the open day?",
    "fact",
    "“Little Lantern open day” is 10 days away, on Saturday 2 January at 10:00.",
  ],
  [
    "How long ago was Ghent?",
    "fact",
    "“Train to Ghent” was 26 days ago, on Friday 27 November at 10:00.",
  ],
  [
    "Where are we staying in Lisbon?",
    "fact",
    "You are staying at Casa da Aurora, 12 Example Square, Lisbon, from Friday 8 to Monday 11 January, booking STAY42.",
  ],
  [
    "Where did we stay in Ghent?",
    "fact",
    "You stayed at Canal House Rooms, 8 Example Quay, Ghent, from Friday 27 to Sunday 29 November, booking STAY17.",
  ],
  [
    "Where is the design review?",
    "fact",
    "“Design review” is at Northbank Studio, tomorrow, Thursday 24 December, from 14:00 to 15:00.",
  ],
  ["Where is my packing list?", "fact", "“Packing for Lisbon” is in Notes."],
  [
    "Where was I yesterday?",
    "list",
    "You were at The little blue house yesterday, Tuesday 22 December.",
  ],
  [
    "What's the address of The Blue Door?",
    "fact",
    "The place saved with “Dinner with Maya” is The Blue Door, Merewick.",
  ],
  [
    "Who is coming to the design review?",
    "fact",
    "Bob Meadow and Priya Sand. “Design review” is tomorrow, Thursday 24 December, from 14:00 to 15:00, at Northbank Studio.",
  ],
  [
    "Who is coming to Lisbon?",
    "fact",
    "Maya Quill and Bob Meadow. “Lisbon with Maya and Bob” is from Friday 8 to Monday 11 January.",
  ],
  [
    "Who is Dana?",
    "fact",
    "Dana Finch is in your contacts, with Little Lantern garden. Your note says “Runs the garden.” Email dana.finch@example.org.",
  ],
  [
    "Who is my sister?",
    "fact",
    "Carol Wilder is in your contacts. Your note says “My sister.” Email carol.wilder@example.org.",
  ],
  ["Who is Alex?", "list", "Two contacts could be “Alex”: Alex Fern and Alex Stone."],
  ["Who works at Northbank Studio?", "list", "Bob Meadow."],
  [
    "Who is getting the museum tickets?",
    "fact",
    "Bob Meadow. The task “Tickets for the tile museum” is assigned to them.",
  ],
  [
    "Who is mending the gate?",
    "fact",
    "Dana Finch. The task “Mend the gate” is done and was assigned to them.",
  ],
  [
    "What is Dana's email address?",
    "fact",
    "Dana Finch's email address is dana.finch@example.org.",
  ],
  ["What's Bob's number?", "fact", "Bob Meadow's phone number is +12025550103."],
  [
    "What's Theo's email?",
    "fact",
    "Theo Sage has two email addresses: theo@example.org and t.sage@example.org.",
  ],
  [
    "How do I get hold of Theo?",
    "fact",
    "Theo Sage: email theo@example.org and t.sage@example.org, phone +12025550127.",
  ],
  ["How do I contact Priya?", "fact", "Priya Sand is in your contacts, with no way to reach them."],
  [
    "What is Alex's email?",
    "list",
    "Two contacts could be “Alex”. Alex Fern's email address is alex.fern@example.org. Alex Stone's email address is alex.stone@example.org.",
  ],
  ["Where does Dana live?", "fact", "Dana Finch's address is 4 Example Lane, Merewick."],
  ["Where does Bob work?", "fact", "Bob Meadow is with Northbank Studio."],
  ["When is Maya's birthday?", "fact", "Maya Quill's birthday is 2 March 1991."],
  ["Whose birthday is in January?", "list", "Alex Fern's birthday is on Friday 15 January."],
  [
    "When is Bob's birthday?",
    "not-found",
    "Bob Meadow is in your contacts, but no birthday is saved there.",
  ],
  [
    "What should I buy Maya for her birthday?",
    "not-found",
    "Your pod has no present ideas for Maya Quill.",
  ],
  [
    "What is my booking reference for Lisbon?",
    "fact",
    "Your booking reference for the flight to Lisbon is EX4Q8R. For “Casa da Aurora (fictional)” it is STAY42. For the flight to London Heathrow it is EX9BACK.",
  ],
  [
    "What's the booking reference for the flight to Lisbon?",
    "fact",
    "Your booking reference for the flight to Lisbon is EX4Q8R. For the flight to London Heathrow it is EX9BACK.",
  ],
  [
    "Flight number for Lisbon?",
    "fact",
    "Your flight number for the flight to Lisbon is EX204. For the flight to London Heathrow it is EX205.",
  ],
  ["When does my passport expire?", "fact", "“Alice's passport” expires on Monday 14 August 2028."],
  [
    "Is my travel insurance still valid?",
    "fact",
    "Yes. “Travel insurance” expires on Friday 8 January, in 16 days. That is before the end of “A long weekend in Lisbon”, from Friday 8 to Monday 11 January.",
  ],
  ["Is my library card still valid?", "fact", "No. “Library card” expired on Tuesday 1 December."],
  ["What expires in January?", "list", "“Travel insurance” expires on Friday 8 January."],
  ["Do I need to renew anything soon?", "list", "“Travel insurance” expires on Friday 8 January."],
  ["Who issued my passport?", "fact", "“Alice's passport” was issued by Example Passport Office."],
  ["What's my passport number?", "fact", "The number of “Alice's passport” is DEMO-P000042."],
  [
    "Which tasks are overdue?",
    "list",
    "Two tasks are overdue: “Give Maya her umbrella back” (due yesterday) and “Call Carol about Sunday lunch” (due today at 18:00).",
  ],
  [
    "What do I need to do this week?",
    "list",
    "Four tasks are due this week (Monday 21 to Sunday 27 December): “Give Maya her umbrella back” (due yesterday), “Fix the map labels” (due today), “Call Carol about Sunday lunch” (due today at 18:00) and “Check the ferry page” (due tomorrow).",
  ],
  [
    "What do I still need to do for Harbour Map?",
    "list",
    "Three tasks about “Harbour Map” are still to do: “Fix the map labels” (due today), “Check the ferry page” (due tomorrow) and “Order the launch cake” (due Tuesday 29 December).",
  ],
  [
    "What are my high priority tasks?",
    "list",
    "One high-priority task is still to do: “Fix the map labels” (due today).",
  ],
  ["Which tasks have no due date?", "list", "One task is still to do: “Sort the shed”."],
  [
    "Which tasks are assigned to Bob?",
    "list",
    "One task for Bob Meadow is still to do: “Tickets for the tile museum” (due Friday 1 January).",
  ],
  [
    "What have I finished this month?",
    "list",
    "You finished one task in December: “Book flights” (on Thursday 17 December).",
  ],
  [
    "How many tasks do I have left?",
    "total",
    "Six tasks are still to do: “Give Maya her umbrella back” (due yesterday), “Fix the map labels” (due today), “Call Carol about Sunday lunch” (due today at 18:00), “Check the ferry page” (due tomorrow), “Order the launch cake” (due Tuesday 29 December) and “Sort the shed”.",
  ],
  [
    "Have I booked the flights?",
    "fact",
    "Yes. You fly from London Heathrow to Lisbon on Friday 8 January at 09:30, arriving at 12:15, on flight EX204, booking EX4Q8R.",
  ],
  [
    "Have I called Carol?",
    "fact",
    "Not yet. “Call Carol about Sunday lunch” is still open and is due today at 18:00.",
  ],
  [
    "What's on today?",
    "list",
    "You have one thing today, Wednesday 23 December: “Dinner with Maya” at 19:00. Two tasks are due too: “Fix the map labels” and “Call Carol about Sunday lunch” at 18:00.",
  ],
  [
    "What am I doing tomorrow?",
    "list",
    "You have one thing tomorrow, Thursday 24 December: “Design review” at 14:00. One task is due too: “Check the ferry page”.",
  ],
  [
    "What's on this weekend?",
    "list",
    "You have one thing this weekend (Saturday 26 to Sunday 27 December): “Late film” (Saturday, 21:30).",
  ],
  ["Am I free on Friday?", "not-found", "You have nothing in your calendar on Friday 25 December."],
  [
    "Am I free tomorrow afternoon?",
    "list",
    "Not completely free: you have one thing tomorrow afternoon: “Design review” at 14:00.",
  ],
  [
    "What did I do on 28 November?",
    "list",
    "You had one thing on Saturday 28 November: “Canal House Rooms (fictional)” (Friday 27 to Sunday 29 November). Your journal has “Castle, then waffles”.",
  ],
  [
    "What happened yesterday?",
    "list",
    "You had one thing yesterday, Tuesday 22 December: “Piano lesson” at 17:30. You were at The little blue house. Your journal has “A slower day”.",
  ],
  [
    "Do I have any meetings tomorrow?",
    "list",
    "You have one event tomorrow, Thursday 24 December: “Design review” at 14:00.",
  ],
  [
    "What's next?",
    "fact",
    "“Dinner with Maya” is today, Wednesday 23 December, from 19:00 to 21:00, at The Blue Door, Merewick. After that: “Design review” (Thursday 24 December, 14:00).",
  ],
  [
    "When is my next piano lesson?",
    "fact",
    "“Piano lesson” is on Tuesday 29 December, from 17:30 to 18:15.",
  ],
  [
    "When am I seeing Maya?",
    "fact",
    "“Dinner with Maya” is today, Wednesday 23 December, from 19:00 to 21:00, at The Blue Door, Merewick.",
  ],
  [
    "What do I need to do before the launch?",
    "list",
    "Five tasks are due before “Harbour Map goes live” (Thursday 31 December): “Give Maya her umbrella back” (due yesterday), “Fix the map labels” (due today), “Call Carol about Sunday lunch” (due today at 18:00), “Check the ferry page” (due tomorrow) and “Order the launch cake” (due Tuesday 29 December).",
  ],
  [
    "What is on after the open day?",
    "list",
    "You have six things after “Little Lantern open day” (Saturday 2 January): “Piano lesson” (Tuesday 5 January, 17:30), “Flight to Lisbon” (Friday 8 January, 09:30), “Flight to Lisbon” (Friday 8 January, 09:40), “A long weekend in Lisbon” (Friday 8 to Monday 11 January), “Casa da Aurora (fictional)” (Friday 8 to Monday 11 January) and “Flight to London Heathrow” (Monday 11 January, 17:20).",
  ],
  [
    "How much did I spend on groceries this month?",
    "total",
    "You spent £99.45 on groceries in December, in two payments.",
  ],
  [
    "How much have I spent on food shopping in December?",
    "total",
    "You spent £99.45 on groceries in December, in two payments.",
  ],
  [
    "How much did I spend in November?",
    "total",
    "You spent £1,254.00 and €12.50 in November, in five payments.",
  ],
  [
    "How much did I spend at Green Lane Market?",
    "total",
    "You spent £99.45 on “Green Lane Market” since Friday 4 December, in two payments.",
  ],
  [
    "How many payments did I make in December?",
    "total",
    "You made four payments in December, £1,259.45 in all.",
  ],
  [
    "What did I spend the most on in December?",
    "total",
    "You spent the most on rent in December: £1,100.00. Next: groceries, £99.45 and clothes, £60.00.",
  ],
  [
    "What was my biggest payment?",
    "fact",
    "Your biggest payment was £1,100.00 for “Willow Court · Rent” on Tuesday 1 December and €12.50 for “Waffle bar, Ghent” on Saturday 28 November.",
  ],
  [
    "How much did I earn in December?",
    "total",
    "You received £3,200.00 in December: “Northbank Studio · Salary”. That leaves out £25.00 that looks like gifts or refunds: “Shoe shop refund”.",
  ],
  [
    "How much is my rent?",
    "fact",
    "Your last payment for “rent” was £1,100.00 on Tuesday 1 December.",
  ],
  [
    "How much did I spend on clothes?",
    "total",
    "You spent £60.00 on clothes on Thursday 10 December: “Shoe shop”. You also got £25.00 back.",
  ],
  [
    "How much was the hotel in Ghent?",
    "fact",
    "Your last payment for “hotel Ghent” was £164.00 on Friday 27 November.",
  ],
  ["How much did the flights cost?", "excerpt", "“Booking confirmed” says “Total paid: £408.00”"],
  [
    "How much is left in my groceries budget?",
    "fact",
    "“Groceries budget” has £180.55 left of £280.00.",
  ],
  ["Am I over my travel budget?", "fact", "“Travel budget” is £138.00 over the £600.00 planned."],
  [
    "What is my bank balance?",
    "list",
    "“Current account” has £5,004.15 and “Savings” has £9,250.00.",
  ],
  ["How much is in my current account?", "fact", "“Current account” has £5,004.15."],
  [
    "What did Bob say about the labels?",
    "fact",
    "Bob Meadow wrote today, Wednesday 23 December: “Labels are done on my side.”",
  ],
  [
    "What did Bob say last?",
    "fact",
    "Bob Meadow wrote today, Wednesday 23 December: “Labels are done on my side.”",
  ],
  [
    "What did I tell Bob?",
    "fact",
    "You wrote in “Lisbon weekend” yesterday, Tuesday 22 December: “Saturday is good. I have added it to the list.”",
  ],
  [
    "What did Bob and I agree about Saturday?",
    "list",
    "You wrote in “Lisbon weekend” yesterday, Tuesday 22 December: “Saturday is good. I have added it to the list.” Bob Meadow wrote in “Lisbon weekend” yesterday, Tuesday 22 December: “The museum is shut on Mondays, so let us go on Saturday.”",
  ],
  [
    "Did Dana email me about the poster?",
    "fact",
    "Dana Finch wrote in “Open day: we have a date” on Wednesday 16 December: “It is settled: Saturday 2 January. Are you still happy to do the poster?”",
  ],
  [
    "Any unread emails?",
    "list",
    "You have two unread emails. They are “Two books due back” from Merewick library; and “Booking confirmed” from Example Air.",
  ],
  [
    "How many emails are from the library?",
    "total",
    "Merewick library sent you one email. It is “Two books due back”.",
  ],
  [
    "How many contacts do I have?",
    "total",
    "You have eight contacts: Alex Fern, Alex Stone, Bob Meadow, Carol Wilder, Dana Finch and 3 more.",
  ],
  ["Which notes mention Lisbon?", "list", "One note mentions “Lisbon”: “Packing for Lisbon”."],
  ["Do I have any recipes?", "not-found", "I found no recipes in your pod."],
  [
    "soup recipe",
    "excerpt",
    "“Weekday soup” says: “Onion, carrot, celery, a tin of beans.” One other thing mentions “soup”.",
  ],
  [
    "What is in the packing list?",
    "excerpt",
    "“Packing for Lisbon” says: “We leave on Friday. Find passport. Light raincoat”",
  ],
  [
    "Tell me about Ghent",
    "list",
    "Six things mention “Ghent”: two payments, two bookings, one photo, video or song and one journal entry.",
  ],
  [
    "Tell me about the passport",
    "fact",
    "“Alice's passport” in Wallet: number DEMO-P000042, expires Monday 14 August 2028 and issued by Example Passport Office.",
  ],
  [
    "Lisbon",
    "list",
    "11 things mention “Lisbon”: three bookings, two events, two messages, one trip, one note, one spreadsheet and one task. Coming up: “Flight to Lisbon” (Friday 8 January, 09:30).",
  ],
  [
    "Who has the spare key?",
    "excerpt",
    "“The little blue house” says: “Home. The spare key is with Dana.”",
  ],
  [
    "Is Bob allergic to anything?",
    "excerpt",
    "“Order the launch cake” says: “Lemon. Bob is allergic to nuts.”",
  ],
  [
    "Where did I plant the sunflowers?",
    "excerpt",
    "“Garden: which seeds went where” says: “Sunflowers went along the south fence. Tomatoes are by the compost.”",
  ],
  [
    "How much does Maya owe?",
    "excerpt",
    "“Lisbon costs” says, under “Who owes what”: “Maya: Paid 13.5, Still to pay 245”.",
  ],
  ["What did Zed say?", "not-found", "Nothing in your pod mentions “Zed”."],
  ["What is Zed's email address?", "not-found", "Nothing in your pod mentions “Zed”."],
  ["When do I fly to Paris?", "not-found", "Nothing in your pod mentions “Paris”."],
  [
    "What is the capital of France?",
    "not-found",
    "I can't tell: I only answer from what is in your pod, and I don't look things up online.",
  ],
  ["What day is Christmas?", "fact", "That is Friday 25 December."],
  ["What's the date today?", "fact", "Today is Wednesday 23 December."],
  ["wen is the dentst", "not-found", "Nothing in your pod mentions “dentst”."],
  [
    "When do we fly to Lisbn?",
    "fact",
    "You fly from London Heathrow to Lisbon on Friday 8 January at 09:30, arriving at 12:15, on flight EX204, booking EX4Q8R. Calendar says 09:40 for “Flight to Lisbon”, so check which is right.",
  ],
  [
    "What are my plans for the next few days?",
    "list",
    "You have three things from today to Sunday 27 December: “Dinner with Maya” (Wednesday, 19:00), “Design review” (Thursday, 14:00) and “Late film” (Saturday, 21:30). Three tasks are due too: “Fix the map labels” (Wednesday), “Call Carol about Sunday lunch” (Wednesday) and “Check the ferry page” (Thursday).",
  ],
  [
    "What did I spend between 1 and 10 December?",
    "total",
    "You spent £1,212.10 from Tuesday 1 to Thursday 10 December, in three payments.",
  ],
  [
    "What have I spent since 5 December?",
    "total",
    "You spent £107.35 since Saturday 5 December, in two payments.",
  ],
  ["???", "not-found", "Ask a question about something in your pod."],
  ["asdfgh qwerty", "not-found", "Nothing in your pod mentions “asdfgh”."],
  [
    "When do we fly to Lisbon again?",
    "fact",
    "You fly from London Heathrow to Lisbon on Friday 8 January at 09:30, arriving at 12:15, on flight EX204, booking EX4Q8R. Calendar says 09:40 for “Flight to Lisbon”, so check which is right.",
  ],
  ["When do I see Danae?", "not-found", "Nothing in your pod mentions “Danae”."],
  [
    "What's planned with Maya?",
    "fact",
    "“Dinner with Maya” is today, Wednesday 23 December, from 19:00 to 21:00, at The Blue Door, Merewick. After that: “Lisbon with Maya and Bob” (Friday 8 to Monday 11 January).",
  ],
  ["What did Maya say?", "not-found", "Your pod has no message from Maya Quill."],
  ["What is Quill's email?", "fact", "Maya Quill's email address is maya.quill@example.org."],
  [
    "Which flights do I have in January?",
    "list",
    "You have two flights in January 2027: “Flight to Lisbon” (Friday 8 January, 09:30) and “Flight to London Heathrow” (Monday 11 January, 17:20).",
  ],
  [
    "Is there anything on tonight?",
    "list",
    "You have one thing this evening: “Dinner with Maya” at 19:00. One task is due too: “Call Carol about Sunday lunch” at 18:00.",
  ],
  [
    "What's on on 29 December?",
    "list",
    "You have two things on Tuesday 29 December: “Office closed” (Monday 28 to Tuesday 29 December) and “Piano lesson” at 17:30. One task is due too: “Order the launch cake”.",
  ],
  ["When does the late film end?", "fact", "“Late film” ends on Saturday 26 December at midnight."],
  [
    "When is the office closed?",
    "fact",
    "“Office closed” is from Monday 28 to Tuesday 29 December.",
  ],
  ["What's overdue for Harbour Map?", "not-found", "No tasks about “Harbour Map” are overdue."],
  ["Are any tasks for Bob overdue?", "not-found", "No tasks for Bob Meadow are overdue."],
];

describe("answerQuestion", () => {
  it.each(cases)("%s", (question, kind, text) => {
    const answer = answerQuestion(question, pod, options);
    expect([answer.kind, answer.text]).toEqual([kind, text]);
    // What is stated has a source, and nothing is a source that is not in the pod.
    if (kind !== "not-found" && answer.understood !== "The date")
      expect(answer.sources.length).toBeGreaterThan(0);
    for (const source of answer.sources) expect(pod).toContain(source);
  });
});
