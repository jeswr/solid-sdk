// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { answerQuestion, type PodItem } from "../src/index.js";

const NOW = new Date("2026-12-23T18:30:00Z");
let count = 0;
const chat = (from: string, text: string, date = "2026-12-22T10:00:00Z"): PodItem => ({
  url: `https://alice.example/said/${++count}`,
  kind: "chat",
  app: "chat",
  title: from,
  from,
  date,
  text,
});
const ask = (question: string, ...items: PodItem[]) =>
  answerQuestion(question, items, { now: NOW, timeZone: "Europe/London", owner: "Alice Moreau" });

// Ask used to say "I didn't understand “arrive”" though a message answered in other words.
describe("what a message says in other words", () => {
  it.each([
    ["When will Rob arrive?", "Rob Tan", "Running behind, should be with you about 10 to 8"],
    ["What is Isla allergic to?", "Meg Fox", "Isla can't do shellfish btw"],
    ["Has Omar paid me back?", "Omar Aziz", "just transferred that 20 back to you"],
    ["When is Tess moving house?", "Tess Bell", "Completion is 9th feb, van is booked"],
    ["Is Ravi still coming?", "Ravi Shah", "Count me in for Sunday"],
    ["Where are Finn's specs?", "Lou Hart", "Finn left his glasses on our piano"],
  ])("%s", (question, from, text) => {
    const { kind, text: answer, sources } = ask(question, chat(from, text));
    expect(answer).toContain(text.slice(0, 25));
    expect(answer).toContain(`${from} wrote`);
    expect(kind).toBe("excerpt");
    expect(sources).toHaveLength(1);
  });

  it("goes by the newest message", () => {
    const { text } = ask(
      "When will Rob arrive?",
      chat("Rob Tan", "should be with you about 6pm", "2026-12-23T09:00:00Z"),
      chat("Rob Tan", "should be with you about 8pm", "2026-12-23T17:00:00Z"),
    );
    expect(text).toContain("8pm");
  });
});

describe("what no message says", () => {
  it.each([
    ["When will Rob arrive?", "Rob Tan", "Will you be with your mum by 8pm?"],
    ["When will Rob arrive?", "Sue Tan", "should be with you about 8pm"],
    ["When will Rob arrive?", "Rob Tan", "I might be there by 8pm, not sure"],
    ["What is Isla allergic to?", "Meg Fox", "Jude can't do shellfish btw"],
    ["Is Ravi coming on New Year's Eve?", "Ravi Shah", "Count me in for Boxing Day"],
    ["When is Tess moving house?", "Tess Bell", "we have moved the sofa on friday"],
  ])("%s with %s: %s", (question, from, text) => {
    expect(ask(question, chat(from, text)).text).not.toContain(text.slice(0, 20));
  });
});
