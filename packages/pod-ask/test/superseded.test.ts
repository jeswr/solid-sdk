// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
/** The calendar has one day, and somebody has since written that it is another. */
import { describe, expect, it } from "vitest";
import type { PodItem } from "../src/index.js";
import { answer, check, event, from } from "./rows.js";

const SMILES = "Bright Smiles Dental";
const checkUp = (more: Partial<PodItem> = {}) =>
  event("Dentist check-up", "2027-01-11T14:00:00Z", "2027-01-11T14:30:00Z", more);
const mail = (text: string, more: Partial<PodItem> = {}) => ({
  ...from("email", SMILES, "Your appointment", "2026-12-21T10:00:00Z", text),
  ...more,
});
const MOVED =
  "Hi Alice,\n\nWe're sorry, but we've had to move your check-up. Your new slot is Wednesday 20 January at 9.10am.\n\nBright Smiles Dental";
const lunch = event("Lunch with Priya", "2027-01-07T12:30:00Z", "2027-01-07T13:30:00Z");
const chat = (sender: string, text: string, date = "2026-12-22T10:00:00Z") =>
  from("chat", sender, sender, date, text);
const WHEN = "When is my dentist check-up?";

describe("an event that somebody has written has changed", () => {
  // It used to answer "Monday 11 January" and say nothing of the newer email, so the day was wrong.
  it("quotes the email that moves it, beside the day in the calendar", () => {
    const items = [checkUp(), mail(MOVED)];
    const { text, kind, sources, unchecked } = answer(WHEN, items);
    expect(text).toBe(
      "Your calendar says “Dentist check-up” is on Monday 11 January, from 14:00 to 14:30, but Bright Smiles Dental wrote on Monday 21 December: “We're sorry, but we've had to move your check-up. Your new slot is Wednesday 20 January at 9.10am.”",
    );
    expect(kind).toBe("excerpt");
    expect(sources).toEqual(items);
    expect(unchecked).toBeUndefined();
  });

  it.each([
    "What time is my dentist check-up?",
    "What day is the dentist?",
    "Is my dentist check-up on 11 January?",
    "What's on on 11 January?",
    "Is my dentist check-up cancelled?",
    // It used to say "Nothing in your pod says so."
    "Has my dentist check-up been moved?",
    "Is the dentist check-up still on?",
  ])("does so for %s", (question) => {
    check(answer(question, [checkUp(), mail(MOVED)]).text, [
      "Bright Smiles Dental wrote",
      "9.10am",
    ]);
  });

  it.each([
    ["Your check-up on Monday 11 January has been cancelled."],
    ["Unfortunately we have had to cancel your check-up on 11 January."],
    ["Your check-up has been rescheduled to 20/01/2027 at 09:10."],
    ["Your check-up is now at 15:20 on 11 January."],
    ["We've had to move your check-up from Monday 11 January to Wednesday 20 January."],
    ["We've moved your check-up on 11 January to 20 January, let us know if that doesn't suit."],
    ["As the dentist can't be in that day, we've had to move your check-up to 20 January."],
    ["I'm sorry to say that your check-up has been cancelled."],
    ["Dr. Shah is away, so we have to move your check-up. We could do 20 January instead."],
    ["New time: 20 January 09:10. This is for your check-up.", "“New time: 20 January 09:10.”"],
    [
      "About your check-up on 11 January. It has been moved to 20 January.",
      "“It has been moved to 20 January.”",
    ],
    ["Your check-up has been postponed. We'll ring you with another day."],
  ])("knows a change in: %s", (text, quoted = text.slice(0, 33)) => {
    check(answer(WHEN, [checkUp(), mail(text)]).text, ["11 January", "Dental wrote", quoted]);
  });

  it("knows the sender by the place of the event, and a friend by the title", () => {
    const visit = event("Hygienist", "2027-01-11T14:00:00Z", "2027-01-11T14:30:00Z", {
      location: "Bright Smiles, High Street",
    });
    const moved = mail("We have moved your appointment to 20 January.");
    check(answer("When is the hygienist?", [visit, moved]).text, ["Dental wrote", "20 January"]);
    const word = chat("Priya Shah", "So sorry, I've had to move our lunch to Friday 8 January");
    check(answer("When is lunch with Priya?", [lunch, word]).text, [
      "Priya Shah wrote",
      "8 January",
    ]);
  });

  it("goes by the newest message", () => {
    const newer = mail("Your check-up has been moved to 27 January at 11am.", {
      date: "2026-12-22T10:00:00Z",
    });
    const { text } = answer(WHEN, [checkUp(), mail(MOVED), newer]);
    check(text, ["27 January", "!20 January"]);
    const unsure = mail("I think it is going ahead as planned.", {
      date: "2026-12-22T10:00:00Z",
    });
    check(answer(WHEN, [checkUp(), mail(MOVED), unsure]).text, ["Dental wrote", "20 January"]);
    const again = mail("Good news: your check-up is going ahead as planned.", {
      date: "2026-12-22T10:00:00Z",
    });
    check(answer(WHEN, [checkUp(), mail(MOVED), again]).text, ["11 January", "!wrote"]);
  });

  it("knows which one of a weekly class is off", () => {
    const yoga = event("Yoga class", "2026-12-30T19:00:00Z", "2026-12-30T20:00:00Z", {
      occurrences: [
        { start: "2026-12-30T19:00:00Z", end: "2026-12-30T20:00:00Z" },
        { start: "2027-01-06T19:00:00Z", end: "2027-01-06T20:00:00Z" },
      ],
    });
    const off = (day: string) => chat("Meera", `Hi all, the yoga class on ${day} is cancelled.`);
    check(answer("When is yoga?", [yoga, off("30 December")]).text, ["Meera wrote"]);
    check(answer("When is yoga?", [yoga, off("6 January")]).text, ["30 December", "!wrote"]);
  });
});

describe("a message that changes nothing", () => {
  const silent = (question: string, items: readonly PodItem[]) =>
    check(answer(question, items).text, ["January", "!wrote", "!Your calendar says"]);

  it.each([
    ["Your check-up is on Monday 11 January at 14:00."],
    ["Could we move your check-up to 20 January?"],
    ["If you need to move your check-up, your new slot is easy to book online."],
    ["We can move your check-up to 20 January. Let us know."],
    ["Your check-up has not been moved."],
    ["Your check-up is cancelled if you are more than ten minutes late."],
    ["Your check-up is moved only if you confirm."],
    ["Your check-up is cancelled unless you pay online."],
    ["Your check-up has been moved, I think."],
    ["Your check-up has been cancelled, or so I heard."],
    ["Your check-up on 4 March has been moved to 11 March."],
    ["You had a check-up booked for 2 December. We've had to move it to 9 December."],
    ["Your check-up that was cancelled is on Monday 11 January again."],
    ["Your check-up may have been cancelled, I heard. Is it?"],
    ["We've moved to a new building! See you at your check-up."],
    ["Our phone number has changed. See you at your check-up."],
    ["The sale on check-ups has been moved to 20 January: 20% off."],
    ["Your check-up has been moved to Monday 11 January at 14:00."],
    ["Your check-up has been moved from 4 January to 11 January."],
  ])("leaves the answer alone for: %s", (text) => {
    silent(WHEN, [checkUp(), mail(text)]);
  });

  it("is not what was asked", () => {
    const placed = checkUp({ location: "High Street" });
    check(answer("Where is my dentist check-up?", [placed, mail(MOVED)]).text, [
      "High Street",
      "!wrote",
    ]);
  });
  it("does not take a quoted cancellation in a thread for a change", () => {
    silent(WHEN, [
      checkUp(),
      mail("That was a mistake. Your check-up is not cancelled.", {
        title: "Re: Cancelled: Dentist check-up",
      }),
    ]);
    silent(WHEN, [checkUp(), mail("The desk opens at 8.\n> Your check-up has been cancelled.")]);
    silent(WHEN, [
      checkUp(),
      mail("Your appointment is not cancelled.", { title: "Cancelled: Dentist check-up" }),
    ]);
    silent(WHEN, [
      checkUp(),
      mail("The desk opens at 8.\nOn Wednesday, Chris wrote:\nYour check-up has been cancelled."),
    ]);
    check(
      answer(WHEN, [
        checkUp(),
        mail("Your check-up has been moved to 25 January.", {
          title: "Re: Cancelled: Dentist check-up",
        }),
      ]).text,
      ["25 January", "Dental wrote"],
    );
    check(
      answer(WHEN, [
        checkUp(),
        mail("Your check-up is not cancelled. It has been moved to 25 January."),
      ]).text,
      ["25 January", "Dental wrote"],
    );
  });

  it("is about somebody or something else", () => {
    silent(WHEN, [checkUp(), chat("Zoe", "The dentist has moved my check-up to 20 January")]);
    silent(WHEN, [checkUp(), chat("Zoe", "Ella's dentist check-up has been moved to 20 January")]);
    silent(WHEN, [checkUp(), chat("Zoe", "Book club has been moved to 20 January")]);
    silent(WHEN, [
      checkUp(),
      mail("The dentist strike has been called off. Read more about check-ups.", {
        from: "Daily News",
      }),
    ]);
    silent("When is lunch with Priya?", [
      lunch,
      chat("Priya Shah", "The design review has been moved to 20 January"),
    ]);
    silent("When is lunch with Priya?", [
      lunch,
      chat("Bob Meadow", "Our lunch has been moved to 20 January"),
    ]);
  });

  it("is older than the event, or the owner's own, or asks for a password", () => {
    silent(WHEN, [checkUp({ date: "2026-12-22T09:00:00Z" }), mail(MOVED)]);
    silent(WHEN, [checkUp(), mail(MOVED, { date: "2026-06-01T09:00:00Z" })]);
    silent(WHEN, [checkUp(), mail(MOVED, { from: "Alice Moreau" })]);
    silent(WHEN, [checkUp(), mail(`${MOVED}\nConfirm your card details to keep it.`)]);
  });

  it("is about one of two that it could mean, or is in the calendar already", () => {
    const second = event("Dentist check-up", "2027-02-15T14:00:00Z", "2027-02-15T14:30:00Z");
    const { text } = answer("When is my next dentist check-up?", [checkUp(), second, mail(MOVED)]);
    check(text, ["!wrote"]);
    const right = event("Dentist check-up", "2027-01-20T09:10:00Z", "2027-01-20T09:40:00Z");
    silent(WHEN, [right, mail(MOVED)]);
  });
});
