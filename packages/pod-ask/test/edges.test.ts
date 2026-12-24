// AUTHORED-BY Claude Opus 5.6
/** The limits that an answer states, and the parts of it that depend on the clock. */
import { describe, expect, it } from "vitest";
import { type AnswerOptions, answerQuestion, type PodItem } from "../src/index.js";
import { make, options, pod } from "./pod.js";
import { trapPod } from "./trap-pod.js";

const text = (
  question: string,
  items: readonly PodItem[] = trapPod,
  extra: Partial<AnswerOptions> = {},
) => answerQuestion(question, items, { ...options, ...extra }).text;

describe("repeating events", () => {
  it("are only spoken for on the days that they were read for", () => {
    const limit = "Repeating events were only read up to Wednesday 24 February 2027";
    expect(text("Am I free on 3 March 2027?")).toContain(limit);
    expect(text("Am I free on 3 March 2027?")).not.toMatch(/you (?:are|look) free/iu);
    expect(text("What did I do in August 2026?")).toContain("only read from Thursday 24 September");
    expect(text("Am I free tomorrow evening?")).not.toContain("only read");
  });
});

describe("a journey in another zone", () => {
  const flight = make("booking", "Flight to Auckland", {
    start: "2027-01-08T09:30:00+13:00",
    end: "2027-01-08T12:15:00+13:00",
    also: { type: "flight", to: "Auckland" },
  });
  it("says that its times are the reader's, only when they differ from the ticket", () => {
    expect(text("When do I fly to Auckland?", [flight])).toContain("(your time)");
    expect(
      text("When do I fly to Auckland?", [flight], { timeZone: "Pacific/Auckland" }),
    ).not.toContain("your time");
  });
});

describe("29 February", () => {
  const items = [
    make("contact", "Ida Moss", { also: { birthday: "2000-02-29" } }),
    make("event", "Leap dinner", { start: "2028-02-29" }),
  ];
  it("is the coming one that exists", () => {
    expect(text("What is on 29 February?", items)).toContain("Tuesday 29 February 2028");
    expect(text("What is on 29 February 2027?", items)).toContain("There is no such date");
  });
  it("comes round for a birthday every year", () => {
    expect(text("Whose birthday is in February?", items)).toContain(
      "29 February, a day that 2027 does not have",
    );
  });
});

describe("the index of a pod", () => {
  it("is used again a minute later, and still answers by the new clock", () => {
    let reads = 0;
    const watched = pod.map(
      (item) =>
        new Proxy(item, {
          get(target, key) {
            if (key === "text") reads++;
            return Reflect.get(target, key);
          },
        }),
    );
    text("When is dinner with Maya?", watched);
    const first = reads;
    text("When is dinner with Maya?", watched, { now: new Date("2026-12-23T12:01:00Z") });
    expect(reads - first).toBeLessThan(first / 2);
    const later = { now: new Date("2026-12-24T12:00:00Z") };
    expect(text("When is dinner with Maya?", watched, later)).toContain("yesterday");
  });
});

describe("what was left out of an answer", () => {
  it("is named as it was typed, and given to the page", () => {
    const answer = answerQuestion("Isn't the launch on Thursday?", trapPod, options);
    expect(answer.unchecked).toEqual(["Isn't"]);
    expect(answer.kind).toBe("excerpt");
    expect(answer.text).toMatch(/^I couldn't take “Isn't” into account/u);
  });
  it("is not there when every word was used", () => {
    const answer = answerQuestion("Is the launch on Thursday?", trapPod, options);
    expect(answer).not.toHaveProperty("unchecked");
  });
});
