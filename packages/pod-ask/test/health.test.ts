// AUTHORED-BY Claude Opus 5.6
/** Every answer about what Health has, word for word: a wrong one here could be about somebody's medicine. */
import { describe, expect, it } from "vitest";
import { answerQuestion, type PodItem, wordsLocale } from "../src/index.js";
import { healthPod, medications, series } from "./health-pod.js";
import { make, options, pod } from "./pod.js";

const ask = (question: string, items: readonly PodItem[] = healthPod, locale?: string) =>
  answerQuestion(question, items, { ...options, ...(locale ? { locale } : {}) });
const answers = (rows: readonly (readonly [question: string, text: string])[]) =>
  it.each(rows)("%s", (question, text) => {
    const answer = ask(question);
    expect(answer.text).toBe(text);
    expect(answer.unchecked).toBeUndefined();
  });
describe("medications", () => {
  answers([
    [
      "What medication do I take?",
      "Health has four current medications: Iron, 1 tablet, every day at 08:00 and 20:00; Vitamin D, 2 drops, every day at 08:00; Vitamin B12, every Sunday at 09:30; Loratadine, 10 mg, as needed.",
    ],
    [
      "What tablets do I take in the morning?",
      "Health has three current medications due then: Iron, 1 tablet, every day at 08:00 and 20:00; Vitamin D, 2 drops, every day at 08:00; Vitamin B12, every Sunday at 09:30.",
    ],
    [
      "What do I take before bed?",
      "Health has Iron: 1 tablet, every day at 08:00 and 20:00. Your note: “With orange juice.”",
    ],
    ["What do I take in the afternoon?", "Health has no medication due at that time of day."],
    ["Do I take iron at lunch?", "Health has no dose of Iron due at that time of day."],
    [
      "When do I take my iron?",
      "Health has Iron: 1 tablet, every day at 08:00 and 20:00. Your note: “With orange juice.”",
    ],
    [
      "What dose of loratadine do I take?",
      "Health has Loratadine: 10 mg, as needed. Your note: “For hay fever.”",
    ],
    [
      "What do I take for hay fever?",
      "Health has Loratadine: 10 mg, as needed. Your note: “For hay fever.”",
    ],
    [
      "Do I still take amoxicillin?",
      "You took Amoxicillin until Thursday 8 October: 1 capsule, every day at 09:00.",
    ],
    [
      "Do I take aspirin?",
      "Health has no medication called “aspirin”. It has Iron, Vitamin D, Vitamin B12, Loratadine and Amoxicillin.",
    ],
    ["Do I take any strong aspirin?", "Nothing in your pod mentions “strong”."],
    ["Do I take the train?", "I couldn't find an answer to that in your pod."],
    ["Have I taken my iron today?", "Marked as taken today, Wednesday 23 December: Iron at 08:02."],
    [
      "Have I taken my tablets today?",
      "Marked as taken today, Wednesday 23 December: Iron at 08:02. Health has no dose of Vitamin D marked for then.",
    ],
    [
      "Did I take my tablets yesterday?",
      "Marked as taken yesterday, Tuesday 22 December: Iron at 08:10. Marked as skipped: Iron at 20:15. Health has no dose of Vitamin D marked for then.",
    ],
    [
      "Did I skip my iron yesterday?",
      "Marked as taken yesterday, Tuesday 22 December: Iron at 08:10. Marked as skipped: Iron at 20:15.",
    ],
    [
      "Did I take loratadine today?",
      "Health has no dose of Loratadine marked today, Wednesday 23 December.",
    ],
    [
      "Did I take any tablets on 3 November?",
      "Health has no dose of Vitamin D marked on Tuesday 3 November.",
    ],
    [
      "Did I take my iron this week?",
      "Marked as taken this week (Monday 21 to Sunday 27 December): Iron today, Wednesday 23 December at 08:02, Iron yesterday, Tuesday 22 December at 08:10, Iron on Monday 21 December at 20:05 and Iron on Monday 21 December at 08:05. Marked as skipped: Iron yesterday, Tuesday 22 December at 20:15.",
    ],
    [
      "Did I miss any doses this week?",
      "Not every daily dose is marked in Health this week (Monday 21 to Sunday 27 December): Vitamin D on Monday 21 December and Tuesday 22 December. Marked as skipped: Iron yesterday, Tuesday 22 December at 20:15.",
    ],
    [
      "Did I miss any iron last week?",
      "Not every daily dose is marked in Health last week (Monday 14 to Sunday 20 December): Iron on Monday 14 December, Tuesday 15 December, Wednesday 16 December and Thursday 17 December.",
    ],
    [
      "Did I miss any vitamin D this month?",
      "Not every daily dose is marked in Health in December: Vitamin D on Tuesday 1 December, Wednesday 2 December, Thursday 3 December, Friday 4 December, Saturday 5 December, Sunday 6 December, Monday 7 December and 15 more.",
    ],
    [
      "Did I miss a dose of loratadine this week?",
      "Loratadine is not for every day, so Health can't say that a dose was missed.",
    ],
    ["How often did I take loratadine?", "Loratadine is marked as taken once."],
    [
      "When did I last take loratadine?",
      "You last marked Loratadine as taken on Wednesday 16 December at 10:20.",
    ],
    ["When did I last take vitamin D?", "Health has no dose of Vitamin D marked as taken."],
    [
      "When did I last take my iron yesterday?",
      "You last marked Iron as taken yesterday, Tuesday 22 December at 08:10.",
    ],
    ["When did I start taking iron?", "You started Iron on Tuesday 1 December."],
    ["When did I stop taking amoxicillin?", "You stopped Amoxicillin on Thursday 8 October."],
    ["When did I stop taking iron?", "Health has no end date for Iron."],
    [
      "When did I start my tablets?",
      "You started Iron on Tuesday 1 December. You started Vitamin D on Sunday 1 November.",
    ],
    [
      "What's my next dose?",
      "Your next dose is Iron (1 tablet), today, Wednesday 23 December at 20:00.",
    ],
    [
      "Which tablets are due today?",
      "Your next dose is Iron (1 tablet), today, Wednesday 23 December at 20:00.",
    ],
    ["What medicine did Bob mention?", "Nothing in your pod mentions “Bob”."],
    ["Which tablets are for the moon?", "Nothing in your pod mentions “moon”."],
    [
      "How many steps did I take this week?",
      "You took 16,500 steps this week (Monday 21 to Sunday 27 December). That is an average of 7,500 steps a day, from two whole days.",
    ],
    [
      "How many times did I take my iron last week?",
      "Iron is marked as taken six times last week (Monday 14 to Sunday 20 December).",
    ],
    [
      "How often do I take iron?",
      "Health has Iron: 1 tablet, every day at 08:00 and 20:00. Your note: “With orange juice.”",
    ],
    ["How many tablets have I taken?", "“Loratadine” says: “For hay fever.”"],
    [
      "Am I on aspirin?",
      "Health has no medication called “aspirin”. It has Iron, Vitamin D, Vitamin B12, Loratadine and Amoxicillin.",
    ],
    [
      "When did I take my tablets last?",
      "You last marked Iron as taken today, Wednesday 23 December at 08:02.",
    ],
    ["What dose of vitamin D do I take?", "Health has Vitamin D: 2 drops, every day at 08:00."],
    [
      "Did I take my vitamin B12 on Sunday?",
      "Health has no dose of Vitamin B12 marked on Sunday 20 December.",
    ],
  ]);
});
describe("conditions", () => {
  answers([
    [
      "What conditions do I have?",
      "Health has three conditions: Low iron (31 October), Hay fever (14 May 2016) and Migraine.",
    ],
    ["Do I have hay fever?", "Health has Hay fever, dated 14 May 2016."],
    ["Do I have migraine?", "Health has Migraine, with no date."],
    [
      "How long have I had low iron?",
      "Health has Low iron, dated 31 October. Your note: “Test again in the spring.”",
    ],
    [
      "When was I diagnosed with low iron?",
      "Health has Low iron, dated 31 October. Your note: “Test again in the spring.”",
    ],
    [
      "Am I allergic to anything?",
      "Health has no list of allergies. The conditions in it are Low iron, Hay fever and Migraine.",
    ],
    ["Do I have diabetes?", "Nothing in your pod mentions “diabetes”."],
    ["Do I have hay?", "“Hay fever” is the closest match."],
    ["What are the weather conditions?", "Nothing in your pod mentions “weather”."],
  ]);
});
describe("immunisations", () => {
  answers([
    [
      "What vaccinations have I had?",
      "Health has three immunisations: Flu, Monday 12 October; Hepatitis A, Thursday 8 February 2024; Typhoid.",
    ],
    ["When did I have my flu jab?", "Health has Flu, Monday 12 October."],
    ["When was my last jab?", "The latest in Health is Flu, Monday 12 October."],
    ["Did I have a typhoid vaccine?", "Health has Typhoid."],
    ["Did I have a covid jab?", "Nothing in your pod mentions “covid”."],
    ["Did I have a jab last year?", "Health has no immunisation dated in 2025."],
    ["Did I have a covid jab last year?", "Nothing in your pod mentions “covid”."],
    ["When is my next jab?", "“Flu” is the closest match."],
  ]);
});
describe("workouts", () => {
  answers([
    [
      "What was my last run?",
      "Your last run was “Harbour loop”, 5 km in 30 minutes, on Sunday 20 December.",
    ],
    [
      "How far did I run this month?",
      "Health has two runs in December, 8 km in 45 minutes in all. The latest: “Harbour loop”, 5 km in 30 minutes, on Sunday 20 December.",
    ],
    [
      "How many workouts did I do in November?",
      "Health has four workouts in November, 30 km in 1 hour 17 minutes in all. The latest: “Canal path”, 10 km in 1 hour 7 minutes, on Sunday 29 November.",
    ],
    [
      "What's my longest run?",
      "Your longest run in Health was “Canal path”, 10 km in 1 hour 7 minutes, on Sunday 29 November.",
    ],
    [
      "What was my fastest run?",
      "Your fastest run in Health was “Common”, 3 km in 15 minutes, on Tuesday 8 December.",
    ],
    [
      "What was my slowest run?",
      "Your slowest run in Health was “Canal path”, 10 km in 1 hour 7 minutes, on Sunday 29 November.",
    ],
    [
      "What was my shortest run in November?",
      "Your shortest run in November was “Canal path”, 10 km in 1 hour 7 minutes, on Sunday 29 November.",
    ],
    ["What was my longest workout on 10 November?", "Nothing in your pod mentions “longest”."],
    [
      "Did I go for a run yesterday?",
      "Health has no run yesterday, Tuesday 22 December. The latest was “Harbour loop”, 5 km in 30 minutes, on Sunday 20 December.",
    ],
    ["Did I go for a hike?", "Nothing in your pod mentions “hike”."],
    [
      "How long was my last ride?",
      "Your last ride was “Seaside ride”, 20 km, on Saturday 14 November.",
    ],
    [
      "Did I exercise on 10 November?",
      "Health has one workout on Tuesday 10 November: “Stretching”, on Tuesday 10 November.",
    ],
    [
      "When did I last do the harbour loop?",
      "Your last workout was “Harbour loop”, 5 km in 30 minutes, on Sunday 20 December.",
    ],
    ["Did I run with Bob?", "Nothing in your pod mentions “Bob”."],
    ["When is my next run?", "“Common” is the closest match."],
  ]);
});
describe("readings", () => {
  answers([
    [
      "What are my latest readings?",
      "The latest in Health: Steps 1,500 steps, today, Wednesday 23 December; Heart rate 64 bpm, yesterday, Tuesday 22 December at 07:00; Sleep 7 hours 1 minute, the night to Wednesday 23 December; Weight 73.4 kg, today, Wednesday 23 December at 07:08; Blood pressure 113/72 mmHg, on Sunday 20 December at 19:40.",
    ],
    [
      "How is my health?",
      "The latest in Health: Steps 1,500 steps, today, Wednesday 23 December; Heart rate 64 bpm, yesterday, Tuesday 22 December at 07:00; Sleep 7 hours 1 minute, the night to Wednesday 23 December; Weight 73.4 kg, today, Wednesday 23 December at 07:08; Blood pressure 113/72 mmHg, on Sunday 20 December at 19:40.",
    ],
    ["What are my readings about owls?", "Nothing in your pod mentions “owls”."],
    [
      "What is my latest weight?",
      "Your weight was 73.4 kg today, Wednesday 23 December at 07:08, the latest in Health.",
    ],
    [
      "How much do I weigh?",
      "Your weight was 73.4 kg today, Wednesday 23 December at 07:08, the latest in Health.",
    ],
    ["What was my weight in October?", "Your weight was 75 kg on Saturday 31 October at 09:22."],
    [
      "What was my weight in September?",
      "Health has no weight reading for September. The latest is 73.4 kg, today, Wednesday 23 December at 07:08.",
    ],
    ["What was my weight on 20 December?", "Your weight was 74.2 kg on Sunday 20 December."],
    [
      "Have I lost weight?",
      "Your weight went from 75 kg on Saturday 31 October at 09:22 to 73.4 kg today, Wednesday 23 December at 07:08: 1.6 kg less.",
    ],
    [
      "Have I lost weight this week?",
      "Health has only one weight reading this week (Monday 21 to Sunday 27 December): 73.4 kg, today, Wednesday 23 December at 07:08.",
    ],
    [
      "Have I lost weight since 20 December?",
      "Your weight went from 74.2 kg on Sunday 20 December to 73.4 kg today, Wednesday 23 December at 07:08: 0.8 kg less.",
    ],
    [
      "Did I put on weight before 3 December?",
      "Your weight went from 75 kg on Saturday 31 October at 09:22 to 74.2 kg on Wednesday 2 December at 07:19: 0.8 kg less.",
    ],
    [
      "Has my weight changed since 2 December?",
      "Your weight went from 74.2 kg on Wednesday 2 December at 07:19 to 73.4 kg today, Wednesday 23 December at 07:08: 0.8 kg less.",
    ],
    [
      "Has my blood pressure gone down?",
      "Your blood pressure went from 120/80 mmHg on Sunday 8 November at 19:40 to 113/72 mmHg on Sunday 20 December at 19:40.",
    ],
    [
      "What was my highest weight?",
      "Your highest weight was 75 kg, on Saturday 31 October at 09:22.",
    ],
    [
      "What was my lowest weight this month?",
      "Your lowest weight in December was 73.4 kg, today, Wednesday 23 December at 07:08.",
    ],
    [
      "What is my average weight?",
      "Your average weight since Saturday 31 October is 74.2 kg, from four readings.",
    ],
    [
      "What's my blood pressure?",
      "Your blood pressure was 113/72 mmHg on Sunday 20 December at 19:40, the latest in Health.",
    ],
    [
      "What was my average blood pressure in November?",
      "Your average blood pressure in November was 118/78 mmHg, from two readings.",
    ],
    [
      "What is my average heart rate this week?",
      "Your average heart rate this week (Monday 21 to Sunday 27 December) is 62 bpm, from two readings.",
    ],
    ["How many steps did I do yesterday?", "You took 9,000 steps yesterday, Tuesday 22 December."],
    [
      "How many steps have I done today?",
      "You took 1,500 steps today, Wednesday 23 December, so far.",
    ],
    [
      "How many steps do I do a day?",
      "On average you took 7,750 steps a day since Monday 30 November, from four whole days.",
    ],
    [
      "What was my average steps this week?",
      "On average you took 7,500 steps a day this week (Monday 21 to Sunday 27 December), from two whole days.",
    ],
    ["What was my best day for steps?", "Your best day was Sunday 20 December, with 12,000 steps."],
    [
      "What was my worst day for steps this week?",
      "Your lowest day this week (Monday 21 to Sunday 27 December) was Monday 21 December, with 6,000 steps.",
    ],
    [
      "Did I walk 9000 steps yesterday?",
      "Yes. You took 9,000 steps yesterday, Tuesday 22 December.",
    ],
    [
      "Did I walk 10000 steps yesterday?",
      "No. You took 9,000 steps yesterday, Tuesday 22 December.",
    ],
    [
      "Did I do more than 5000 steps yesterday?",
      "Yes. You took 9,000 steps yesterday, Tuesday 22 December.",
    ],
    [
      "How many steps did I do on 5 December?",
      "Health has no steps for Saturday 5 December. The latest is 1,500 steps, today, Wednesday 23 December.",
    ],
    ["What are the next steps for the launch?", "Nothing in your pod mentions “launch”."],
    ["How many steps are there to the tower?", "Nothing in your pod mentions “tower”."],
    ["Are there steps on my route?", "Nothing in your pod mentions “route”."],
    [
      "How did I sleep last night?",
      "You slept 7 hours 1 minute in the night to Wednesday 23 December.",
    ],
    ["How long did I sleep on Monday?", "You slept 8 hours in the night to Monday 21 December."],
    [
      "How much sleep did I get this week?",
      "On average you slept 7 hours a night this week (Monday 21 to Sunday 27 December), from three nights.",
    ],
    [
      "How much sleep do I get?",
      "On average you slept 7 hours a night since Monday 21 December, from three nights.",
    ],
    [
      "What was my longest sleep?",
      "Your longest sleep was 8 hours, in the night to Monday 21 December.",
    ],
    [
      "What was my shortest sleep this week?",
      "Your shortest sleep this week (Monday 21 to Sunday 27 December) was 6 hours, in the night to Tuesday 22 December.",
    ],
    [
      "Did I sleep more than 7 hours last night?",
      "Yes. You slept 7 hours 1 minute in the night to Wednesday 23 December.",
    ],
    [
      "How much sleep did I get in June?",
      "Health has no sleep reading for June. The latest is 7 hours 1 minute, the night to Wednesday 23 December.",
    ],
    ["steps", "You took 1,500 steps today, Wednesday 23 December, so far."],
    ["How much does the parcel weigh?", "Nothing in your pod mentions “parcel”."],
    [
      "Did my weight change from 2 December to 20 December?",
      "Your weight went from 74.2 kg on Wednesday 2 December at 07:19 to 74.2 kg on Sunday 20 December: no change.",
    ],
    [
      "Did I gain weight in October?",
      "Health has only one weight reading in October: 75 kg, on Saturday 31 October at 09:22.",
    ],
  ]);
});

describe("what an answer leaves out or leaves to others", () => {
  it.each([
    ["Is my blood pressure normal?", "normal"],
    ["What's my resting heart rate?", "resting"],
    ["When is my next loratadine tablet?", "next"],
  ])("says that %s was not fully answered", (question, word) => {
    const answer = ask(question);
    expect(answer.unchecked).toEqual([word]);
    expect(answer.text).toContain(`I couldn't take “${word}” into account`);
  });
  it("answers from other apps when the question is about them", () => {
    const items = [
      ...healthPod,
      make("task", "Collect the iron tablets", { due: "2026-12-28" }),
      make("message", "Your prescription", { text: "The iron is ready.", people: ["Maya Quill"] }),
    ];
    expect(ask("Which tasks mention tablets?", items).text).toContain("Collect the iron tablets");
    expect(ask("Who wrote about my prescription?", items).text).not.toContain("Health has");
  });
  it("says so when no medication is current", () => {
    expect(ask("What medication do I take?", medications.slice(-1)).text).toBe(
      "None of the medications in Health is current. The last one was Amoxicillin.",
    );
  });
  it("says what there is of each kind", () => {
    const text =
      "Health has five medications (Iron, Vitamin D, Vitamin B12, Loratadine and Amoxicillin); three conditions (Low iron, Hay fever and Migraine); three immunisations (Flu, Hepatitis A and Typhoid); six workouts; readings of steps, heart rate, sleep, weight and blood pressure.";
    expect(ask("health records").text).toBe(text);
    expect(ask("What's in Health?").text).toBe(text);
    expect(ask("What health records do I have?", pod).text).not.toContain("Health has");
  });
});

describe("how dates and times are written", () => {
  const items = [...healthPod, ...pod];
  const questions = [
    "What medication do I take?",
    "Have I taken my iron today?",
    "What's my next dose?",
    "What is my latest weight?",
    "When is my flight to Lisbon?",
    "What's on tomorrow?",
    "What's on this week?",
    "What are my latest readings?",
    "What tasks are due this week?",
    "When was my last run?",
  ];
  it.each(questions)("uses one clock and one order of day and month: %s", (question) => {
    const text = ask(question, items, "en-US").text;
    // The clock is always 12-hour, and the month always comes before the day.
    expect(text.replace(/\d{1,2}:\d{2}\s[AP]M/gu, "")).not.toMatch(/\d{1,2}:\d{2}/u);
    expect(text).not.toMatch(/\b\d{1,2} (?:January|December|November|October)\b/u);
    expect(ask(question, items).text).not.toMatch(/\d\s[AP]M\b/iu);
  });
  it("writes both the American and the British way", () => {
    expect(ask("What is my latest weight?", series, "en-US").text.replace(/\s/gu, " ")).toBe(
      "Your weight was 73.4 kg today, Wednesday, December 23 at 7:08 AM, the latest in Health.",
    );
    expect(ask("What is my latest weight?", series, "not a locale!").text).toBe(
      "Your weight was 73.4 kg today, Wednesday 23 December at 07:08, the latest in Health.",
    );
  });
  it("keeps English words beside the reader's own clock", () => {
    expect(wordsLocale(undefined)).toBe("en-GB");
    expect(wordsLocale("en-US")).toBe("en-US");
    expect(wordsLocale("de-DE")).toBe("en-GB");
    expect(wordsLocale("es-MX-u-hc-h12")).toBe("en-AU");
    expect(wordsLocale("not a locale!")).toBe("en-GB");
  });
});
