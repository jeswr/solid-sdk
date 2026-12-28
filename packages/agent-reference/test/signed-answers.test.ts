// AUTHORED-BY Claude Opus 5.6 (sst-ans.322)
import { expect, it } from "vitest";
import {
  type AnswerInUse,
  endsAnswer,
  type SignedAnswer,
  SignedAnswers,
} from "../src/trust/signed-answers.js";

const at = (minute: number) => `2026-11-13T09:${String(minute).padStart(2, "0")}:00.000Z`;
const lists = (minute: number, keys: string[], name = "mortgages"): SignedAnswer => ({
  name,
  issuedAt: at(minute),
  keys,
});
const withdraws = (minute: number, name = "mortgages"): SignedAnswer => ({
  name,
  issuedAt: at(minute),
});
const uses = (minute: number, key = "A", name = "mortgages"): AnswerInUse => ({
  name,
  issuedAt: at(minute),
  key,
});

const orders = <T>(items: readonly T[]): T[][] =>
  items.length < 2
    ? [[...items]]
    : items.flatMap((item, i) =>
        orders(items.filter((_, j) => j !== i)).map((rest) => [item, ...rest]),
      );

it.each<[string, readonly SignedAnswer[], AnswerInUse, boolean]>([
  ["nothing newer", [lists(10, ["A"])], uses(10), false],
  ["a later withdrawal", [withdraws(20)], uses(10), true],
  ["a withdrawal signed at the same time", [withdraws(10)], uses(10), true],
  ["an earlier withdrawal", [withdraws(9)], uses(10), false],
  ["a later withdrawal of another scope", [withdraws(20, "loans")], uses(10), false],
  ["a later list without the key", [lists(20, ["B"])], uses(10), true],
  ["a later list with the key", [lists(20, ["A", "B"])], uses(10), false],
  ["a list without the key, signed at the same time", [lists(10, ["B"])], uses(10), false],
  ["an earlier list without the key", [lists(9, ["B"])], uses(10), false],
  ["a later list of another scope", [lists(20, ["B"], "loans")], uses(10), false],
  [
    "a withdrawal, for an answer signed after it",
    [lists(20, ["A"]), withdraws(15)],
    uses(20),
    false,
  ],
  ["a withdrawal and a later list with the key", [lists(20, ["A"]), withdraws(15)], uses(10), true],
  [
    "two later lists, one without the key",
    [lists(20, ["B"]), lists(30, ["A", "B"])],
    uses(10),
    true,
  ],
  [
    "two lists of one time, one without the key",
    [lists(20, ["A"]), lists(20, ["B"])],
    uses(10),
    true,
  ],
  [
    "a withdrawal between two lists, for the other key",
    [lists(10, ["A", "B"]), withdraws(15), lists(20, ["A"])],
    uses(10, "B"),
    true,
  ],
])("%s: %#", (_, answers, used, ended) => {
  expect(answers.some((answer) => endsAnswer(answer, used))).toBe(ended);
  for (const order of orders(answers)) {
    const seen = new SignedAnswers();
    for (const answer of order) seen.add(answer);
    expect(seen.ends(used), order.map(({ issuedAt }) => issuedAt).join()).toBe(ended);
  }
});

it.each<[string, readonly SignedAnswer[], SignedAnswer | undefined]>([
  ["none", [lists(10, ["A"], "loans")], undefined],
  ["a list after a withdrawal", [withdraws(9), lists(10, ["A"])], lists(10, ["A"])],
  ["a withdrawal after a list", [lists(9, ["A"]), withdraws(10)], withdraws(10)],
  ["a withdrawal of the same time as a list", [lists(10, ["A"]), withdraws(10)], withdraws(10)],
])("finds the answer signed last, in any order of arrival: %s", (_, answers, latest) => {
  for (const order of orders(answers)) {
    const seen = new SignedAnswers();
    for (const answer of order) seen.add(answer);
    expect(seen.latest("mortgages")).toEqual(latest);
  }
});

it("drops the oldest scopes over its limit, except withdrawn ones", () => {
  const seen = new SignedAnswers(2);
  for (const answer of [withdraws(1), lists(1, ["A"], "one"), lists(1, ["A"], "two")])
    seen.add(answer);
  expect(["mortgages", "one", "two"].map((name) => !!seen.latest(name))).toEqual([
    true,
    false,
    true,
  ]);
});
