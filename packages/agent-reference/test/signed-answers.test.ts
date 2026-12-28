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

it("keeps a claim that never needed the link that ended", () => {
  // S carries only A. R carries A, which also passes through S, and B, which does not.
  const chain = [
    { ...inUse, claims: ["A"] },
    { ...inUse, name: "R for P", key: "S's key" },
  ];
  const without = (issuer: string, claim: string) => signed([issuer, [claim], "P", 20, null]);
  const left = (...answers: SignedAnswer[]) =>
    stillBacked(chain, answers)?.map(({ name, claims }) => [name, ...claims]);
  expect(left(without("S", "A"))).toEqual([["R for P", "B"]]);
  expect(left(without("R", "A"))).toEqual([["R for P", "B"]]);
  expect(left(without("R", "B"))).toEqual([
    ["S for P", "A"],
    ["R for P", "A"],
  ]);
  expect(left(without("S", "A"), without("R", "B"))).toBeUndefined();
  // S does not speak for B in this chain.
  expect(left(without("S", "B"))).toEqual([
    ["S for P", "A"],
    ["R for P", "A", "B"],
  ]);
});

/** All that a memory of this size can be asked afterwards, for K in answers signed at any time. */
function verdicts(rows: readonly Row[], limit: number) {
  const seen = new SignedAnswers(limit);
  // One link for each claim, as the memory may keep one and forget the other.
  const uses = [5, 10, 15, 20, 25].flatMap((minute) =>
    ["S for P", "T for P"].flatMap((name) =>
      all.map((claim) => ({ name, claims: [claim], issuedAt: at(minute), key: "K" })),
    ),
  );
  // Replies bound before all of this, which hear of each answer and of what was forgotten for it.
  const bound = new Map(uses.map((used) => [used, stillBacked([used], [])]));
  for (const row of rows) {
    const answer = signed(row);
    seen.add(answer);
    for (const [used, backing] of bound)
      bound.set(used, backing && stillBacked(backing, [answer], seen.forgotten));
  }
  return {
    seen,
    state: uses.map((used) => ({
      ...used,
      ends: seen.ends(used).length > 0,
      usable: seen.left([used]) !== undefined,
      bound: bound.get(used) !== undefined,
      latest: seen.latest(used.name, used.claims[0] as string),
    })),
  };
}

it("gives one result at its limit, whatever the order of arrival", () => {
  // The first list covers A and B. The later one is about B.
  const rows: Row[] = [
    ["S", all, "P", 10, ["K"]],
    ["S", ["B"], "P", 20, ["L"]],
  ];
  for (const order of orders(rows)) {
    const { seen } = verdicts(order, 1);
    expect(seen.ends(inUse)).toEqual(["B"]);
    // The answer on A was forgotten, so K is not used for A from memory either.
    expect(seen.left([inUse])).toBeUndefined();
    expect(stillBacked([inUse], order.map(signed), seen.forgotten)).toBeUndefined();
    // With room for both, A stays.
    expect(verdicts(order, 2).seen.left([inUse])?.[0]?.claims).toEqual(["A"]);
  }
});

it("never uses a key from memory after an answer that ended it was forgotten", () => {
  const rows: Row[] = [
    ["S", ["A"], "P", 10, ["K"]],
    ["S", ["A"], "P", 15, ["L"]],
    ["S", ["A"], "P", 25, ["K", "L"]],
    ["T", all, "P", 20, ["K"]],
    ["T", ["A"], "P", 5, null],
    ["S", ["B"], "P", 20, ["K"]],
  ];
  const full = verdicts(rows, 100).state;
  for (const limit of [1, 2, 3, 4]) {
    const { state: first } = verdicts(rows, limit);
    // A reply bound to a key ends when the key is no longer used from memory.
    for (const { bound, usable, ...used } of first)
      expect(bound, `limit ${limit}, ${JSON.stringify(used)}`).toBe(usable);
    for (const order of orders(rows)) expect(verdicts(order, limit).state).toEqual(first);
    // Forgetting only takes away: what may be used is also usable with a full memory.
    for (const [i, { usable }] of first.entries())
      if (usable) expect(full[i]?.usable, `limit ${limit}, use ${i}`).toBe(true);
  }
});

it("ends a bound reply at the cutoff, whichever answer was forgotten for the other", () => {
  const used = { ...inUse, claims: ["A"], issuedAt: at(10) };
  const rows: Row[] = [
    ["S", ["A"], "P", 30, ["K"]],
    ["T", ["A"], "P", 20, ["K"]],
  ];
  for (const order of orders(rows)) {
    const seen = new SignedAnswers(1);
    for (const row of [["S", ["A"], "P", 10, ["K"]] as Row, ...order]) seen.add(signed(row));
    expect(seen.left([used])).toBeUndefined();
    expect(stillBacked([used], order.map(signed), seen.forgotten)).toBeUndefined();
    // The answer signed after the cutoff still counts.
    const later = { ...used, issuedAt: at(30) };
    expect(stillBacked([later], order.map(signed), seen.forgotten)).toEqual([later]);
  }
});
