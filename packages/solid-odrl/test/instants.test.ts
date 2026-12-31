// AUTHORED-BY Claude Opus 5.6
//
// dateTime constraints compare exact instants: every fraction digit counts, two spellings of
// one instant are equal, and a value that is not an instant never satisfies a constraint and
// never rules out a prohibition (sst-ans.344).

import { describe, expect, it } from "vitest";
import { constraintSatisfied, couldApply, evaluate } from "../src/evaluate.js";
import { parsePolicy, policyToTurtle } from "../src/policy.js";
import type { OdrlConstraint, OdrlPolicy, OdrlRule } from "../src/types.js";
import { XSD } from "../src/vocab.js";

const RES = "https://alice.example/notes/private.ttl";
const NOW = new Date("2026-06-16T09:00:00.000Z");
const SCALAR_OPERATORS = ["eq", "neq", "gt", "gteq", "lt", "lteq"] as const;
const SET_OPERATORS = ["isAnyOf", "isNoneOf", "isAllOf"] as const;

type Operand = OdrlConstraint["rightOperand"];
type Asserted = string | number | readonly (string | number)[];

const satisfied = (
  dateTime: Asserted | undefined,
  operator: OdrlConstraint["operator"],
  rightOperand: Operand,
  fields: Partial<OdrlConstraint> = {},
) =>
  constraintSatisfied(
    { leftOperand: "dateTime", operator, rightOperand, ...fields },
    { action: "read", ...(dateTime !== undefined && { attributes: { dateTime } }) },
    NOW,
  );

/** The scalar operators that hold when the request instant sorts before/at/after the boundary. */
const HOLDS = {
  before: ["neq", "lt", "lteq"],
  same: ["eq", "gteq", "lteq"],
  after: ["neq", "gt", "gteq"],
} as const;

const held = (request: Asserted, boundary: Operand) =>
  SCALAR_OPERATORS.filter((operator) => satisfied(request, operator, boundary));

it("keeps undecided rules in scope until a constraint or the request rules them out", () => {
  const request = { action: "write", target: RES, agent: "urn:alice" };
  const rule = {
    action: "append",
    constraints: [{ leftOperand: "dateTime", operator: "gt", rightOperand: "2026-01-01T00:00:00" }],
  } as const;
  const policy = { assignee: request.agent };
  expect(couldApply(rule, policy, request, "prohibition", { now: NOW })).toBe(true);
  expect(couldApply(rule, policy, request, "permission", { now: NOW })).toBe(false);
  expect(couldApply(rule, { assignee: "urn:bob" }, request, "prohibition")).toBe(false);
  expect(couldApply({ ...rule, target: "urn:other" }, policy, request, "prohibition")).toBe(false);
  const purpose = { leftOperand: "purpose", operator: "eq", rightOperand: "urn:care" } as const;
  const restricted = { ...rule, constraints: [...rule.constraints, purpose] };
  expect(couldApply(restricted, policy, request, "prohibition")).toBe(true);
  expect(
    couldApply(
      restricted,
      policy,
      { ...request, attributes: { purpose: "urn:other" } },
      "prohibition",
    ),
  ).toBe(false);
});

it.each([
  "2026-06-17",
  "2026-06-17T09:00:00",
])("denies an unreadable duty at %s even when duties are advisory", (rightOperand) => {
  const permission = { type: "permission", action: "read", target: RES } as const;
  const duty = {
    action: "inform",
    constraints: [{ leftOperand: "dateTime", operator: "lt", rightOperand }],
  } as const;
  const policy = {
    id: "urn:policy",
    type: "Set",
    conflict: "perm",
    permissions: [permission],
  } as const;
  const request = {
    action: "read",
    target: RES,
    attributes: { "fulfilled:inform": true },
  } as const;
  for (const rules of [
    { permissions: [permission, { ...permission, duties: [duty] }] },
    { obligations: [duty] },
  ]) {
    expect(evaluate({ ...policy, ...rules }, request, { now: NOW }).decision).toBe("deny");
  }
  const unrelated = { ...permission, target: "urn:other", duties: [duty] };
  expect(
    evaluate({ ...policy, permissions: [permission, unrelated] }, request, { now: NOW }).decision,
  ).toBe("permit");
});

it("blocks an unreadable duty when the permission's purpose is unknown", () => {
  const read = { type: "permission", action: "read", target: RES } as const;
  const policy = {
    id: "urn:policy",
    type: "Set",
    permissions: [
      read,
      {
        ...read,
        constraints: [{ leftOperand: "purpose", operator: "eq", rightOperand: "urn:care" }],
        duties: [
          {
            action: "delete",
            constraints: [{ leftOperand: "dateTime", operator: "lt", rightOperand: "2027-01-01" }],
          },
        ],
      },
    ],
  } as const;
  const request = { action: "read", target: RES } as const;
  expect(evaluate(policy, request, { now: NOW })).toMatchObject({ decision: "deny", duties: [] });
  expect(
    evaluate(policy, { ...request, attributes: { purpose: "urn:other" } }, { now: NOW }).decision,
  ).toBe("permit");
});

describe("dateTime constraints compare exact instants", () => {
  it.each([
    // Boundaries that differ only below a millisecond.
    ["2026-06-16T09:00:00.000Z", "2026-06-16T09:00:00.000000500Z"],
    ["2026-06-16T09:00:00Z", "2026-06-16T09:00:00.0000000001Z"],
    ["2026-06-16T09:00:00.0004Z", "2026-06-16T09:00:00.0005Z"],
    ["2026-06-16T08:59:59.999999999Z", "2026-06-16T09:00:00Z"],
    ["2026-06-16T09:00:00.1231Z", "2026-06-16T09:00:00.12310001Z"],
    ["2026-06-16T09:00:00.00009Z", "2026-06-16T09:00:00.0001Z"],
    // Leading zeros before many digits: Date.parse reads this fraction as .123.
    ["2026-06-16T09:00:00.0001234567890Z", "2026-06-16T09:00:00.001Z"],
    // Before the epoch, a later fraction is still a later instant.
    ["1969-12-31T23:59:59.9990001Z", "1969-12-31T23:59:59.9990002Z"],
    // Offsets, with and without a sub-millisecond difference.
    ["2026-06-16T10:00:00.0000001+01:00", "2026-06-16T09:00:00.0000002Z"],
    ["2026-06-16T09:00:00+14:00", "2026-06-16T09:00:00-14:00"],
    ["2026-06-16T09:00:00.9999+00:01", "2026-06-16T09:00:00Z"],
    // Fractions of any length.
    [`2026-06-16T09:00:00.${"0".repeat(20)}1Z`, `2026-06-16T09:00:00.${"0".repeat(20)}2Z`],
    // Seconds are optional, and a date is its midnight in UTC.
    ["2026-06-16T08:59Z", "2026-06-16T09:00Z"],
    ["2026-06-15T23:59:59.9999999Z", "2026-06-16Z"],
    ["2026-06-16Z", "2026-06-16T00:00:00.0000001Z"],
    ["2026-12-31T23:59:59.9999Z", "2026-12-31T24:00:00Z"],
  ])("orders %s before %s", (earlier, later) => {
    expect(held(earlier, later)).toEqual(HOLDS.before);
    expect(held(later, earlier)).toEqual(HOLDS.after);
    expect(SET_OPERATORS.map((operator) => satisfied(earlier, operator, [later]))).toEqual([
      false,
      true,
      false,
    ]);
  });

  it.each([
    ["2026-06-16T09:00:00Z", "2026-06-16T09:00:00+00:00"],
    ["2026-06-16T09:00:00Z", "2026-06-16T09:00:00-00:00"],
    ["2026-06-16T09:00:00Z", "2026-06-16T09:00Z"],
    ["2026-06-16T09:00:00.5Z", "2026-06-16T10:00:00.500000000+01:00"],
    ["2026-06-16T09:00:00.0000005Z", "2026-06-16T05:00:00.00000050-04:00"],
    ["2026-12-31T24:00:00Z", "2027-01-01T00:00:00Z"],
    ["2026-12-31T24:00:00.0000Z", "2026-12-31T23:00:00-01:00"],
    ["2028-02-29T00:00:00Z", "2028-02-29Z"],
    ["2026-06-16+01:00", "2026-06-15T23:00:00Z"],
    ["2026-06-16Z", "2026-06-16+00:00"],
  ])("treats %s and %s as one instant", (a, b) => {
    expect(held(a, b)).toEqual(HOLDS.same);
    expect(held(b, a)).toEqual(HOLDS.same);
    expect(SET_OPERATORS.map((operator) => satisfied(a, operator, [b]))).toEqual([
      true,
      false,
      true,
    ]);
  });

  it("reads a very long fraction exactly", () => {
    const at = (fraction: string) => `2026-06-16T09:00:00.${fraction}Z`;
    const zeros = "0".repeat(100_000);
    expect(held(at(`${zeros}1`), at(`${zeros}2`))).toEqual(HOLDS.before);
    expect(held(at("9".repeat(100_000)), "2026-06-16T09:00:01Z")).toEqual(HOLDS.before);
    expect(held(at(zeros), "2026-06-16T09:00:00Z")).toEqual(HOLDS.same);
  });

  it("uses the evaluation clock when the request asserts no dateTime", () => {
    expect(satisfied(undefined, "lt", "2026-06-16T09:00:00.0000005Z")).toBe(true);
    expect(satisfied(undefined, "gteq", "2026-06-16T09:00:00.0000005Z")).toBe(false);
    expect(satisfied(undefined, "gteq", "2026-06-16T09:00:00Z")).toBe(true);
  });

  it("applies to any operand with a temporal datatype", () => {
    const at = (value: string, right: string, datatype: string) =>
      constraintSatisfied(
        { leftOperand: "event", operator: "lt", rightOperand: right, datatype },
        { action: "read", attributes: { event: value } },
        NOW,
      );
    const [a, b] = ["2026-06-16T09:00:00.0000001Z", "2026-06-16T09:00:00.0000002Z"];
    expect(at(a, b, `${XSD}dateTime`)).toBe(true);
    expect(at(b, a, `${XSD}dateTime`)).toBe(false);
    expect(at("2026-06-15Z", "2026-06-16Z", `${XSD}date`)).toBe(true);
    expect(at("2026-06-15Z", "2026-06-16", `${XSD}date`)).toBe(false);
    expect(at("2026-06-15", "2026-06-16Z", `${XSD}date`)).toBe(false);
    // Without a temporal datatype the operand is still compared as text.
    expect(at("a", "b", `${XSD}string`)).toBe(true);
  });

  it("hands over between two rules at a sub-millisecond boundary without a gap or an overlap", () => {
    const boundary = "2026-06-16T09:00:00.000000500Z";
    const rule = (id: string, operator: "lt" | "gteq"): OdrlRule => ({
      type: "permission",
      id,
      action: "read",
      target: RES,
      constraints: [{ leftOperand: "dateTime", operator, rightOperand: boundary }],
    });
    const policy: OdrlPolicy = {
      id: "https://alice.example/policy",
      permissions: [
        rule("https://alice.example/old", "lt"),
        rule("https://alice.example/new", "gteq"),
      ],
    };
    const matched = (dateTime: string) =>
      evaluate(
        policy,
        { action: "read", target: RES, attributes: { dateTime } },
        { now: NOW },
      ).matchedPermissions.map(({ id }) => id);
    expect(matched("2026-06-16T09:00:00.000Z")).toEqual(["https://alice.example/old"]);
    expect(matched("2026-06-16T09:00:00.000000499Z")).toEqual(["https://alice.example/old"]);
    expect(matched("2026-06-16T09:00:00.0000005Z")).toEqual(["https://alice.example/new"]);
    expect(matched("2026-06-16T09:00:00.000000501Z")).toEqual(["https://alice.example/new"]);
  });

  it("keeps every digit of a boundary through Turtle", async () => {
    const boundary = "2026-06-16T09:00:00.000000500Z";
    const policy: OdrlPolicy = {
      id: "https://alice.example/policy",
      permissions: [
        {
          type: "permission",
          action: "read",
          target: RES,
          constraints: [{ leftOperand: "dateTime", operator: "lt", rightOperand: boundary }],
        },
      ],
    };
    const read = await parsePolicy(await policyToTurtle(policy), "text/turtle", policy.id);
    expect(read?.permissions?.[0]?.constraints?.[0]?.rightOperand).toBe(boundary);
    expect(
      evaluate(read as OdrlPolicy, { action: "read", target: RES }, { now: NOW }).decision,
    ).toBe("permit");
  });
});

describe("a value that is not an instant satisfies nothing", () => {
  const Unreadable: [string, Operand][] = [
    ["text", "not a date"],
    ["text ending in a number", "garbage 1"],
    ["the empty string", ""],
    ["a day-first date", "31/12/2026"],
    ["a spelled-out date", "Dec 31 2026"],
    ["a date without a zone", "2026-06-16"],
    ["a dateTime without a zone", "2026-06-16T09:00:00.0000001"],
    ["a year", "2026"],
    ["a month", "2026-12"],
    ["a day that does not exist", "2026-02-30T00:00:00Z"],
    ["a leap day in a common year", "2027-02-29"],
    ["month 13", "2026-13-01T00:00:00Z"],
    ["hour 25", "2026-12-31T25:00:00Z"],
    ["a time after 24:00:00", "2026-12-31T24:00:01Z"],
    ["a fraction after 24:00:00", "2026-12-31T24:00:00.0000001Z"],
    ["a leap second", "2026-12-31T23:59:60Z"],
    ["an empty fraction", "2026-12-31T00:00:00.Z"],
    ["an offset beyond 14 hours", "2026-12-31T00:00:00+14:01"],
    ["an offset without a colon", "2026-12-31T00:00:00+0100"],
    ["surrounding space", " 2026-12-31T00:00:00Z"],
    ["a trailing newline", "2026-12-31T00:00:00Z\n"],
    ["a five-digit year", "12026-12-31T00:00:00Z"],
    ["epoch milliseconds", 1_800_000_000_000],
    ["a small number", 5],
    ["no value", []],
  ];

  it.each(Unreadable)("as a boundary: %s", (_name, boundary) => {
    const operators = [...SCALAR_OPERATORS, ...SET_OPERATORS];
    const asserted = "2026-06-16T09:00:00Z";
    expect(operators.filter((operator) => satisfied(asserted, operator, boundary))).toEqual([]);
    expect(operators.filter((operator) => satisfied(undefined, operator, boundary))).toEqual([]);
  });

  it.each(
    Unreadable.filter(([, value]) => !Array.isArray(value)),
  )("as the asserted time: %s", (_name, value) => {
    const operators = [...SCALAR_OPERATORS, ...SET_OPERATORS];
    expect(
      operators.filter((operator) =>
        satisfied(value as Asserted, operator, "2026-12-31T00:00:00Z"),
      ),
    ).toEqual([]);
    // Not even when both sides are the same text.
    expect(operators.filter((operator) => satisfied(value as Asserted, operator, value))).toEqual(
      [],
    );
  });

  it("decides a set by its readable members and leaves the rest undecided", () => {
    const now = "2026-06-16T09:00:00Z";
    expect(satisfied(now, "isAnyOf", ["nonsense", now])).toBe(true);
    expect(satisfied(now, "isAnyOf", ["nonsense", "2026-06-17Z"])).toBe(false);
    expect(satisfied(now, "isNoneOf", ["2026-06-17Z", "2026-06-18Z"])).toBe(true);
    expect(satisfied(now, "isNoneOf", ["nonsense", "2026-06-17Z"])).toBe(false);
    expect(satisfied(now, "isAllOf", [now, "nonsense"])).toBe(false);
    expect(satisfied([now, "nonsense"], "isAllOf", [now])).toBe(true);
  });

  const decide = (
    type: "permission" | "prohibition",
    boundary: Operand,
    dateTime?: string,
    conflict: "perm" | "prohibit" = "prohibit",
  ) => {
    const open: OdrlRule = { type: "permission", action: "read", target: RES };
    const timed = (operator: "lteq" | "gteq"): OdrlRule => ({
      type,
      action: "read",
      target: RES,
      constraints: [{ leftOperand: "dateTime", operator, rightOperand: boundary }],
    });
    return (["lteq", "gteq"] as const).map(
      (operator) =>
        evaluate(
          type === "permission"
            ? { id: "p", permissions: [timed(operator)] }
            : { id: "p", conflict, permissions: [open], prohibitions: [timed(operator)] },
          { action: "read", target: RES, ...(dateTime && { attributes: { dateTime } }) },
          { now: NOW },
        ).decision,
    );
  };

  it.each([
    "2026-06-17",
    "2026-06-17T09:00:00",
  ])("leaves %s undecided even under odrl:perm", (boundary) => {
    expect(decide("permission", boundary)).toEqual(["notApplicable", "notApplicable"]);
    expect(decide("prohibition", boundary, undefined, "perm")).toEqual(["deny", "deny"]);
  });

  it("never lets an unreadable deadline permit", () => {
    expect(decide("permission", "not a date")).toEqual(["notApplicable", "notApplicable"]);
    expect(decide("permission", "2026-02-30T00:00:00Z")).toEqual([
      "notApplicable",
      "notApplicable",
    ]);
    expect(decide("permission", "2026-12-31T00:00:00Z", "soon")).toEqual([
      "notApplicable",
      "notApplicable",
    ]);
  });

  it("denies when an unreadable time leaves a prohibition undecided", () => {
    expect(decide("prohibition", "not a date")).toEqual(["deny", "deny"]);
    expect(decide("prohibition", "2026-12-31T00:00:00Z", "soon")).toEqual(["deny", "deny"]);
    // A readable time decides the prohibition.
    expect(decide("prohibition", "2026-06-01T00:00:00Z")).toEqual(["permit", "deny"]);
    // A permission that wins every conflict wins whether or not the prohibition applies.
    expect(decide("prohibition", "not a date", undefined, "perm")).toEqual(["permit", "permit"]);
  });

  it("does not deny when another constraint rules the prohibition out", () => {
    const result = evaluate(
      {
        id: "p",
        permissions: [{ type: "permission", action: "read", target: RES }],
        prohibitions: [
          {
            type: "prohibition",
            action: "read",
            target: RES,
            constraints: [
              { leftOperand: "dateTime", operator: "lt", rightOperand: "not a date" },
              { leftOperand: "purpose", operator: "eq", rightOperand: "marketing" },
            ],
          },
        ],
      },
      { action: "read", target: RES, attributes: { purpose: "care" } },
      { now: NOW },
    );
    expect(result.decision).toBe("permit");
  });

  it("does not count a duty as fulfilled on an unreadable deadline", () => {
    const result = evaluate(
      {
        id: "p",
        permissions: [
          {
            type: "permission",
            action: "read",
            target: RES,
            duties: [
              {
                action: "delete",
                constraints: [
                  { leftOperand: "dateTime", operator: "lteq", rightOperand: "whenever" },
                ],
              },
            ],
          },
        ],
      },
      { action: "read", target: RES, attributes: { "fulfilled:delete": true } },
      { now: NOW, requireDuties: true },
    );
    expect(result.decision).toBe("deny");
  });
});
