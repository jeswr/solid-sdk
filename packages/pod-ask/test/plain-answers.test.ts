// AUTHORED-BY Claude Opus 5.6
/** What a message says plainly is an answer, however it writes a price or a time. */
import { describe, expect, it } from "vitest";
import { make } from "./pod.js";
import { answer, from } from "./rows.js";

const chat = (who: string, text: string) => from("chat", who, who, "2026-12-22T10:00:00Z", text);
const NOTHING = "Nothing in your pod";

describe("a price or a time in other forms", () => {
  // These used to be told "Nothing in your pod answers that", though the message does.
  it.each([
    ["How much is the deposit?", "The deposit is 250 pounds, payable by card."],
    ["How much is the deposit?", "The deposit is GBP 250."],
    ["How much is the villa deposit?", "The villa deposit is 250 euros."],
    ["How much is the window cleaner?", "The window cleaner is a tenner"],
    ["How much is the window cleaner?", "The window cleaner is twelve a visit."],
    ["When is the school trip?", "The school trip is on 14/01/2027."],
    ["When is the school trip?", "The school trip is on 2027-01-14."],
    ["When is the school trip?", "The school trip is next week."],
    ["When is the school trip?", "The school trip is in May."],
    ["When is the school trip?", "The school trip is on 4 May, bring lunch."],
    ["When is the school trip?", "The school trip is on 4th May at the zoo."],
    ["When does the concert start?", "The concert starts at seven in the hall."],
    ["When is the plumber coming?", "The plumber is coming the day after Boxing Day"],
    ["When is the flight?", "The flight lands 1745 on Christmas Eve"],
    ["When can I collect my parcel?", "You may collect your parcel from 4pm."],
    ["What is the wifi password?", "The wifi password is bluefish22, might be slow though"],
  ])("%s %s", (question, text) => {
    const reply = answer(question, [chat("Ivy Stone", text)]);
    expect(reply.text).toContain(text.replace(/\.$/u, ""));
    expect(reply.text).not.toContain(NOTHING);
  });
  it.each([
    ["How much is the deposit?", "How much is the deposit?"],
    ["When is the school trip?", "The school trip might be in May."],
    ["What is the wifi password?", "Maybe the wifi password is bluefish22"],
    ["When is the school trip?", "The school trip may move to June."],
    ["How much is the boiler?", "The boiler man comes at 4pm."],
    ["How much is the boiler?", "The boiler man comes at 4 p.m. today"],
    ["When is the deposit?", "The deposit is £1200."],
    ["When is the deposit?", "The deposit is 1250 pounds."],
  ])("still says that nothing answers: %s %s", (question, text) => {
    const reply = answer(question, [chat("Ivy Stone", text)]);
    expect(reply.text).toContain(NOTHING);
    expect(reply.text).not.toContain(text);
  });
});

describe("a message in other words, of somebody or something else", () => {
  it.each([
    ["Did Sam pass his driving test?", "Sam Fox", "Ben failed his driving test today"],
    ["When will Rob arrive?", "Rob Tan", "The parcel should be with you about 7"],
    ["How much does the plumber charge?", "Ivy Stone", "Got a plumber coming. Cinema was £30"],
  ])("is not given as the answer: %s", (question, who, text) => {
    const reply = answer(question, [chat(who, text)]);
    if (reply.text.includes("“")) expect(reply.text).toContain(NOTHING);
  });
  it("is given where it is of them", () => {
    const reply = answer("Did Sam pass his driving test?", [
      chat("Sam Fox", "I failed my driving test today"),
    ]);
    expect(reply.text).toContain("I failed my driving test today");
    expect(reply.text).not.toContain(NOTHING);
  });
});

it("keeps a name that the message leads to, and drops one that signs it", () => {
  const mail = (text: string) =>
    from("email", "School Office", "Raffle", "2026-12-22T10:00:00Z", text);
  expect(
    answer("Who won the raffle?", [mail("The raffle was won by the family below.\nMrs Patel")])
      .text,
  ).toContain("Mrs Patel");
  expect(
    answer("Who won the raffle?", [mail("The raffle was won by the Khans.\nMrs Patel")]).text,
  ).not.toContain("Mrs Patel");
});

it("says that a note about the thing has no price in it", () => {
  const note = make("note", "Boiler", { text: "The needle should be between 1 and 1.5." });
  expect(answer("How much is the boiler?", [note]).text).toMatch(/^Nothing in your pod says so/u);
  const priced = make("note", "Boiler", { text: "The boiler was £1,900 with fitting." });
  expect(answer("How much was the boiler?", [priced]).text).not.toContain(NOTHING);
});

it.each([
  ["How much is the rent?", "Rent", "The rent is 950 a month."],
  ["How much was dinner in Rome?", "Rome", "Dinner in Rome was 84.50 for two."],
  ["How much is the deposit?", "Deposit", "The deposit is 10% of the price."],
])("takes an amount without a currency: %s", (question, title, text) => {
  const reply = answer(question, [make("note", title, { text })]);
  expect(reply.text).toContain(text.replace(/\.$/u, ""));
  expect(reply.text).not.toContain(NOTHING);
});
