// AUTHORED-BY Claude Opus 5.6
/**
 * Questions that are easy to misread. "answers" must be a plain answer with these words in it (and
 * without those that start with "!"). "closest" must not say yes or no or pass for an answer: it
 * either finds nothing or names the words that were left out.
 */
import { describe, expect, it } from "vitest";
import { answerQuestion } from "../src/index.js";
import { options } from "./pod.js";
import { trapPod } from "./trap-pod.js";

type Trap = readonly [question: string, verdict: "answers" | "closest", ...parts: string[]];

const negation: readonly Trap[] = [
  ["Which tasks are not overdue?", "answers", "Check the ferry page", "!umbrella", "!Carol"],
  ["Which tasks aren't overdue?", "answers", "Check the ferry page", "!umbrella"],
  ["Which tasks are not done?", "answers", "still to do", "!Mend the gate"],
  ["What have I not finished?", "answers", "still to do", "!Mend the gate"],
  ["Which tasks are not assigned to Bob?", "answers", "Fix the map labels", "!Tickets"],
  ["Which tasks aren't for Bob?", "answers", "Fix the map labels", "!Tickets"],
  ["Which tasks have a due date?", "answers", "Check the ferry page", "10 tasks"],
  ["Who is not coming to Lisbon?", "closest", "“not”"],
  ["Who isn't coming to Lisbon?", "closest", "“isn't”"],
  ["How many emails are not from Bram?", "closest", "“not”"],
  ["Which emails aren't from the library?", "closest", "“aren't”"],
  ["How many notes don't mention Lisbon?", "closest", "“don't”"],
  ["Are we not going to Lisbon?", "closest", "“not”"],
  ["Isn't the launch on Thursday?", "closest", "“Isn't”"],
  ["Which emails have I not read?", "answers", "unread", "Invoice for the poster"],
  ["Which emails haven't I read?", "answers", "unread", "Invoice for the poster"],
  ["What did Bob never say?", "closest", "“never”"],
  ["Have I never paid rent?", "closest"],
  ["What is on tomorrow except the design review?", "closest", "“except”"],
  ["Which contacts have no phone number?", "answers", "Dana Finch", "!Theo"],
  ["Which events have no location?", "closest"],
  ["What do neither Bob nor Maya know?", "closest"],
  ["What can't I do tomorrow?", "closest"],
  ["Whose birthday isn't in January?", "closest", "“isn't”"],
  ["Which bookings are not flights?", "closest", "“not”"],
  ["What does Dana's email not say about the poster?", "closest", "“not say”"],
  ["What did I not buy in December?", "closest", "“not”"],
];

const conditions: readonly Trap[] = [
  ["Is my flight on time?", "closest", "“on time”", "09:30"],
  ["Is my flight delayed?", "closest"],
  ["Is my flight to Lisbon direct?", "closest"],
  ["Is the dinner still on?", "closest", "“still”", "Dinner with Maya"],
  ["Is the open day outdoors?", "closest"],
  ["Is dinner with Maya expensive?", "closest"],
  ["Is the design review the only thing tomorrow?", "closest"],
  ["Are we going to Lisbon if it rains?", "closest"],
  ["Is the launch after the open day?", "answers", "No.", "31 December", "2 January"],
  ["Is the launch before the open day?", "answers", "Yes.", "31 December", "2 January"],
  ["Is the open day after the launch?", "answers", "Yes.", "2 January"],
  ["Is the open day before Lisbon?", "answers", "Yes.", "2 January", "Friday 8"],
  ["Is the launch before Christmas?", "answers", "No.", "31 December"],
  ["Is the launch on Thursday?", "answers", "Yes.", "Thursday 31 December"],
  ["Is the launch on 31 December?", "answers", "Yes.", "31 December"],
  ["Is the open day on Sunday?", "answers", "No.", "Saturday 2 January", "!poster"],
  ["Is the open day on Saturday 2 January?", "answers", "Yes.", "Saturday 2 January"],
  ["Is the piano lesson on Monday?", "answers", "!Yes", "29 December"],
  ["Is the design review tomorrow?", "answers", "Yes.", "14:00"],
  ["Is the design review cancelled?", "closest"],
  ["Is Bob coming to the design review?", "closest", "Design review"],
  ["Does the launch clash with the open day?", "closest"],
  ["Will the launch go well?", "closest"],
  ["Is my passport valid for Lisbon?", "closest"],
  ["Is my insurance cheaper than last year?", "closest"],
];

const been: readonly Trap[] = [
  ["Have I been to Lisbon?", "answers", "!Yes", "8 January"],
  ["Have we ever been to Lisbon?", "answers", "!Yes", "8 January"],
  ["Have we ever been to Ghent?", "answers", "Yes.", "27 November", "!Not any more"],
  ["Have I been to Ghent?", "answers", "Yes.", "27 November"],
  ["Did we go to Ghent?", "answers", "Yes.", "27 November"],
  ["Did we take the train to Ghent?", "answers", "Yes.", "train", "27 November"],
  ["Are we going to Lisbon?", "answers", "Yes.", "8 January"],
  ["Are we going to Ghent?", "answers", "!Yes", "27 November"],
  ["Did I go to Lisbon?", "answers", "!Yes", "8 January"],
  ["Did I go to Paris?", "closest", "Paris"],
  ["Did we fly to Ghent?", "closest", "!You flew"],
  ["Did Bob go to Ghent?", "closest"],
  ["What was my last flight?", "answers", "nothing like that before now", "8 January", "!Yes"],
  ["When was my last piano lesson?", "answers", "22 December", "!29 December"],
  ["When did I last stay in Ghent?", "answers", "27", "November"],
  ["When is my next flight?", "answers", "8 January"],
  ["What was my previous booking?", "answers", "Ghent"],
];

const finding: readonly Trap[] = [
  ["Did Maya pay for the flights?", "closest", "!No."],
  ["Did Bob order the cake?", "closest", "!No."],
  ["Do I have any flights to Paris?", "closest", "!No."],
  ["Am I on holiday tomorrow?", "answers", "nothing like that tomorrow", "!No."],
  ["Am I on holiday on 16 February?", "answers", "Holiday", "15"],
  ["When is my holiday?", "answers", "15"],
  ["Do I have any trains in March?", "answers", "Yes.", "Inverness"],
  ["Are there any trains in April?", "answers", "nothing like that in April", "!No."],
  ["Is there a note about soup?", "answers", "soup"],
  ["Do I have a document about cats?", "closest", "!No."],
];

const messages: readonly Trap[] = [
  ["How many emails did I get today?", "answers", "one email", "Invoice"],
  ["What messages did I get yesterday?", "answers", "museum", "Two books", "!Saturday is good"],
  ["Did I get an email from Bram today?", "answers", "Invoice", "!no email"],
  ["Show me emails to Bram", "answers", "Re: Proofs", "!Invoice"],
  ["Show me emails from Bram", "answers", "Invoice", "!Re: Proofs"],
  ["How many emails did I send to Bram?", "answers", "one email", "Re: Proofs"],
  ["Which emails did I send this week?", "answers", "Re: Proofs", "!Invoice"],
  ["How many emails have I received?", "answers", "five emails", "!£"],
  ["How many emails have I sent?", "answers", "one email", "!£"],
  ["What emails have I had from Dana?", "answers", "Open day: we have a date"],
  ["Have I had anything from Dana?", "answers", "Open day: we have a date"],
  ["How many emails do I have from Dana and Bram?", "answers", "three emails", "Dana", "Bram"],
  ["Any emails from Bram or Dana?", "answers", "three emails"],
  ["What did Bob and April say?", "answers", "Labels are done", "tent"],
  ["Do I have any unread messages from Ann Marsh?", "answers", "Ann Marsh"],
  ["Any unread emails from Bram?", "answers", "Invoice", "!Proofs"],
  ["What did I write to Bram?", "answers", "please print them"],
  ["What did Bram write to me?", "answers", "invoice", "!please print them"],
  ["Did I reply to Dana?", "closest", "!Yes"],
  ["Did Bob reply?", "closest", "!Yes"],
  ["Did I tell Bram about the hedge?", "closest", "!Yes"],
  ["What did April say?", "answers", "tent"],
  ["What did April say on Saturday?", "answers", "tent"],
  ["What emails did Bram send to Dana?", "closest", "!Invoice"],
  ["Who emailed me today?", "answers", "Bram Kerst", "!Example Air"],
  ["Who messaged me yesterday?", "answers", "Bob Meadow", "library", "!Alice"],
  ["What was the last email from Bram?", "answers", "Invoice"],
  ["What was the first email from Bram?", "closest", "“first”"],
  ["Which emails have attachments?", "closest"],
];

const tasks: readonly Trap[] = [
  [
    "How many tasks did I finish this week?",
    "answers",
    "No finished tasks",
    "!are due",
    "!sync service",
  ],
  ["How many tasks did I finish this month?", "answers", "one task", "Book flights"],
  ["What tasks did Bob finish?", "answers", "Test the sync service", "!Tickets"],
  ["What has Dana finished?", "answers", "Mend the gate", "!You finished"],
  ["Which high priority tasks are done?", "answers", "Test the sync service", "!Fix the map"],
  ["Which tasks are done?", "answers", "Book flights", "Mend the gate", "!Fix the map"],
  ["Which tasks are still open?", "answers", "Fix the map labels", "!Mend the gate"],
  ["Which low priority tasks do I have?", "answers", "Tidy the photo folder", "!Fix the map"],
  ["How many tasks are left for the open day?", "answers", "Two tasks", "!insurance"],
  ["Which tasks are due tomorrow?", "answers", "Check the ferry page", "!cake"],
  ["Which tasks are due after Christmas?", "answers", "launch cake", "!ferry"],
  ["What do I need to finish before Friday?", "answers", "Check the ferry page", "!cake"],
  ["Which tasks did I finish late?", "closest", "“late”"],
  ["Which task takes the longest?", "closest"],
  ["Is the gate mended?", "answers", "Yes", "Mend the gate"],
  ["Is the cake ordered?", "answers", "Not yet", "launch cake"],
  ["Have I booked the hotel?", "answers", "Not yet", "5 January"],
  ["Did I book the flights on Monday?", "answers", "nothing like that on Monday", "17 December"],
  ["Which tasks are assigned to Bob or Dana?", "answers", "Bob Meadow or Dana Finch", "Tickets"],
  ["Which tasks did I delete?", "closest"],
];

const people: readonly Trap[] = [
  ["What is Bob Marley's phone number?", "closest", "Bob Marley", "!+1202"],
  ["What is Dana Smith's email?", "closest", "Dana Smith", "!dana.finch"],
  ["what is dana smith's email", "closest", "!dana.finch@"],
  ["What is Sam Quill's email?", "closest", "Sam Quill", "!maya.quill"],
  ["What is Alex Stone's email?", "answers", "alex.stone@", "!alex.fern"],
  ["What did Bob Marley say?", "closest", "!Labels"],
  ["When am I seeing Maya Jones?", "closest", "!19:00"],
  ["What is Bob's work phone number?", "closest", "“work”"],
  ["What is April's email address?", "answers", "april.reed@"],
  ["When is April's birthday?", "answers", "29 February 1996"],
  ["Whose birthday is in February?", "answers", "April Reed", "29 February", "!Monday 29"],
  ["What are Bob and Dana's email addresses?", "answers", "bob.meadow@", "dana.finch@"],
  ["Where does Bob live?", "closest", "Bob Meadow", "!Lisbon"],
  ["Where does Maya work?", "closest", "Maya Quill"],
  ["Who does Dana work for?", "answers", "Little Lantern garden"],
  ["Is Dana my sister?", "closest", "!Yes"],
  ["Is Bob in my contacts?", "answers", "Yes.", "Bob Meadow"],
];

const amounts: readonly Trap[] = [
  [
    "How much did I spend on anything but groceries?",
    "answers",
    "£2,404.00",
    "leaving out groceries",
    "!back",
  ],
  ["How much did I spend besides rent in December?", "answers", "£159.45"],
  ["How much did I spend in December excluding rent?", "answers", "£159.45"],
  ["How much did I spend except on yachts?", "closest"],
  ["How much did I spend on average?", "closest", "average”"],
  ["How much did I spend on groceries per week?", "closest", "“per week”"],
  ["What was my cheapest purchase?", "closest", "“cheapest”"],
  ["What did I spend after Ghent?", "answers", "£1,259.45", "!164"],
  ["How many payments have I received?", "answers", "received two payments"],
  ["How much did Maya spend?", "closest"],
  ["Did I spend more than £100 on groceries?", "closest", "!Yes"],
  ["What did I spend in April?", "closest", "April", "!tent"],
  ["When did I last pay rent?", "answers", "1 December"],
  ["How much did I spend with my card?", "closest"],
  ["How much did I spend last Christmas?", "closest", "2025"],
  ["What did I spend on 30 February?", "closest", "no such date"],
  ["Did I pay the rent?", "answers", "£1,100.00"],
];

const lengths: readonly Trap[] = [
  ["How long is the flight to Lisbon?", "answers", "two hours and 45 minutes", "!away"],
  ["How long is the night train to Inverness?", "answers", "six hours", "!night,"],
  ["How long is my holiday?", "answers", "five days"],
  ["How long until the launch?", "answers", "eight days", "31 December"],
  ["How many days to the open day?", "answers", "10 days"],
  ["How many days until Christmas?", "answers", "two days"],
  ["When does Maya's flight land?", "closest", "!11 January"],
  ["When does the flight to Lisbon land?", "answers", "12:15"],
  ["When does the night train arrive?", "answers", "Saturday 6 March", "05:30"],
  ["How far is Lisbon?", "closest"],
];

const dates: readonly Trap[] = [
  ["Am I free on Friday afternoon?", "answers", "nothing in your calendar", "!free"],
  ["Am I free on Wednesday 8 March 2028?", "answers", "epeating events", "!free"],
  ["What is on on 8 March 2028?", "answers", "epeating events"],
  ["What is on on 29 February?", "answers", "29 February 2028"],
  ["What is on on 29 February 2028?", "answers", "29 February 2028"],
  ["What did I do last Christmas?", "answers", "2025"],
  ["What am I doing this Christmas?", "answers", "Friday 25 December"],
  ["What is on on 31 April?", "closest", "no such date"],
  ["Am I free at 2pm tomorrow?", "answers", "Design review"],
  ["Am I free at 4pm tomorrow?", "answers", "nothing in your calendar", "!Design review"],
  ["What is on tomorrow after 3pm?", "answers", "!Design review"],
  ["Am I busy on Boxing Day?", "answers", "Late film"],
  ["What is on on 5 March?", "answers", "Night train"],
  ["What is on on 6 March?", "answers", "Night train"],
  ["What did I do a month ago?", "answers", "23 November"],
];

const plain: readonly Trap[] = [
  ["When is the design review?", "answers", "14:00"],
  ["When's the open day?", "answers", "2 January"],
  ["Where's the open day?", "answers", "Little Lantern garden"],
  ["Do we have a flight to Lisbon?", "answers", "Yes.", "8 January"],
  ["Is there a train to Ghent?", "answers", "!Yes", "27 November"],
  ["Please can you tell me when the launch is?", "answers", "31 December"],
  ["Do you know if I have a flight in January?", "answers", "8 January"],
  ["Which passport expires first?", "answers", "14 August 2028"],
  ["What's in my packing list for Lisbon?", "answers"],
  ["What is Theo's phone number please?", "answers", "+12025550127"],
  ["How much have I spent on groceries altogether?", "answers", "£109.45"],
  ["Which trips do I have?", "answers", "Lisbon"],
  ["What time does the design review finish?", "answers", "15:00"],
  ["Any messages from Bob?", "answers", "Labels"],
  ["What did Maya say about Lisbon?", "closest"],
];

const held: readonly Trap[] = [
  ["Did Dana say yes?", "closest", "“yes”"],
  ["What was my first payment?", "closest", "“first”"],
  ["What was the smallest payment in December?", "closest", "“smallest”"],
  ["How much more did I spend in December than November?", "closest", "“more”", "November”"],
  ["Which contacts have an email address?", "answers", "Bob Meadow", "Dana Finch", "!Priya"],
  ["How many weeks until Lisbon?", "answers", "16 days", "Friday 8 January"],
  ["When was April born?", "answers", "29 February 1996"],
  ["What is Alex's birthday?", "answers", "15 January 1988", "No birthday is saved for Alex Stone"],
  ["Is Bob Meadow busy tomorrow?", "closest", "“busy”", "Design review"],
  ["Is Maya free on Friday?", "closest", "!nothing in your calendar"],
  ["Do I have any tasks without a date?", "answers", "Sort the shed", "!cake"],
  ["Which tasks were due yesterday?", "answers", "was due yesterday", "umbrella"],
  ["Who wrote the launch plan?", "closest", "!You. "],
  ["Which notes mention soup or sunflowers?", "closest"],
  ["Do I know anyone at Northbank Studio?", "closest", "!Yes"],
  ["Does my passport expire before Lisbon?", "closest", "before Lisbon”", "14 August 2028"],
  ["What expired this month?", "answers", "expired on Tuesday 1 December"],
  ["How do I get to the open day?", "closest", "!Made soup"],
  ["Has Dana mended the gate?", "answers", "Yes", "Mend the gate"],
  ["Is the poster printed?", "answers", "Not yet", "28 December"],
  ["Is dinner at 19:00?", "answers", "Yes.", "19:00"],
  ["Is anyone other than Bob coming to the design review?", "closest", "other than"],
  ["Who else is going to Lisbon?", "closest", "“else”"],
  ["Did anyone email me today?", "answers", "Invoice"],
  ["How much did I spend on groceries and rent?", "answers", "£2,259.45", "!no spending"],
  ["How much did I spend on groceries or clothes in December?", "answers", "£159.45"],
  ["When did I pay for the shoes?", "answers", "£60.00", "!received"],
  ["When is the open day and the launch?", "closest"],
  ["open day", "answers", "“open day”", "!soup"],
  ["What's on in Lisbon?", "closest", "!Costs"],
  ["What haven't we done for Harbour Map?", "answers", "ferry page", "still to do"],
  ["Are all my tasks done?", "answers", "Not yet.", "still to do"],
  ["Which flights did I take last year?", "answers", "no flights in 2025"],
  ["Who sent me the invoice?", "answers", "Bram Kerst"],
  ["What is Bob and Dana's address?", "answers", "4 Example Lane", "No address is saved for Bob"],
  ["What did I write in my journal yesterday?", "answers", "A slower day"],
  ["What did Bob say yesterday about the museum?", "answers", "shut on Mondays"],
  ["messages from Bob to Maya", "answers", "museum", "!Labels"],
  ["Did I go to the library last week?", "answers", "Yes.", "16 December"],
  ["Which emails did I not answer?", "closest", "“not”"],
  ["Which emails did Bram send before Tuesday?", "answers", "Monday 21 December", "Proofs"],
  [
    "Which emails did Dana send before Saturday 12 December?",
    "answers",
    "no email from Dana Finch before",
  ],
  ["Who did I email this week?", "answers", "Bram Kerst"],
  ["What time is check-in?", "closest", "!09:30"],
  ["Do I have a stand-up on 8 March 2028?", "answers", "epeating events", "!Yes"],
  ["When is the piano lesson in March?", "answers", "nothing like that in March", "29 December"],
  ["When did I last see Dana?", "closest", "!blue house"],
  ["Which tasks are assigned to me?", "answers", "Fix the map labels", "!Tickets"],
  ["How much did I spend on rent a year?", "closest", "!no spending"],
  ["Anything on between 1 and 3 January?", "answers", "from Friday 1 to Sunday 3 January"],
];

const traps = {
  negation,
  conditions,
  been,
  finding,
  messages,
  tasks,
  people,
  amounts,
  lengths,
  dates,
  plain,
  held,
};

describe.each(Object.entries(traps))("%s", (_name, cases) => {
  it.each(cases)("%s", (question, verdict, ...parts) => {
    const { kind, text, unchecked, sources } = answerQuestion(question, trapPod, options);
    for (const part of parts)
      if (part.startsWith("!")) expect(text).not.toContain(part.slice(1));
      else expect(text).toContain(part);
    if (verdict === "answers") expect(unchecked).toBeUndefined();
    else {
      expect(["not-found", "excerpt"]).toContain(kind);
      expect(text).not.toMatch(/^(?:Yes|No|Not yet|Not any more)\b[.,]?/u);
    }
    for (const source of sources) expect(trapPod).toContain(source);
  });
});
