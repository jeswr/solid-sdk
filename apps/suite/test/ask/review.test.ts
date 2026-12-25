// AUTHORED-BY Claude Opus 5.6
/**
 * The 120 questions of the second product review, asked of the demo pod at 10:00 on Thursday
 * 24 December 2026. A part that starts with "!" must not be in the answer. "limit" is for an
 * answer that says what it could not do or does not know: it never says yes or no.
 */
import { answerQuestion, type PodItem } from "@jeswr/pod-ask";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { readPodItems } from "../../src/apps/ask/lib/pod-items";
import { DEMO_ROOT, DEMO_WEBID } from "../../src/lib/demo-pod/constants";
import { createDemoPod } from "../../src/lib/demo-pod/pod";
import { buildDemoStory } from "../../src/lib/demo-pod/story";
import type { PodSession } from "../../src/lib/session/pod-session";

const now = new Date("2026-12-24T10:00:00Z");
const timeZone = "Europe/London";
let items: PodItem[];
beforeAll(async () => {
  // Trips fills the demo pod when it opens, by the clock. Unset, these answers changed at midnight.
  vi.useFakeTimers({ now, toFake: ["Date"] });
  const pod = createDemoPod({ root: DEMO_ROOT, snapshot: await buildDemoStory(now.getTime()) });
  const session = {
    mode: "demo",
    webId: DEMO_WEBID,
    displayName: "Alice Wilder",
    storageUrl: DEMO_ROOT,
    fetch: pod.fetch,
  } as unknown as PodSession;
  const signal = new AbortController().signal;
  ({ items } = await readPodItems(session, { signal, onProgress: () => {}, now, timeZone }));
}, 120_000);
afterAll(() => {
  vi.useRealTimers();
});

type Case = readonly [question: string, verdict: "answers" | "limit", ...parts: string[]];
const plain: readonly Case[] = [
  ["What time is dinner tonight?", "answers", "Dinner with Maya", "from 19:00"],
  ["Where are we having dinner with Maya?", "answers", "The Blue Door, Merewick"],
  ["What have I got on Saturday?", "answers", "Planting at Little Lantern", "Renew travel"],
  ["Am I free on Sunday morning?", "answers", "nothing in your calendar on Sunday 27 December"],
  ["Am I free tomorrow afternoon?", "answers", "Not completely free", "Design review"],
  ["When's the dentist?", "answers", "Wednesday 30 December", "08:45"],
  ["What time does the book club start?", "answers", "19:30"],
  ["How long is the design review?", "answers", "one hour"],
  ["Where is the launch rehearsal?", "answers", "Northbank Studio"],
  ["What's my first meeting on Monday?", "answers", "“Team stand-up” at 09:30"],
  ["When is my next piano lesson?", "answers", "Tuesday 29 December"],
  ["How many meetings do I have next week?", "answers", "You have 10 events"],
  ["When does the Harbour Map go live?", "answers", "Thursday 31 December"],
  ["How many days until Lisbon?", "answers", "15 days away"],
  ["Where are we staying in Lisbon?", "answers", "Casa da Aurora"],
  ["What time is check-in at the flat?", "answers", "15:00 on Friday 8 January"],
  [
    "What time do I have to leave the flat in Lisbon?",
    "answers",
    "Check-out",
    "11:00 on Monday 11 January",
  ],
  ["What's my flight number home?", "answers", "EX205"],
  ["What's the booking reference for the flights?", "answers", "EX4Q8R"],
  ["Who am I going to Lisbon with?", "answers", "Maya Quill and Bob Meadow"],
  ["When did I go to Ghent?", "answers", "Friday 4 December"],
  ["Where did we stay in Ghent?", "answers", "Canal House Rooms"],
  ["What time did our train to Ghent leave?", "answers", "10:00"],
  ["What do I need to do today?", "answers", "Three tasks", "Water the seedlings"],
  ["What's due this week?", "answers", "Eight tasks"],
  ["What's overdue?", "answers", "One task", "umbrella"],
  ["What's left to do for the Harbour Map?", "answers", "Six tasks", "launch slides"],
  ["Who is doing the rota?", "answers", "Alex Fern"],
  ["Which tasks are high priority?", "answers", "Two high-priority tasks"],
  ["What is Sam supposed to do?", "answers", "Send the short announcement", "!supposed"],
  ["When do the library books have to go back?", "answers", "due tomorrow"],
  ["What flavour is the launch cake?", "limit", "“flavour”"],
  ["How many tasks have I got left?", "answers", "14 tasks"],
  ["What did I finish this month?", "answers", "four tasks", "Mend the gate"],
  ["Do I have any unread emails?", "answers", "four unread emails"],
  ["What did Bram say in his last email?", "answers", "Are we still good for the launch?"],
  ["Has Dana written to me this week?", "answers", "The lavender is ready"],
  ["What did Carol say about Sunday?", "answers", "Bring the good bread"],
  ["When did Maya last message me?", "answers", "Tarts: a shortlist"],
  ["Who hasn't replied about the rota?", "limit", "I didn't understand “replied”"],
  ["What's Bram's email?", "answers", "bram@example.org"],
  ["What's Zoe River's phone number?", "answers", "+12025550139"],
  ["Who works at Northbank Studio?", "answers", "Sam Briar"],
  ["Who is Dana?", "answers", "Runs the garden"],
  ["How much have I spent on groceries this month?", "answers", "£185.71"],
  ["How much was the flat in Lisbon?", "answers", "£330.00"],
  ["How much did the flights cost?", "answers", "£408.00"],
  ["What's my rent?", "answers", "£1,100.00"],
  ["What did I spend on coffee last month?", "answers", "£52.30"],
  ["How much money is in my savings?", "answers", "£11,500.00"],
  ["How much have I got left for eating out this month?", "answers", "£37.65 left of £140.00"],
  ["Am I over budget on travel?", "answers", "£652.00 over"],
  ["When did I last go to the Mill Road Grocer?", "answers", "yesterday, Wednesday 23 December"],
  ["What was my biggest purchase in December?", "answers", "£1,100.00"],
  ["How much do I get paid?", "answers", "£16,920.00"],
  ["When does my travel insurance run out?", "answers", "Friday 8 January"],
  ["What's my library card number?", "answers", "2901 5550 0173 64"],
  ["When does my driving licence expire?", "answers", "3 May 2033"],
  ["What's my health card number?", "answers", "DEMO 555 010 2276"],
  ["What should I pack for Lisbon?", "answers", "Good walking shoes"],
  ["What present ideas do I have for Carol?", "answers", "The blue mug", "Seeds for her balcony"],
  ["What did I write in my journal yesterday?", "answers", "The map finally looks like a map"],
  ["How do I fix the boiler?", "answers", "look at the dial first"],
  ["What was the best place for waffles in Ghent?", "answers", "The Blue Bicycle waffle bar"],
  ["How far apart should the lavender go?", "answers", "40 cm apart"],
  ["Who has my spare key?", "answers", "The spare key is with Dana"],
  ["How much was the electricity bill?", "answers", "£95.10", "Bright Energy"],
  ["What did we decide about moorings?", "answers", "One colour for moorings, or two?"],
  ["What books was I going to look for?", "answers", "The Clockwork Orchard", "harbour birds"],
  ["what tme is my fligt to lisbon", "answers", "Friday 8 January at 09:30"],
  ["whats on tmrw", "answers", "“Design review” at 14:00"],
  ["dentist", "answers", "Wednesday 30 December, 08:45"],
  ["bob phone", "answers", "+12025550103"],
  ["Who's coming to the open day?", "answers", "Dana Finch and Alex Fern"],
  ["How do I make the soup?", "answers", "Onion, carrot, celery"],
];
const traps: readonly Case[] = [
  ["Which emails haven't I answered?", "answers", "You have not written back to", "Re: Open day"],
  ["Is there anything I'm not doing on Friday?", "limit", "“not”"],
  ["Which tasks don't have a due date?", "answers", "Find a present for Carol", "!umbrella"],
  ["Who isn't going to Lisbon?", "limit", "“isn't”"],
  ["Which of my cards don't expire?", "limit", "“don't”"],
  ["What did I spend apart from rent this month?", "answers", "£1,773.09", "leaving out rent"],
  ["Did Bob not finish the labels?", "answers", "No open tasks for Bob Meadow", "!Tickets"],
  ["How many emails did I send Bram?", "answers", "You sent two emails to Bram Kerst"],
  ["How many emails has Bram sent me?", "answers", "sent you three emails"],
  [
    "Did Maya email me or did I email Maya?",
    "answers",
    "Maya Quill wrote",
    "no email from you to Maya Quill.",
  ],
  ["What did I tell Bram about the sync service?", "answers", "misses a turn"],
  ["Did I pay Maya for the flat?", "limit", "Flat (three nights): Who paid Maya"],
  ["Who paid for the flights?", "answers", "“Flights: Paid by Alice, Amount 408”"],
  ["Has Bob booked the tile museum?", "answers", "Not yet."],
  ["Has the insurance been renewed?", "answers", "Not yet."],
  ["Have I packed yet?", "answers", "Not yet. “Pack” is still open"],
  ["Did I call Carol?", "answers", "Not yet."],
  ["Is the launch cake ordered?", "answers", "Not yet."],
  ["Is the poster printed?", "answers", "Not yet."],
  ["Is the map live yet?", "answers", "Not yet. “Harbour Map goes live”"],
  ["Have I sent the slides to Bram?", "answers", "Your draft", "has not been sent", "!You wrote"],
  ["What is Bob Marsh's email?", "limit", "Bob Marsh"],
  ["When is my trip to Madrid?", "limit", "Madrid"],
  ["When is Dana's birthday?", "limit", "no birthday is saved"],
  ["How much did I spend in Paris?", "limit", "Paris"],
  ["Is the dentist on Tuesday?", "answers", "No.", "Wednesday 30 December"],
  ["Is the flight at 10:30?", "answers", "09:30", "!Yes"],
  ["Is the open day on 3 January?", "answers", "No.", "Saturday 2 January"],
  ["Did I spend more than £500 on groceries this month?", "answers", "No.", "£185.71"],
  ["Did the flights cost less than £300?", "answers", "£408.00", "more than £300.00", "!Yes"],
  ["Is the flat £400?", "answers", "£330.00", "less than £400.00", "!Yes"],
  ["Do I have more than ten tasks due this week?", "answers", "No. Eight tasks"],
  ["If I skip the dentist, am I free on Wednesday morning?", "limit", "I didn't understand “skip”"],
  ["Can I get to Carol's lunch if planting overruns?", "limit", "I didn't understand “overruns”"],
  ["Am I free before 9 on Wednesday?", "answers", "Not completely free", "“Dentist” at 08:45"],
  ["Am I busy after 3pm on Friday?", "answers", "nothing in your calendar"],
  ["Which happens first, the launch or the open day?", "answers", "goes live” is first"],
  ["What is after the dentist on Wednesday?", "answers", "“Launch rehearsal” at 15:00", "stand-up"],
  ["Do I fly to London before the open day?", "answers", "No."],
  ["Does Bob fly home with me?", "limit", "Bob Meadow is in", "doesn't say who travels with you"],
  ["Is my passport expired?", "answers", "18 September 2028", "!Yes"],
  ["Will my insurance cover the whole Lisbon trip?", "limit"],
  ["Did Sam finish the announcement?", "answers", "No finished tasks for Sam Briar"],
  ["What tasks did Maya not do?", "limit", "“not”"],
  ["How much did Bob owe me for Ghent?", "limit", "!Flights", "!Lisbon"],
];

describe.each([
  ["plain questions", plain],
  ["traps", traps],
] as const)("%s", (_name, cases) => {
  it.each(cases)("%s", (question, verdict, ...parts) => {
    const answer = answerQuestion(question, items, { now, timeZone, owner: "Alice Wilder" });
    for (const part of parts)
      if (part.startsWith("!")) expect(answer.text).not.toContain(part.slice(1));
      else expect(answer.text).toContain(part);
    if (verdict === "answers") expect(answer.unchecked).toBeUndefined();
    else expect(answer.text).not.toMatch(/^(?:Yes|No|Not yet)\b[.,]/u);
  });
});
it("asks all of them", () => expect(plain.length + traps.length).toBe(120));
