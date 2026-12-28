// AUTHORED-BY Claude Opus 5.6 (sst-ans.322)
import { expect, it } from "vitest";
import {
  type AnswerInUse,
  type SignedAnswer,
  SignedAnswers,
  stillBacked,
} from "../src/trust/signed-answers.js";

const at = (minute: number) => `2026-11-13T09:${String(minute).padStart(2, "0")}:00.000Z`;

/** Issuer, claims, purpose, minute signed, and the keys listed or `null` for a withdrawal. */
type Row = readonly [string, readonly string[], string, number, readonly string[] | null];
const signed = ([issuer, claims, purpose, minute, keys]: Row): SignedAnswer => ({
  name: `${issuer} for ${purpose}`,
  claims,
  issuedAt: at(minute),
  ...(keys && { keys }),
});

const orders = <T>(items: readonly T[]): T[][] =>
  items.length < 2
    ? [[...items]]
    : items.flatMap((item, i) =>
        orders(items.filter((_, j) => j !== i)).map((rest) => [item, ...rest]),
      );

// Key K was accepted on the word of register S, for claims A and B and purpose P, signed at 10.
const inUse: AnswerInUse = { name: "S for P", claims: ["A", "B"], issuedAt: at(10), key: "K" };
const all = ["A", "B"];

/** The rule: which claims each set of answers leaves for K, and what S's last word on A lists. */
it.each<[string, readonly Row[], readonly string[], readonly string[] | null | undefined]>([
  ["no other answer", [], all, undefined],
  ["a later list with the key", [["S", all, "P", 20, ["K", "L"]]], all, ["K", "L"]],
  ["a later list without the key", [["S", all, "P", 20, ["L"]]], [], ["L"]],
  ["an earlier list without the key", [["S", all, "P", 9, ["L"]]], all, ["L"]],
  ["a list without the key, signed with it", [["S", all, "P", 10, ["L"]]], [], ["L"]],
  ["a later withdrawal", [["S", all, "P", 20, null]], [], null],
  ["a withdrawal signed with it", [["S", all, "P", 10, null]], [], null],
  ["an earlier withdrawal", [["S", all, "P", 9, null]], all, null],
  ["a later list for one claim", [["S", ["A"], "P", 20, ["L"]]], ["B"], ["L"]],
  ["a later withdrawal of one claim", [["S", ["A"], "P", 20, null]], ["B"], null],
  [
    "one later answer for each claim",
    [
      ["S", ["A"], "P", 20, ["L"]],
      ["S", ["B"], "P", 30, null],
    ],
    [],
    ["L"],
  ],
  ["a later list for claims it does not rest on", [["S", ["C"], "P", 20, ["L"]]], all, undefined],
  ["another issuer's list", [["T", all, "P", 20, ["L"]]], all, undefined],
  ["another issuer's withdrawal", [["T", all, "P", 20, null]], all, undefined],
  ["a list for another purpose", [["S", all, "Q", 20, ["L"]]], all, undefined],
  ["a withdrawal for another purpose", [["S", all, "Q", 20, null]], all, undefined],
  [
    "a list with the key after a withdrawal",
    [
      ["S", all, "P", 15, null],
      ["S", all, "P", 20, ["K"]],
    ],
    [],
    ["K"],
  ],
  [
    "a list with the key after one without it",
    [
      ["S", all, "P", 20, ["L"]],
      ["S", all, "P", 30, ["K", "L"]],
    ],
    [],
    ["K", "L"],
  ],
  [
    "two lists of one time that share no key",
    [
      ["S", all, "P", 20, ["K"]],
      ["S", all, "P", 20, ["L"]],
    ],
    [],
    [],
  ],
  [
    "three lists of one time that share one key",
    [
      ["S", all, "P", 20, ["K", "L"]],
      ["S", all, "P", 20, ["K", "M"]],
      ["S", all, "P", 20, ["K"]],
    ],
    all,
    ["K"],
  ],
  [
    "a list and a withdrawal of one time",
    [
      ["S", all, "P", 20, ["K"]],
      ["S", all, "P", 20, null],
    ],
    [],
    null,
  ],
])("%s", (_, rows, left, last) => {
  for (const order of orders(rows.map(signed))) {
    // All at once, one after another, and from what was seen before.
    const seen = new SignedAnswers();
    let backing: readonly AnswerInUse[] | undefined = [inUse];
    for (const answer of order) {
      seen.add(answer);
      backing = backing && stillBacked(backing, [answer]);
    }
    expect(backing?.[0]?.claims ?? []).toEqual(left);
    expect(stillBacked([inUse], order)?.[0]?.claims ?? []).toEqual(left);
    expect(all.filter((claim) => !seen.ends(inUse).includes(claim))).toEqual(left);
    const latest = seen.latest("S for P", "A");
    expect(latest && (latest.keys ? [...latest.keys].sort() : null)).toEqual(last);
  }
});

it("ends a claim for the whole chain, whichever link it ends in", () => {
  const link = { ...inUse, name: "R for P", key: "S's key" };
  const chain = [link, inUse];
  const without = (issuer: string, claim: string) => signed([issuer, [claim], "P", 20, null]);
  expect(stillBacked(chain, [without("S", "A")])?.map(({ claims }) => claims)).toEqual([
    ["B"],
    ["B"],
  ]);
  expect(stillBacked(chain, [without("S", "A"), without("R", "B")])).toBeUndefined();
});

it("drops the oldest scopes over its limit, except withdrawn ones", () => {
  const seen = new SignedAnswers(2);
  for (const row of [
    ["S", ["A"], "P", 1, null],
    ["S", ["B"], "P", 1, ["K"]],
    ["S", ["C"], "P", 1, ["K"]],
  ] as const)
    seen.add(signed(row));
  expect(["A", "B", "C"].map((claim) => !!seen.latest("S for P", claim))).toEqual([
    true,
    false,
    true,
  ]);
});
