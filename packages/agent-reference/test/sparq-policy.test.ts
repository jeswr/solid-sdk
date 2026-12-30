// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43e)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43c)
import type { OdrlRule } from "@jeswr/solid-odrl";
import { expect, it, vi } from "vitest";
import { evaluateMandatePolicy } from "../src/mechanisms/mandate.js";
import { solidOdrlEngine } from "../src/mechanisms/policy-engine.js";
import { SPARQ_DECIDE_API, sparqPolicyEngine } from "../src/mechanisms/sparq-policy.js";

const { decide } = vi.hoisted(() => ({ decide: vi.fn<() => unknown[]>() }));
vi.mock("child_process", () => ({
  spawnSync: () => ({
    status: 0,
    stdout: JSON.stringify({
      api: SPARQ_DECIDE_API,
      evaluator: { crate: "sparq-policy", function: "decide", version: "test" },
      effect: "permit",
      matchedRules: decide(),
    }),
  }),
}));

it("gives a matching prohibition precedence over an unreadable one in either order", () => {
  const request = {
    agent: "urn:actor",
    action: "distribute",
    target: "urn:target",
    at: "2026-11-13T09:00:00Z",
  };
  const ban = (rightOperand: string) =>
    ({
      type: "prohibition",
      action: "distribute",
      constraints: [{ leftOperand: "dateTime", operator: "lt", rightOperand }],
    }) as const;
  const unreadable = ban("2027-01-01");
  const matching = ban("2027-01-01T00:00:00Z");
  for (const engine of [solidOdrlEngine, sparqPolicyEngine({ binary: "/fictional/decide" })]) {
    for (const prohibitions of [
      [unreadable, matching],
      [matching, unreadable],
    ]) {
      expect(engine.evaluate({ id: "urn:policy", prohibitions }, request).effect).toBe(
        "prohibited",
      );
    }
    const prohibitions = [unreadable, ban("2026-01-01T00:00:00Z")];
    expect(engine.evaluate({ id: "urn:policy", prohibitions }, request)).toMatchObject({
      effect: "indeterminate",
      reason: "unreadable policy time",
    });
    const missing = {
      ...matching,
      constraints: [{ leftOperand: "purpose", operator: "eq", rightOperand: "urn:purpose" }],
    } as const;
    expect(
      engine.evaluate(
        {
          id: "urn:policy",
          permissions: [{ ...missing, type: "permission", target: request.target }],
          prohibitions: [unreadable],
        },
        request,
      ),
    ).toMatchObject({ effect: "indeterminate", reason: "missing-context: purpose" });
    for (const prohibitions of [
      [missing, unreadable],
      [unreadable, missing],
    ]) {
      expect(engine.evaluate({ id: "urn:policy", prohibitions }, request)).toMatchObject({
        effect: "indeterminate",
        reason: "missing-context: purpose",
      });
    }
  }
});

it("keeps unreadable payee prohibitions unless another constraint rules them out", () => {
  const request = {
    agent: "urn:actor",
    action: "pay",
    target: "urn:target",
    recipient: "urn:service",
    at: "2026-11-13T09:00:00Z",
  };
  const permission = {
    id: "urn:rule:permit",
    type: "permission",
    action: "pay" as OdrlRule["action"],
    target: request.target,
  } as const;
  const prohibition = {
    ...permission,
    id: "urn:rule:stop",
    type: "prohibition",
    constraints: [
      {
        leftOperand: "recipient",
        operator: "eq",
        rightOperand: "2026-10-26",
        datatype: "http://www.w3.org/2001/XMLSchema#date",
      },
    ],
  } as const;
  const policy = {
    id: "urn:policy",
    type: "Set",
    permissions: [permission],
    prohibitions: [prohibition],
  } as const;
  decide.mockReturnValue([permission.id]);
  for (const engine of [solidOdrlEngine, sparqPolicyEngine({ binary: "/fictional/decide" })]) {
    expect(evaluateMandatePolicy(engine, policy, request, "urn:payee").effect).toBe(
      "indeterminate",
    );
    const general = {
      ...prohibition,
      action: "use",
      constraints: [{ leftOperand: "dateTime", operator: "gt", rightOperand: "2026-01-01" }],
    } as const;
    // The RDF view returns fresh rule objects on each read.
    const view = {
      id: policy.id,
      get permissions() {
        return [
          {
            ...permission,
            constraints: [{ leftOperand: "recipient", operator: "eq", rightOperand: "urn:payee" }],
          },
        ] as const;
      },
    };
    expect(evaluateMandatePolicy(engine, view, request, "urn:payee").effect).toBe("permit");
    const confirmed = { ...general, constraints: [] };
    expect(
      evaluateMandatePolicy(
        engine,
        { ...policy, prohibitions: [prohibition, confirmed] },
        request,
        "urn:payee",
      ).effect,
    ).toBe("prohibited");
    expect(
      evaluateMandatePolicy(
        engine,
        { ...policy, prohibitions: [{ ...prohibition, target: "urn:other" }, general] },
        request,
        "urn:payee",
      ).effect,
    ).toBe("indeterminate");
    const other = {
      ...prohibition,
      constraints: [
        ...prohibition.constraints,
        { leftOperand: "recipient", operator: "eq", rightOperand: "urn:other" },
      ],
    } as const;
    expect(
      evaluateMandatePolicy(engine, { ...policy, prohibitions: [other] }, request, "urn:payee")
        .effect,
    ).toBe("permit");
  }
});

it.each([
  ["write", "append"],
  ["transfer", "use"],
  ["pay", "use"],
] as const)("stops %s when a %s prohibition has an unreadable deadline", (action, banned) => {
  const request = {
    agent: "urn:actor",
    action,
    target: "urn:target",
    at: "2026-11-13T09:00:00Z",
  };
  const policy = {
    id: "urn:policy",
    permissions: [
      { type: "permission", action: action as OdrlRule["action"], target: request.target },
    ],
    prohibitions: [
      {
        type: "prohibition",
        action: banned,
        target: request.target,
        constraints: [
          { leftOperand: "dateTime", operator: "gt", rightOperand: "2026-01-01T00:00:00" },
        ],
      },
    ],
  } as const;
  decide.mockClear();
  for (const engine of [solidOdrlEngine, sparqPolicyEngine({ binary: "/fictional/decide" })]) {
    expect(engine.evaluate(policy, request)).toEqual({
      effect: "indeterminate",
      reason: "unreadable policy time",
    });
  }
  expect(decide).not.toHaveBeenCalled();
});

it.each([
  "2027-01-01",
  "2027-01-01T00:00:00",
])("blocks a permission duty or policy obligation with an unreadable boundary %s", (rightOperand) => {
  const request = {
    agent: "urn:actor",
    action: "read",
    target: "urn:target",
    at: "2026-11-13T09:00:00Z",
  };
  const permission = { id: "urn:rule:permit", type: "permission", action: "read" } as const;
  const policy = { id: "urn:policy", type: "Set", permissions: [permission] } as const;
  const duty = {
    action: "inform",
    constraints: [{ leftOperand: "dateTime", operator: "lt", rightOperand }],
  } as const;
  decide.mockClear();
  for (const engine of [solidOdrlEngine, sparqPolicyEngine({ binary: "/fictional/decide" })]) {
    for (const rules of [
      { permissions: [permission, { ...permission, id: "urn:other", duties: [duty] }] },
      { obligations: [duty] },
    ]) {
      expect(engine.evaluate({ ...policy, ...rules }, request)).toEqual({
        effect: "indeterminate",
        reason: "unreadable policy time",
      });
    }
  }
  expect(decide).not.toHaveBeenCalled();
  decide.mockReturnValue([permission.id]);
  const unrelated = { ...permission, id: "urn:other", target: "urn:unrelated", duties: [duty] };
  const unreadable = { ...unrelated, target: request.target, constraints: duty.constraints };
  for (const engine of [solidOdrlEngine, sparqPolicyEngine({ binary: "/fictional/decide" })]) {
    for (const other of [unrelated, unreadable]) {
      expect(
        engine.evaluate({ ...policy, permissions: [permission, other] }, request),
      ).toMatchObject({
        effect: "permit",
        matchedPermission: permission,
      });
    }
  }
});

it("permits only when the evaluator's rule ID identifies one permission in the evaluated policy", () => {
  decide.mockReturnValue(["urn:rule:permit"]);
  const engine = sparqPolicyEngine({ binary: "/fictional/sparq-policy-decide" });
  const request = {
    agent: "urn:actor",
    action: "use",
    target: "urn:target",
    at: "2026-11-13T09:00:00Z",
  };
  const permission = { id: "urn:rule:permit", type: "permission", action: "use" } as const;
  const policy = {
    id: "urn:policy",
    type: "Set",
    assigner: "urn:owner",
    assignee: request.agent,
  } as const;
  expect(engine.evaluate({ ...policy, permissions: [permission] }, request)).toMatchObject({
    effect: "permit",
    matchedPermission: permission,
  });
  for (const permissions of [[], [permission, { ...permission, target: "urn:target" }]]) {
    expect(engine.evaluate({ ...policy, permissions }, request)).toMatchObject({
      effect: "indeterminate",
      reason: expect.stringContaining("unique permission"),
    });
  }
  expect(
    engine.evaluate(
      {
        ...policy,
        permissions: [permission],
        prohibitions: [{ ...permission, type: "prohibition" }],
      },
      request,
    ),
  ).toMatchObject({ effect: "indeterminate" });

  for (const rightOperand of ["2027-01-01", "2027-01-01T00:00:00"]) {
    const timed = {
      ...permission,
      constraints: [{ leftOperand: "dateTime", operator: "lt", rightOperand }],
    } as const;
    expect(engine.evaluate({ ...policy, permissions: [timed] }, request).effect).not.toBe("permit");
    expect(
      engine.evaluate(
        {
          ...policy,
          permissions: [permission],
          prohibitions: [{ ...timed, type: "prohibition" }],
        },
        request,
      ).effect,
    ).toBe("indeterminate");
  }

  const second = { ...permission, id: "urn:rule:second" };
  const evaluated = { ...policy, permissions: [permission, second] };
  for (const badId of ["urn:rule:unknown", second.id]) {
    decide.mockReturnValue([permission.id, badId]);
    expect(engine.evaluate(evaluated, request)).toMatchObject({ effect: "indeterminate" });
  }
  decide.mockReturnValue([permission.id, permission.id]);
  expect(engine.evaluate(evaluated, request)).toMatchObject({
    effect: "permit",
    matchedPermission: permission,
  });
  decide.mockReturnValue([]);
  expect(engine.evaluate(evaluated, request)).toEqual({
    effect: "permit",
    evaluator: expect.any(String),
    reason: "permitted",
  });
});
