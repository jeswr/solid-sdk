// AUTHORED-BY Claude Opus 5.6
//
// A request value that is missing, malformed or multi-valued never decides in the
// request's favour: a permission needs it to comply, a prohibition needs it to be
// ruled out.

import { describe, expect, it } from "vitest";
import {
  type EvaluateOptions,
  evaluate,
  evaluateDelegated,
  LEFT_OPERANDS,
  type OdrlConstraint,
  type OdrlPolicy,
  type OdrlRule,
  type RequestContext,
  recordEvaluation,
} from "../src/index.js";

const NOW = new Date("2026-12-24T12:00:00Z");
const OPTIONS: EvaluateOptions = { now: NOW };
const OWNER = "https://owner.example/#me";
const A = "https://a.example/#me";
const B = "https://b.example/#me";
const OK = "urn:x:ok";
const EVE = "urn:x:eve";
const XSD = "http://www.w3.org/2001/XMLSchema#";

type Attributes = NonNullable<RequestContext["attributes"]>;
type Operator = OdrlConstraint["operator"];
type Left = OdrlConstraint["leftOperand"];
const con = (
  leftOperand: Left,
  operator: Operator,
  rightOperand: OdrlConstraint["rightOperand"],
  datatype?: string,
): OdrlConstraint => ({
  leftOperand,
  operator,
  rightOperand,
  ...(datatype !== undefined && { datatype }),
});
const permit = (...constraints: OdrlConstraint[]): OdrlRule => ({
  type: "permission",
  action: "read",
  constraints,
});
const forbid = (...constraints: OdrlConstraint[]): OdrlRule => ({
  type: "prohibition",
  action: "read",
  constraints,
});
const request = (attributes?: Attributes, action: RequestContext["action"] = "read") => ({
  agent: B,
  action,
  ...(attributes !== undefined && { attributes }),
});
const allowed = (constraint: OdrlConstraint, attributes?: Attributes) =>
  evaluate({ id: "urn:p", permissions: [permit(constraint)] }, request(attributes), OPTIONS)
    .decision === "permit";
const blocked = (constraint: OdrlConstraint, attributes?: Attributes) =>
  evaluate(
    { id: "urn:p", permissions: [permit()], prohibitions: [forbid(constraint)] },
    request(attributes),
    OPTIONS,
  ).decision === "deny";

const suppliable = LEFT_OPERANDS.filter((operand) => operand !== "dateTime");

describe("a prohibition on a value the request leaves out", () => {
  it.each(suppliable)("denies when %s is missing or only a flag", (operand) => {
    const c = con(operand, "neq", "urn:x:allowed");
    expect(blocked(c)).toBe(true);
    expect(blocked(c, { [operand]: true })).toBe(true);
    expect(blocked(c, { [operand]: [] })).toBe(true);
    expect(blocked(c, { [operand]: "urn:x:allowed" })).toBe(false);
  });

  it("reads the clock for dateTime", () => {
    expect(blocked(con("dateTime", "gt", "2026-01-01T00:00:00Z"))).toBe(true);
    expect(blocked(con("dateTime", "gt", "2027-01-01T00:00:00Z"))).toBe(false);
  });

  it("does not deny when another condition already rules it out", () => {
    const policy: OdrlPolicy = {
      id: "urn:p",
      permissions: [permit()],
      prohibitions: [forbid(con("purpose", "eq", "urn:x:ads"), con("count", "gt", 5))],
    };
    expect(evaluate(policy, request({ count: 1 }), OPTIONS).decision).toBe("permit");
    expect(evaluate(policy, request({ count: 9 }), OPTIONS).decision).toBe("deny");
    expect(evaluate(policy, request(), OPTIONS).decision).toBe("deny");
    for (const other of [{ action: "delete" }, { target: "urn:x:t" }, { assignee: A }] as const) {
      const rule = { ...forbid(con("purpose", "eq", "urn:x:ads")), ...other };
      expect(evaluate({ ...policy, prohibitions: [rule] }, request(), OPTIONS).decision).toBe(
        "permit",
      );
    }
  });

  it("explains itself without claiming a match", () => {
    const result = evaluate(
      { id: "urn:p", permissions: [permit()], prohibitions: [forbid(con("purpose", "eq", OK))] },
      request(),
      OPTIONS,
    );
    expect(result).toMatchObject({ decision: "deny", matchedProhibitions: [], conflict: false });
    expect(result.reason).toMatch(/does not supply/);
  });

  it("follows the conflict strategy when that settles the answer either way", () => {
    const policy: OdrlPolicy = {
      id: "urn:p",
      permissions: [permit()],
      prohibitions: [forbid(con("purpose", "eq", "urn:x:ads"))],
    };
    for (const conflict of [undefined, "prohibit", "invalid"] as const) {
      expect(evaluate({ ...policy, conflict }, request(), OPTIONS).decision).toBe("deny");
    }
    expect(evaluate({ ...policy, conflict: "perm" }, request(), OPTIONS).decision).toBe("permit");
    expect(
      evaluate({ ...policy, conflict: "perm", permissions: [] }, request(), OPTIONS).decision,
    ).toBe("deny");
  });
});

describe("in a delegation chain", () => {
  const root = (extra: Partial<OdrlPolicy> = {}): OdrlPolicy => ({
    id: "urn:root",
    type: "Agreement",
    assigner: OWNER,
    permissions: [
      { type: "permission", action: "grantUse", assignee: A },
      { type: "permission", action: "read" },
    ],
    ...extra,
  });
  const leaf = (extra: Partial<OdrlPolicy> = {}): OdrlPolicy => ({
    id: "urn:leaf",
    type: "Agreement",
    assigner: A,
    assignee: B,
    delegatedUnder: "urn:root",
    permissions: [{ type: "permission", action: "read" }],
    ...extra,
  });
  const run = (chain: OdrlPolicy[], attributes?: Attributes) =>
    evaluateDelegated(chain, request(attributes), { now: NOW }).decision;

  it.each(
    suppliable.filter((operand) => operand !== "delegationDepth"),
  )("denies at every hop when %s is missing", (operand) => {
    const c = con(operand, "neq", "urn:x:allowed");
    const supplied = { [operand]: "urn:x:allowed" };
    for (const conflict of [undefined, "perm"] as const) {
      for (const prohibition of [
        forbid(c),
        { ...forbid(c), assignee: A },
        { ...forbid(c), assignee: B },
        { ...forbid(c), action: "grantUse" as const },
      ]) {
        const strict = root({ conflict, prohibitions: [prohibition] });
        expect(run([strict, leaf()])).toBe("deny");
        expect(run([strict, leaf()], supplied)).toBe("permit");
      }
      const strict = leaf({ conflict, prohibitions: [forbid(c)] });
      expect(run([root(), strict])).toBe("deny");
      expect(run([root(), strict], supplied)).toBe("permit");
    }
  });

  it("denies a missing and a wrong value alike, and permits the right one", () => {
    const strict = root({ prohibitions: [forbid(con("purpose", "neq", "urn:x:care"))] });
    expect(run([strict, leaf()])).toBe("deny");
    expect(run([strict, leaf()], { purpose: "urn:x:ads" })).toBe("deny");
    expect(run([strict, leaf()], { purpose: "urn:x:care" })).toBe("permit");
  });
});

describe("values that cannot be compared", () => {
  it.each<[string, OdrlConstraint, Attributes | undefined]>([
    ["an expiry in another format", con("dateTime", "lteq", "31.12.2025"), undefined],
    ["an expiry in words", con("dateTime", "lteq", "end of 2025"), undefined],
    [
      "an expiry on a day that does not exist",
      con("dateTime", "lteq", "2027-02-30T00:00:00Z"),
      undefined,
    ],
    ["an expiry that is a number", con("dateTime", "lteq", 2027), undefined],
    [
      "a request time in words",
      con("dateTime", "neq", "2026-01-01T00:00:00Z"),
      { dateTime: "now" },
    ],
    ["a grouped count", con("count", "lteq", 5), { count: "1,000" }],
    ["a count that is not a number", con("count", "neq", 5), { count: "lots" }],
    ["a count typed as text", con("count", "neq", "5", `${XSD}integer`), { count: "lots" }],
    ["an infinite count", con("count", "gteq", 5), { count: Number.POSITIVE_INFINITY }],
    ["a count that is NaN", con("count", "neq", 5), { count: Number.NaN }],
    ["an amount ordered as text", con("count", "lt", "few"), { count: "a few" }],
    ["text ordered against a number", con("purpose", "gt", 5), { purpose: "urn:x:a" }],
    ["a number ordered against text", con("purpose", "gt", "5a"), { purpose: 9 }],
    [
      "two infinite amounts",
      con("purpose", "gteq", Number.POSITIVE_INFINITY),
      { purpose: Number.POSITIVE_INFINITY },
    ],
    [
      "an ordering over another datatype",
      con("purpose", "gt", "PT1H", `${XSD}duration`),
      { purpose: "PT2H" },
    ],
    ["an ordering over durations", con("elapsedTime", "lteq", "P1D"), { elapsedTime: "PT99H" }],
    ["an ordering against several bounds", con("count", "lteq", [5, 10]), { count: 3 }],
    ["equality with several values", con("recipient", "eq", [OK, EVE]), { recipient: OK }],
    ["an empty allowlist", con("recipient", "isAllOf", []), { recipient: EVE }],
    ["an empty blocklist", con("recipient", "isNoneOf", []), { recipient: EVE }],
    ["an empty request list", con("recipient", "isNoneOf", [EVE]), { recipient: [] }],
    ["an unknown operator", con("recipient", "hasPart" as Operator, OK), { recipient: OK }],
  ])("neither permit nor escape a prohibition: %s", (_, c, attributes) => {
    expect(allowed(c, attributes)).toBe(false);
    expect(blocked(c, attributes)).toBe(true);
  });

  it.each<[string, OdrlConstraint, Attributes | undefined]>([
    ["an instant", con("dateTime", "lteq", "2027-01-01T00:00:00Z"), undefined],
    [
      "an instant with an offset",
      con("dateTime", "lteq", "2026-12-24T13:00:00.5+01:00"),
      undefined,
    ],
    ["a local dateTime", con("dateTime", "lteq", "2027-01-01T00:00:00"), undefined],
    ["a date", con("dateTime", "lt", "2027-01-01", `${XSD}date`), undefined],
    ["29 February in a leap year", con("dateTime", "gt", "2024-02-29T00:00:00Z"), undefined],
    [
      "a date on another operand",
      con("elapsedTime", "lt", "2027-01-01", `${XSD}date`),
      { elapsedTime: "2026-01-01" },
    ],
    ["a count", con("count", "lteq", 5), { count: 5 }],
    ["a count supplied as text", con("count", "lteq", 5), { count: "5" }],
    ["an order of plain text", con("purpose", "lt", "urn:x:z"), { purpose: "urn:x:a" }],
    ["an order of declared text", con("purpose", "gt", "a", `${XSD}string`), { purpose: "b" }],
    ["text on both sides", con("purpose", "eq", "research"), { purpose: "research" }],
    ["other text", con("purpose", "neq", "research"), { purpose: "care" }],
    ["one value in a list", con("recipient", "eq", OK), { recipient: [OK] }],
    ["one bound in a list", con("count", "lteq", [5]), { count: 5 }],
  ])("still compare %s", (_, c, attributes) => {
    expect(allowed(c, attributes)).toBe(true);
    expect(blocked(c, attributes)).toBe(true);
  });
});

describe("several request values", () => {
  it.each<[string, OdrlConstraint, boolean, boolean]>([
    ["eq", con("recipient", "eq", OK), false, true],
    ["neq", con("recipient", "neq", OK), false, true],
    ["isAnyOf", con("recipient", "isAnyOf", [OK]), false, true],
    ["isAnyOf listing both", con("recipient", "isAnyOf", [OK, EVE]), true, true],
    ["isAnyOf listing neither", con("recipient", "isAnyOf", ["urn:x:z"]), false, false],
    ["isNoneOf listing one", con("recipient", "isNoneOf", [EVE]), false, true],
    ["isNoneOf listing neither", con("recipient", "isNoneOf", ["urn:x:z"]), true, true],
    ["isNoneOf listing both", con("recipient", "isNoneOf", [OK, EVE]), false, false],
    ["isAllOf listing both", con("recipient", "isAllOf", [OK, EVE]), true, true],
    ["isAllOf listing a third", con("recipient", "isAllOf", [OK, "urn:x:z"]), false, false],
  ])("%s", (_, c, permits, forbids) => {
    const attributes = { recipient: [OK, EVE] };
    expect(allowed(c, attributes)).toBe(permits);
    expect(blocked(c, attributes)).toBe(forbids);
  });

  it("order under a prohibition when any value is caught", () => {
    expect(blocked(con("count", "gt", 5), { count: [1, 9] })).toBe(true);
    expect(blocked(con("count", "gt", 5), { count: [1, 2] })).toBe(false);
    expect(blocked(con("count", "gt", 5), { count: [1, "many"] })).toBe(true);
    expect(allowed(con("count", "gt", 5), { count: [8, 9] })).toBe(false);
  });

  it("must all comply for a duty to count as fulfilled", () => {
    const policy: OdrlPolicy = {
      id: "urn:p",
      permissions: [
        {
          ...permit(),
          duties: [{ action: "inform", constraints: [con("recipient", "isAnyOf", [OK])] }],
        },
      ],
    };
    const decide = (recipient: string[]) =>
      evaluate(policy, request({ recipient, "fulfilled:inform": true }), {
        ...OPTIONS,
        requireDuties: true,
      }).decision;
    expect(decide([OK])).toBe("permit");
    expect(decide([OK, EVE])).toBe("deny");
  });

  it("are recorded against the prohibition that caught one of them", () => {
    const policy: OdrlPolicy = {
      id: "urn:p",
      prohibitions: [
        forbid(con("recipient", "eq", "urn:x:unrelated")),
        forbid(con("recipient", "eq", EVE)),
      ],
    };
    const record = recordEvaluation(
      "urn:record",
      policy,
      request({ recipient: [OK, EVE] }),
      OPTIONS,
    );
    const constrained = record.quads
      .filter((q) => q.predicate.value.endsWith("rightOperand"))
      .map((q) => q.object.value);
    expect(constrained).toEqual([EVE]);
  });
});

describe("a request for a broader action", () => {
  const decide = (
    action: RequestContext["action"],
    prohibited: OdrlRule["action"],
    permitted: OdrlRule["action"] = "use",
  ) =>
    evaluate(
      {
        id: "urn:p",
        permissions: [{ type: "permission", action: permitted }],
        prohibitions: [{ type: "prohibition", action: prohibited }],
      },
      request(undefined, action),
      OPTIONS,
    ).decision;

  it("is caught by a prohibition on an action it covers", () => {
    expect(decide("write", "append")).toBe("deny");
  });

  it("leaves general use alone, and the prohibited operation prohibited", () => {
    // "Use this, but do not distribute it": use names no single operation.
    expect(decide("use", "distribute")).toBe("permit");
    expect(decide("distribute", "distribute")).toBe("deny");
    expect(decide("use", "use")).toBe("deny");
    expect(decide("distribute", "use")).toBe("deny");
  });

  it("is not caught by a prohibition on an unrelated action", () => {
    expect(decide("read", "append")).toBe("permit");
    expect(decide("append", "delete")).toBe("permit");
    expect(decide("use", "control")).toBe("permit");
    expect(decide("read", "urn:x:custom")).toBe("permit");
    expect(decide("read", "toString" as OdrlRule["action"])).toBe("permit");
  });

  it("is still not granted by a permission on the narrower action", () => {
    expect(decide("write", "delete", "append")).toBe("notApplicable");
  });
});
