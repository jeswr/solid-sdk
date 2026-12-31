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
    [
      "Have I taken my iron today?",
      "Marked as taken today, Wednesday 23 December: Iron at 08:02. Still to come: Iron at 20:00.",
    ],
    [
      "Have I taken my tablets today?",
      "Marked as taken today, Wednesday 23 December: Iron at 08:02. Not marked yet: Vitamin D at 08:00. Still to come: Iron at 20:00.",
    ],
    [
      "Did I take my tablets yesterday?",
      "Marked as taken yesterday, Tuesday 22 December: Iron at 08:10. Marked as skipped: Iron at 20:00. Health has no dose of Vitamin D marked for then.",
    ],
    [
      "Did I skip my iron yesterday?",
      "Marked as taken yesterday, Tuesday 22 December: Iron at 08:10. Marked as skipped: Iron at 20:00.",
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
      "Marked as taken this week (Monday 21 to Sunday 27 December): Iron, 4 of 5 doses due. Marked as skipped: Iron yesterday, Tuesday 22 December at 20:00.",
    ],
    [
      "Did I miss any doses this week?",
      "Marked as taken this week (Monday 21 to Sunday 27 December): Iron, 4 of 5 doses due. Marked as skipped: Iron yesterday, Tuesday 22 December at 20:00. Not marked yet today: Vitamin D at 08:00. No dose of Vitamin D or Vitamin B12 has been marked in Health so far.",
    ],
    [
      "Did I miss any iron last week?",
      "Marked as taken last week (Monday 14 to Sunday 20 December): Iron, all 6 doses due. Health can only say which doses were missed for Iron from Friday 18 December.",
    ],
    [
      "Did I miss any vitamin D this month?",
      "Not marked yet today: Vitamin D at 08:00. No dose of Vitamin D has been marked in Health so far.",
    ],
    [
      "Did I miss a dose of loratadine this week?",
      "Health has no dose of Loratadine marked this week (Monday 21 to Sunday 27 December).",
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
      "Your next dose is Iron (1 tablet), today, Wednesday 23 December at 20:00. Not marked yet today: Vitamin D at 08:00.",
    ],
    [
      "Which tablets are due today?",
      "Due today, Wednesday 23 December: Iron at 08:00 (1 tablet, marked as taken), Vitamin D at 08:00 (2 drops, not marked yet) and Iron at 20:00 (1 tablet).",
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
    [
      "How many tablets have I taken?",
      "Iron is marked as taken 10 times and Loratadine is marked as taken once.",
    ],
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

describe("questions that a reviewer got wrong answers to", () => {
  answers([
    [
      "Have I taken all my medication this week?",
      "Marked as taken this week (Monday 21 to Sunday 27 December): Iron, 4 of 5 doses due. Marked as skipped: Iron yesterday, Tuesday 22 December at 20:00. Not marked yet today: Vitamin D at 08:00. No dose of Vitamin D or Vitamin B12 has been marked in Health so far.",
    ],
    [
      "Did I take my iron at 7pm yesterday?",
      "Marked as taken yesterday, Tuesday 22 December: Iron at 08:10. Marked as skipped: Iron at 20:00.",
    ],
    ["Did I take my iron yesterday evening?", "Marked as skipped: Iron at 20:00."],
    [
      "How many iron tablets did I take last week?",
      "Iron is marked as taken six times last week (Monday 14 to Sunday 20 December).",
    ],
    [
      "What pills are due tomorrow?",
      "Due tomorrow, Thursday 24 December: Iron at 08:00 (1 tablet), Vitamin D at 08:00 (2 drops) and Iron at 20:00 (1 tablet).",
    ],
    ["What do I take on Sundays?", "Due on Sunday 27 December: Vitamin B12 at 09:30."],
    [
      "What do I take on Thursdays?",
      "Due on Thursday 24 December: Iron at 08:00 (1 tablet), Vitamin D at 08:00 (2 drops) and Iron at 20:00 (1 tablet).",
    ],
    [
      "What medication do I take tomorrow morning?",
      "Due tomorrow morning: Iron at 08:00 (1 tablet) and Vitamin D at 08:00 (2 drops).",
    ],
    [
      "Can I take loratadine?",
      "Health can't say what is safe to take. Health has Loratadine: 10 mg, as needed. Your note: “For hay fever.”",
    ],
    [
      "Do I take vitamin C?",
      "Health has no medication called “vitamin C”. It has Iron, Vitamin D, Vitamin B12, Loratadine and Amoxicillin.",
    ],
    [
      "Do I take vitamin K and iron?",
      "Health has no medication called “vitamin K”. It has Iron, Vitamin D, Vitamin B12, Loratadine and Amoxicillin.",
    ],
    ["Should I take vitamin D?", "Health has Vitamin D: 2 drops, every day at 08:00."],
    [
      "Do I take iron a day?",
      "Health has Iron: 1 tablet, every day at 08:00 and 20:00. Your note: “With orange juice.”",
    ],
    [
      "Did I have a hepatitis B jab?",
      "Health has no immunisation called “hepatitis B”. It has Flu, Hepatitis A and Typhoid.",
    ],
    ["Did I have a hepatitis A jab?", "Health has Hepatitis A, Thursday 8 February 2024."],
    ["How many times have I had low iron?", "I couldn't find an answer to that in your pod."],
    ["Did I give it a shot?", "Nothing in your pod mentions “shot”."],
    ["Did I get shot?", "I didn't understand “shot”, so I can't answer that."],
    [
      "What shots have I had?",
      "Health has three immunisations: Flu, Monday 12 October; Hepatitis A, Thursday 8 February 2024; Typhoid.",
    ],
    ["When was my last flu shot?", "The latest in Health is Flu, Monday 12 October."],
    [
      "I worked out the total, did I send it?",
      "I didn't understand “worked”, so I can't answer that.",
    ],
    ["What should I take with me?", "I didn't understand “take”, so I can't answer that."],
    ["How much does my suitcase weigh?", "Nothing in your pod mentions “suitcase”."],
    ["How did I sleep at the hotel?", "I couldn't find an answer to that in your pod."],
    [
      "How many steps to renew my passport?",
      "I didn't understand “renew”, so I can't answer that.",
    ],
    ["What did my pulse survey say?", "Nothing in your pod mentions “pulse”."],
    ["Where is my sleep playlist?", "I couldn't find an answer to that in your pod."],
    ["How is my new tablet?", "“Loratadine” says: “For hay fever.”"],
    ["When did I go to sleep last night?", "I didn't understand “night”, so I can't answer that."],
    ["How many readings of my weight are there?", "“Weight” is the closest match."],
    ["How many times did I weigh myself?", "I couldn't find an answer to that in your pod."],
    ["How long have I been running?", "“Common” is the closest match."],
    ["How many steps today?", "You took 1,500 steps today, Wednesday 23 December, so far."],
    ["Steps last week", "You took 12,000 steps on Sunday 20 December."],
    [
      "Average weight in November",
      "Health has no weight reading for November. The latest is 73.4 kg, today, Wednesday 23 December at 07:08.",
    ],
    [
      "How many runs this week?",
      "Health has no run this week (Monday 21 to Sunday 27 December). The latest was “Harbour loop”, 5 km in 30 minutes, on Sunday 20 December.",
    ],
    [
      "How many km did I run this month?",
      "Health has two runs in December, 8 km in 45 minutes in all. The latest: “Harbour loop”, 5 km in 30 minutes, on Sunday 20 December.",
    ],
    [
      "How many runs this month?",
      "Health has two runs in December, 8 km in 45 minutes in all. The latest: “Harbour loop”, 5 km in 30 minutes, on Sunday 20 December.",
    ],
    [
      "Did I do yoga in November?",
      "Health has one yoga workout in November: “Stretching”, on Tuesday 10 November.",
    ],
    ["Did I swim this month?", "I didn't understand “swim”, so I can't answer that."],
    ["Which arm was my flu jab in?", "Nothing in your pod mentions “arm”."],
    [
      "When is my iron due tomorrow?",
      "Due tomorrow, Thursday 24 December: Iron at 08:00 (1 tablet) and Iron at 20:00 (1 tablet).",
    ],
    [
      "Do I take iron every day?",
      "Health has Iron: 1 tablet, every day at 08:00 and 20:00. Your note: “With orange juice.”",
    ],
    [
      "What medication am I on?",
      "Health has four current medications: Iron, 1 tablet, every day at 08:00 and 20:00; Vitamin D, 2 drops, every day at 08:00; Vitamin B12, every Sunday at 09:30; Loratadine, 10 mg, as needed.",
    ],
    [
      "Did I take my iron on Christmas Day?",
      "Health has no dose marked on Thursday 25 December 2025.",
    ],
    [
      "How much sleep last night?",
      "You slept 7 hours 1 minute in the night to Wednesday 23 December.",
    ],
    [
      "What was my sleep last week?",
      "Health has no sleep reading for last week (Monday 14 to Sunday 20 December). The latest is 7 hours 1 minute, the night to Wednesday 23 December.",
    ],
  ]);
});

describe("what has not happened yet, and what nobody marked", () => {
  const medicine = (title: string, rest: Partial<PodItem>, also: Record<string, string> = {}) =>
    make("health", title, { also: { type: "medication", repeats: "every day", ...also }, ...rest });
  const later = medicine("Zinc", {}, { times: "08:00", started: "2027-01-04" });
  it("does not count a medication that starts later as one that is taken", () => {
    expect(ask("What medication do I take?", [...medications, later]).text).toMatch(
      /^Health has four current .*\. Not started yet: Zinc, from Monday 4 January\.$/u,
    );
    expect(ask("Do I take zinc?", [later]).text).toBe(
      "Health has Zinc starting on Monday 4 January: every day at 08:00.",
    );
    expect(ask("When did I start taking zinc?", [later]).text).toBe(
      "Health has no start date for Zinc that has passed.",
    );
  });
  it("names the doses of a finished day that were not marked", () => {
    const zinc = medicine("Zinc", {
      doses: [{ at: "2026-12-21T08:01:00Z", taken: true, due: "2026-12-21T08:00:00Z" }],
      schedule: [
        { at: "2026-12-21T08:00:00Z", state: "taken" },
        { at: "2026-12-21T20:00:00Z", state: "missed" },
        { at: "2026-12-22T08:00:00Z", state: "missed" },
      ],
    });
    expect(ask("Did I take my zinc on Monday?", [zinc]).text).toBe(
      "Marked as taken on Monday 21 December: Zinc at 08:01. Not marked: Zinc at 20:00.",
    );
    expect(ask("Did I miss any zinc this week?", [zinc]).text).toBe(
      "Marked as taken this week (Monday 21 to Sunday 27 December): Zinc, 1 of 3 doses due. Not marked: Zinc on Monday 21 December at 20:00 and Zinc yesterday, Tuesday 22 December at 08:00.",
    );
  });
  it("uses actual instants for next and dated doses that cross a prescription midnight", () => {
    const eastern = medicine(
      "Zinc",
      {
        schedule: [
          { at: "2026-12-23T19:00:00Z", state: "later" },
          { at: "2026-12-25T19:00:00Z", state: "later" },
        ],
      },
      { repeats: "Every 2 days at 08:00 (Pacific/Auckland time)", started: "2026-12-24" },
    );
    const western = medicine(
      "Copper",
      { schedule: [{ at: "2026-12-23T06:00:00Z", state: "due" }] },
      { repeats: "every day at 22:00 (America/Los_Angeles time)", ends: "2026-12-22" },
    );
    const items = [...medications, western, eastern];
    const next = ask("What's my next dose?", items);
    expect.soft(next.text).toMatch(/^Your next dose is Zinc, today, .* at 19:00/);
    expect.soft(next.text).toContain("Copper at 06:00");
    const due = ask("What tablets are due today?", items);
    expect.soft(due.text).toContain("Zinc at 19:00");
    expect(due.text).toContain("Copper at 06:00");
    expect(ask("Which tablets are due tomorrow?", [eastern, ...medications]).text).not.toContain(
      "Zinc",
    );
  });
  it("includes a final logged dose and an as-needed mark across a date change", () => {
    const ended = medicine(
      "Zinc",
      {
        schedule: [{ at: "2026-12-23T06:00:00Z", state: "taken" }],
        doses: [{ at: "2026-12-23T06:12:00Z", taken: true, due: "2026-12-23T06:00:00Z" }],
      },
      { ends: "2026-12-22" },
    );
    const prn = medicine(
      "Drops",
      { doses: [{ at: "2026-12-23T07:00:00Z", taken: true }] },
      { ends: "2026-12-22", repeats: "as needed" },
    );
    const text = ask("Did I take my tablets today?", [ended, prn, ...medications]).text;
    expect.soft(text).toContain("Zinc at 06:12");
    expect(text).toContain("Drops at 07:00");
  });
  it("reports a known empty schedule for the day, without giving a daily time", () => {
    const course = medicine(
      "Course",
      { schedule: [] },
      { repeats: "Every 2 days", times: "08:00" },
    );
    expect(ask("What tablets are due today?", [course]).text).toMatch(
      /no dose of Course due today/,
    );
  });
  it("never calls an unreadable calendar an empty day", () => {
    const unknown = medicine("Drops", { schedule: [] }, { repeats: "on a schedule of its own" });
    const text = ask("What tablets are due today?", [unknown]).text;
    expect.soft(text).toContain("can't say when Drops is due");
    expect(text).not.toMatch(/no dose|no medication/);
  });
  it("answers a request for the next dose after the last scheduled time", () => {
    const last = medicine(
      "Drops",
      { schedule: [{ at: "2026-12-23T06:00:00Z", state: "taken" }] },
      { ends: "2026-12-23" },
    );
    const answer = ask("What's my next dose?", [last]);
    expect.soft(answer.text).toMatch(/no later dose/i);
    expect(answer.unchecked).toBeUndefined();
    const open = medicine(
      "Copper",
      { schedule: [{ at: "2026-12-23T17:00:00Z", state: "due" }] },
      { ends: "2026-12-23" },
    );
    expect(ask("What's my next dose?", [last, open]).text).toContain("Copper at 17:00");
  });
  it("offers the next dose that is still open, not one taken early", () => {
    const zinc = medicine("Zinc", {
      schedule: [
        { at: "2026-12-23T20:00:00Z", state: "taken" },
        { at: "2026-12-24T08:00:00Z", state: "later" },
      ],
    });
    expect(ask("What's my next dose?", [zinc]).text).toBe(
      "Your next dose is Zinc, tomorrow, Thursday 24 December at 08:00.",
    );
  });
  it("says so when it can't tell when something is due", () => {
    const own = medicine("Cream", {}, { repeats: "on a schedule of its own" });
    expect(ask("What tablets are due today?", [...medications, own]).text).toMatch(
      /\. Health can't say when Cream is due\.$/u,
    );
    expect(ask("What tablets are due today?", [medications[2] as PodItem]).text).toBe(
      "Health has no dose of Vitamin B12 due today, Wednesday 23 December.",
    );
    expect(ask("What do I take every Monday?", [medications[2] as PodItem]).text).toContain(
      "Vitamin B12",
    );
  });
  it("says which of the medications in a list have ended or not started", () => {
    const [iron, , , , amoxicillin] = medications as [PodItem, PodItem, PodItem, PodItem, PodItem];
    const zinc = medicine("Zinc", {}, { repeats: "every day", started: "2027-01-05" });
    expect(ask("Do I take iron, amoxicillin and zinc?", [iron, amoxicillin, zinc]).text).toBe(
      "Health has three medications: Iron, 1 tablet, every day at 08:00 and 20:00; Amoxicillin, 1 capsule, every day at 09:00 (ended Thursday 8 October); Zinc, every day (not started yet, from Tuesday 5 January).",
    );
    // An older record of the same name has no dose to mark.
    const old = medicine(
      "Iron",
      {},
      { repeats: "every day", started: "2026-08-01", ends: "2026-09-01" },
    );
    expect(ask("Did I take my iron today?", [iron, old]).text).toBe(
      "Marked as taken today, Wednesday 23 December: Iron at 08:02. Still to come: Iron at 20:00.",
    );
  });
  it.each([
    [
      "Did I take my tablets last night?",
      "Marked as skipped: Iron at 20:00. Health has no dose of Vitamin D marked for then.",
    ],
    [
      "What did I take last night?",
      "Marked as skipped: Iron at 20:00. Health has no dose of Vitamin D marked for then.",
    ],
    ["When did I start vitamin D?", "You started Vitamin D on Sunday 1 November."],
    [
      "Have I had my iron today?",
      "Marked as taken today, Wednesday 23 December: Iron at 08:02. Still to come: Iron at 20:00.",
    ],
  ])("answers %s", (question, text) => {
    expect(ask(question, medications).text).toBe(text);
  });
  it("answers what is still to take, and leaves food and Friday's packing alone", () => {
    expect(ask("What do I still need to take today?", medications).text).toMatch(/^Due today/u);
    expect(ask("How many doses did I miss in December?", medications).text).toMatch(/^Marked as/u);
    expect(ask("Which tablets do I take with food?", medications).text).not.toContain("called");
    expect(ask("What should I take on Friday?", medications).text).toMatch(/^I didn't understand/u);
  });
  it("says that a next dose leaves out what has a schedule of its own", () => {
    const own = medicine("Cream", {}, { repeats: "on a schedule of its own" });
    expect(ask("What's my next dose?", [...medications, own]).text).toMatch(
      /Health can't say when Cream is due\.$/u,
    );
  });
  it("leaves out jabs, runs and readings that are dated in the future", () => {
    const future = [
      make("health", "Flu", { date: "2027-10-12", also: { type: "immunisation" } }),
      make("health", "Race", {
        date: "2026-12-27T09:00:00Z",
        group: "Run",
        also: { type: "workout" },
      }),
      make("health", "Weight", {
        also: { type: "reading" },
        readings: {
          unit: "kg",
          values: [
            { at: "2026-12-20", value: 70 },
            { at: "2027-12-20", value: 60 },
          ],
        },
      }),
    ];
    expect(ask("When was my last flu jab?", future).text).not.toContain("2027");
    expect(ask("What was my last run?", future).text).not.toContain("Your last run");
    expect(ask("What is my latest weight?", future).text).toBe(
      "Your weight was 70 kg on Sunday 20 December, the latest in Health.",
    );
  });
});

describe("what an answer leaves out or leaves to others", () => {
  it.each([
    ["Is my blood pressure normal?", "normal"],
    ["What's my resting heart rate?", "resting"],
    ["When is my next loratadine tablet?", "next"],
    ["Can I take loratadine and ibuprofen together?", "ibuprofen"],
    ["Am I on warfarin and iron?", "on warfarin"],
    ["What is the maximum dose of iron?", "maximum"],
    ["Is it safe to take two iron tablets?", "two"],
    ["Do I take iron twice a day?", "twice"],
    ["Do I have hay fever and asthma?", "asthma"],
    ["Did I develop hay fever in June?", "in June"],
    ["steps before 9am yesterday", "before 9am yesterday"],
    ["How many steps did I do yesterday morning?", "yesterday morning"],
    ["Is my weight ok?", "ok"],
  ])("says that %s was not fully answered", (question, word) => {
    const answer = ask(question);
    expect(answer.unchecked).toEqual([word]);
    expect(answer.text).toContain(`I couldn't take “${word}” into account`);
  });
  it("answers from other apps when the question is about them", () => {
    const items = [
      ...healthPod,
      make("task", "Collect the iron tablets", { due: "2026-12-28" }),
      make("chat", "Your prescription", { text: "The iron is ready.", people: ["Maya Quill"] }),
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
  it("ends a sentence once after a Canadian time, and keeps to these digits", () => {
    expect(ask("What's my next dose?", medications, "en-CA").text).toMatch(/8:00\spm\. Not/u);
    expect(ask("What's my next dose?", medications, "en-u-nu-arab").text).toMatch(/8:00|20:00/u);
  });
  it("keeps English words beside the reader's own clock", () => {
    expect(wordsLocale(undefined)).toBe("en-GB");
    expect(wordsLocale("en-US")).toBe("en-US");
    expect(wordsLocale("de-DE")).toBe("en-GB");
    expect(wordsLocale("es-MX-u-hc-h12")).toBe("en-AU");
    expect(wordsLocale("not a locale!")).toBe("en-GB");
  });
});

// AUTHORED-BY GPT-6.3 Astra
describe("allergy questions use the Health list when present", () => {
  const milk = make("health", "Milk", {
    also: { type: "allergy", status: "active" },
    text: "Milk · allergy · active · Itching · unconfirmed",
  });
  const other = make("health", "Shellfish", { also: { type: "allergy", status: "resolved" } });
  const old = make("health", "No known allergies", {
    also: { type: "allergy statement", status: "historical" },
  });
  const statement = make("health", "No known allergies", {
    also: { type: "allergy statement", status: "stated" },
    text: "No known allergies · stated 2024-03-12",
  });
  it.each([
    "Am I allergic to anything?",
    "What are my allergies?",
    "What intolerances do I have?",
  ])("%s", (question) => {
    const a = ask(question, [...healthPod, milk, other, old, statement]);
    expect(a.text).toContain("Milk · allergy · active · Itching · unconfirmed");
    expect(a.text).toContain("Shellfish");
    expect(a.text).not.toMatch(/no known allergies|no list of allergies/i);
    expect(a.sources.map((s) => s.url)).toEqual([milk.url, other.url]);
    expect(a.unchecked).toBeUndefined();
  });
  it("quotes the dated statement on its own and never uses an obsolete one", () => {
    expect(ask("Do I have any allergies?", [statement, old]).text).toContain("stated 2024-03-12");
    expect(ask("Do I have any allergies?", [milk, old]).sources.map((s) => s.url)).toEqual([
      milk.url,
    ]);
  });
  it("does not diagnose or mistake someone else's allergy for the owner's", () => {
    const answer = ask("Am I allergic to milk?", [milk, other]);
    expect(answer.text).toContain("Itching");
    expect(answer.text).not.toContain("Shellfish");
    expect(answer.text).not.toContain("You are allergic");
    expect(ask("Is Bob allergic to anything?", [milk, ...pod]).text).not.toContain("Milk");
  });
});
