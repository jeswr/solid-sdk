// AUTHORED-BY Claude Opus 5.6
//
// A term the reader cannot represent never widens what a policy says: an unread
// limit on a permission leaves that permission unmet, an unread duty stays
// outstanding, and an unread prohibition or policy-level term refuses the policy.

import { describe, expect, it } from "vitest";
import {
  constraintSatisfied,
  evaluate,
  type OdrlPolicy,
  type PolicyReadOptions,
  parsePolicy,
  policyToRdf,
  type RequestContext,
} from "../src/index.js";

const AGENT = "https://agent.example/#me";
const ASSET = "https://alice.example/r";
const OTHER = "https://other.example/r";
const ALICE = "https://alice.example/#me";
const BOB = "https://bob.example/#me";
const NOW = new Date("2026-12-24T12:00:00Z");
const REQUEST: RequestContext = {
  agent: AGENT,
  action: "distribute",
  target: ASSET,
  attributes: { count: 0, recipient: BOB, purpose: "urn:p:care" },
};

function read(body: string, options?: PolicyReadOptions): Promise<OdrlPolicy | undefined> {
  return parsePolicy(
    `
    @prefix odrl: <http://www.w3.org/ns/odrl/2/> .
    @prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .
    @prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
    @prefix ex: <https://ns.example/> .
    <https://alice.example/p> a odrl:Set ; ${body} .
  `,
    undefined,
    undefined,
    options,
  );
}
const permission = (terms = "") => `odrl:permission [ odrl:action odrl:distribute ; ${terms} ]`;
const prohibition = (terms: string) => `${permission()} ; odrl:prohibition [ ${terms} ]`;
const constraint = (terms: string) => `odrl:constraint [ ${terms} ]`;
const decide = (policy: OdrlPolicy | undefined, request = REQUEST) => {
  if (policy === undefined) throw new Error("The policy was refused");
  return evaluate(policy, request, { now: NOW, requireDuties: true }).decision;
};

describe("permissions", () => {
  it.each([
    ["no refining term", ""],
    [
      "a satisfied constraint",
      constraint(
        `odrl:leftOperand odrl:recipient ; odrl:operator odrl:eq ; odrl:rightOperand <${BOB}>`,
      ),
    ],
    ["a target and an assignee", `odrl:target <${ASSET}> ; odrl:assignee <${AGENT}>`],
    ["terms that only describe it", '<http://purl.org/dc/terms/description> "kept simple"'],
    [
      "a type, uid and assigner",
      `a odrl:Permission ; odrl:uid <urn:r:1> ; odrl:assigner <${ALICE}>`,
    ],
    ["an assigner that is not named", 'odrl:assigner [ ex:name "Alice" ]'],
  ])("still grants with %s", async (_, terms) => {
    expect(decide(await read(permission(terms)))).toBe("permit");
  });

  it.each([
    [
      "an unknown left operand",
      constraint("odrl:leftOperand odrl:payAmount ; odrl:operator odrl:lteq ; odrl:rightOperand 0"),
    ],
    [
      "an unknown operator",
      constraint(
        "odrl:leftOperand odrl:recipient ; odrl:operator odrl:isA ; odrl:rightOperand <urn:x:Colleague>",
      ),
    ],
    ["no left operand", constraint("odrl:operator odrl:lteq ; odrl:rightOperand 0")],
    [
      "two left operands",
      constraint(
        `odrl:leftOperand odrl:recipient, odrl:purpose ; odrl:operator odrl:eq ; odrl:rightOperand <${BOB}>`,
      ),
    ],
    [
      "two operators",
      constraint(
        "odrl:leftOperand odrl:count ; odrl:operator odrl:lteq, odrl:gteq ; odrl:rightOperand 0",
      ),
    ],
    [
      "a logical constraint",
      constraint(
        `a odrl:LogicalConstraint ; odrl:and ( [ odrl:leftOperand odrl:recipient ; odrl:operator odrl:eq ; odrl:rightOperand <${ALICE}> ] )`,
      ),
    ],
    [
      "a right operand reference",
      constraint(
        "odrl:leftOperand odrl:recipient ; odrl:operator odrl:eq ; odrl:rightOperandReference <https://x.example/v>",
      ),
    ],
    [
      "a right operand beside a reference",
      constraint(
        `odrl:leftOperand odrl:recipient ; odrl:operator odrl:eq ; odrl:rightOperand <${BOB}> ; odrl:rightOperandReference <https://x.example/v>`,
      ),
    ],
    [
      "a unit",
      constraint(
        "odrl:leftOperand odrl:count ; odrl:operator odrl:lteq ; odrl:rightOperand 5 ; odrl:unit <urn:u:EUR>",
      ),
    ],
    ["no right operand", constraint("odrl:leftOperand odrl:recipient ; odrl:operator odrl:eq")],
    [
      "a right operand list",
      constraint(
        `odrl:leftOperand odrl:recipient ; odrl:operator odrl:isAnyOf ; odrl:rightOperand ( <${BOB}> )`,
      ),
    ],
    [
      "one unnamed right operand of two",
      constraint(
        `odrl:leftOperand odrl:recipient ; odrl:operator odrl:isNoneOf ; odrl:rightOperand <${ALICE}>, [ ex:is ex:anyone ]`,
      ),
    ],
    ["a constraint that is text", 'odrl:constraint "only on Mondays"'],
    ["an unnamed target", `odrl:target [ a odrl:AssetCollection ; odrl:source <${OTHER}> ]`],
    ["a target given as text", `odrl:target "${ASSET}"`],
    [
      "an unnamed assignee",
      "odrl:assignee [ a odrl:PartyCollection ; odrl:source <https://x.example/g> ]",
    ],
    ["an unknown duty", "odrl:duty [ odrl:action odrl:obtainConsent ]"],
    ["a duty with a refined action", "odrl:duty [ odrl:action [ rdf:value odrl:inform ] ]"],
    ["a duty with no action", `odrl:duty [ odrl:target <${ASSET}> ]`],
    ["another rule term this reader does not know", `odrl:output <${OTHER}>`],
    ["a limit that a profile defines", "ex:onlyInCountry <urn:country:GB>"],
    [
      "a term of a near-miss namespace",
      "<https://www.w3.org/ns/odrl/2/constraint> [ odrl:leftOperand odrl:recipient ]",
    ],
    [
      "a constraint that a profile narrows",
      constraint(
        `odrl:leftOperand odrl:recipient ; odrl:operator odrl:eq ; odrl:rightOperand <${BOB}> ; ex:within "P1D"`,
      ),
    ],
  ])("does not grant with %s", async (_, terms) => {
    expect(decide(await read(permission(terms)))).not.toBe("permit");
  });

  it("does not grant on a named target or action that a refinement narrows", async () => {
    const refined = (iri: string) =>
      `${iri} odrl:refinement [ odrl:leftOperand odrl:count ; odrl:operator odrl:lt ; odrl:rightOperand 1 ]`;
    const terms = `odrl:target <${ASSET}>`;
    expect(decide(await read(`${permission(terms)} . ${refined(`<${ASSET}>`)}`))).not.toBe(
      "permit",
    );
    expect(decide(await read(`${permission(terms)} . ${refined("odrl:distribute")}`))).not.toBe(
      "permit",
    );
  });

  it("does not let a permission with one unread limit hide the others that apply", async () => {
    const policy = await read(
      `${permission(constraint("odrl:leftOperand odrl:payAmount ; odrl:operator odrl:lteq ; odrl:rightOperand 0"))} ; ${permission(`odrl:target <${ASSET}>`)}`,
    );
    expect(decide(policy)).toBe("permit");
    expect(decide(policy, { ...REQUEST, target: OTHER })).toBe("notApplicable");
  });

  it("keeps the readable part of a permission naming several targets, assignees or actions", async () => {
    for (const terms of [`odrl:target <${ASSET}>, <${ASSET}#x>`, `odrl:target [], <${ASSET}>`]) {
      expect(decide(await read(permission(terms)))).toBe("permit");
    }
    const policy = await read(permission("odrl:action odrl:obtainConsent"));
    expect(decide(policy)).toBe("permit");
  });

  it("skips a permission whose action it does not know", async () => {
    const policy = await read("odrl:permission [ odrl:action odrl:print ]");
    expect(policy?.permissions).toBeUndefined();
  });

  it("does not write back a policy it could not read in full", async () => {
    const policy = await read(
      permission(
        constraint(
          "odrl:leftOperand odrl:payAmount ; odrl:operator odrl:lteq ; odrl:rightOperand 0",
        ),
      ),
    );
    expect(() => policyToRdf(policy as OdrlPolicy)).toThrow();
  });
});

describe("duties", () => {
  it("stay outstanding when unread, whatever the request asserts", async () => {
    const policy = await read(
      `${permission("odrl:duty [ odrl:action odrl:obtainConsent ]")} ; odrl:obligation [ odrl:action [ rdf:value odrl:inform ] ]`,
    );
    const result = evaluate(
      policy as OdrlPolicy,
      {
        ...REQUEST,
        attributes: {
          ...REQUEST.attributes,
          "fulfilled:http://www.w3.org/ns/odrl/2/obtainConsent": true,
          "fulfilled:http://www.w3.org/ns/odrl/2/Action": true,
        },
      },
      { now: NOW },
    );
    expect(result.duties).toEqual([
      { action: "http://www.w3.org/ns/odrl/2/obtainConsent", fulfilled: false },
      { action: "http://www.w3.org/ns/odrl/2/Action", fulfilled: false },
    ]);
  });

  it.each([
    ["two actions", "odrl:action odrl:inform, odrl:attribute"],
    ["an unnamed target", "odrl:action odrl:inform ; odrl:target []"],
    ["two targets", `odrl:action odrl:inform ; odrl:target <${ASSET}>, <${OTHER}>`],
    ["a consequence", "odrl:action odrl:inform ; odrl:consequence [ odrl:action odrl:compensate ]"],
    [
      "an unread constraint",
      `odrl:action odrl:inform ; ${constraint("odrl:leftOperand odrl:event ; odrl:operator odrl:lt ; odrl:rightOperand odrl:policyUsage")}`,
    ],
  ])("stay outstanding with %s", async (_, terms) => {
    const policy = await read(permission(`odrl:duty [ ${terms} ]`));
    const request = {
      ...REQUEST,
      attributes: { ...REQUEST.attributes, "fulfilled:inform": true, "fulfilled:attribute": true },
    };
    expect(decide(policy, request)).toBe("deny");
  });

  it("are met by a request that asserts a readable one", async () => {
    const policy = await read(
      permission(
        `odrl:duty [ odrl:action odrl:inform ; odrl:target <${ASSET}> ; odrl:assignee <${AGENT}> ]`,
      ),
    );
    expect(decide(policy)).toBe("deny");
    expect(
      decide(policy, {
        ...REQUEST,
        attributes: { ...REQUEST.attributes, "fulfilled:inform": true },
      }),
    ).toBe("permit");
  });
});

describe("prohibitions", () => {
  it.each([
    ["a known action", "odrl:action odrl:distribute", "deny"],
    ["another asset", `odrl:action odrl:distribute ; odrl:target <${OTHER}>`, "permit"],
    ["a remedy", "odrl:action odrl:distribute ; odrl:remedy [ odrl:action odrl:delete ]", "deny"],
    [
      "an unread constraint",
      `odrl:action odrl:distribute ; ${constraint("odrl:leftOperand odrl:payAmount ; odrl:operator odrl:gt ; odrl:rightOperand 0")}`,
      "deny",
    ],
    [
      "an unread constraint on another asset",
      `odrl:action odrl:distribute ; odrl:target <${OTHER}> ; ${constraint("odrl:leftOperand odrl:payAmount ; odrl:operator odrl:gt ; odrl:rightOperand 0")}`,
      "permit",
    ],
  ])("are applied with %s", async (_, terms, decision) => {
    expect(decide(await read(prohibition(terms)))).toBe(decision);
  });

  it.each([
    ["an unknown action", "odrl:action odrl:print"],
    ["a refined action", "odrl:action [ rdf:value odrl:distribute ]"],
    ["a known and an unknown action", "odrl:action odrl:read, odrl:print"],
    ["two actions", "odrl:action odrl:read, odrl:distribute"],
    ["no action", `odrl:target <${ASSET}>`],
    ["two targets", `odrl:action odrl:distribute ; odrl:target <${OTHER}>, <${ASSET}>`],
    ["an unnamed target", "odrl:action odrl:distribute ; odrl:target [ a odrl:AssetCollection ]"],
    ["two assignees", `odrl:action odrl:distribute ; odrl:assignee <${BOB}>, <${AGENT}>`],
    [
      "an unnamed assignee",
      "odrl:action odrl:distribute ; odrl:assignee [ a odrl:PartyCollection ]",
    ],
    [
      "another rule term this reader does not know",
      `odrl:action odrl:distribute ; odrl:output <${ASSET}>`,
    ],
  ])("refuse the policy with %s", async (_, terms) => {
    expect(await read(prohibition(terms))).toBeUndefined();
  });
});

describe("policy-level terms", () => {
  it("apply a target to the rules that name none", async () => {
    const policy = await read(`odrl:target <${OTHER}> ; ${permission()}`);
    expect(decide(policy)).toBe("notApplicable");
    expect(decide(policy, { ...REQUEST, target: OTHER })).toBe("permit");
    expect(policy?.permissions?.[0]?.target).toBe(OTHER);
    const own = await read(`odrl:target <${OTHER}> ; ${permission(`odrl:target <${ASSET}>`)}`);
    expect(decide(own)).toBe("permit");
  });

  it("apply an action to the rules that name none", async () => {
    const policy = await read(
      `odrl:action odrl:distribute ; odrl:permission [ odrl:target <${ASSET}> ]`,
    );
    expect(decide(policy)).toBe("permit");
    expect(decide(policy, { ...REQUEST, action: "delete" })).toBe("notApplicable");
  });

  it("leave a permission unmet when its inherited target or assignee cannot be read", async () => {
    for (const term of ["odrl:target []", "odrl:assignee [ a odrl:PartyCollection ]"]) {
      expect(decide(await read(`${term} ; ${permission()}`))).toBe("notApplicable");
    }
    const own = await read(`odrl:assignee [] ; ${permission(`odrl:assignee <${AGENT}>`)}`);
    expect(decide(own)).toBe("permit");
  });

  it.each([
    [
      "a prohibition under two targets",
      `odrl:target <${OTHER}>, <${ASSET}> ; ${prohibition("odrl:action odrl:distribute")}`,
    ],
    [
      "a prohibition that also names its own target",
      `odrl:target <${ASSET}> ; ${prohibition(`odrl:action odrl:distribute ; odrl:target <${OTHER}>`)}`,
    ],
    [
      "a prohibition under two assignees",
      `odrl:assignee <${BOB}>, <${AGENT}> ; ${prohibition("odrl:action odrl:distribute")}`,
    ],
    [
      "a prohibition under an unnamed assignee",
      `odrl:assignee [] ; ${prohibition("odrl:action odrl:distribute")}`,
    ],
    ["an inherited policy", `odrl:inheritFrom <https://alice.example/parent> ; ${permission()}`],
    [
      "a policy-level constraint",
      `${constraint("odrl:leftOperand odrl:count ; odrl:operator odrl:lt ; odrl:rightOperand 5")} ; ${permission()}`,
    ],
    ["a policy-level duty", `odrl:duty [ odrl:action odrl:inform ] ; ${permission()}`],
  ])("refuse the policy with %s", async (_, body) => {
    expect(await read(body)).toBeUndefined();
  });

  it("do not let a second policy answer for one that was refused", async () => {
    expect(
      await read(
        `odrl:inheritFrom <https://alice.example/parent> . <https://alice.example/q> a odrl:Set ; ${permission()}`,
      ),
    ).toBeUndefined();
  });

  it("let deny win when the conflict strategy is unknown or stated twice", async () => {
    for (const conflict of ["odrl:perm, odrl:prohibit", "ex:mine", "odrl:perm, []"]) {
      const policy = await read(
        `odrl:conflict ${conflict} ; ${prohibition("odrl:action odrl:distribute")}`,
      );
      expect(policy?.conflict).toBeUndefined();
      expect(decide(policy)).toBe("deny");
    }
    const permWins = await read(
      `odrl:conflict odrl:perm ; ${prohibition("odrl:action odrl:distribute")}`,
    );
    expect(decide(permWins)).toBe("permit");
  });
});

it("never satisfies the constraint that stands for one it could not read", async () => {
  const policy = await read(
    permission(
      constraint("odrl:leftOperand odrl:payAmount ; odrl:operator odrl:lteq ; odrl:rightOperand 0"),
    ),
  );
  const [unread] = policy?.permissions?.[0]?.constraints ?? [];
  if (unread === undefined) throw new Error("The constraint was dropped");
  expect(
    constraintSatisfied(unread, REQUEST, NOW, { resolvePartyCollection: () => new Set([BOB]) }),
  ).toBe(false);
});

describe("terms the caller handles itself", () => {
  const options = { handledTerms: ["https://ns.example/seats"] };
  const outcome = (policy: OdrlPolicy | undefined) => policy && decide(policy);
  const seats = "ex:seats 4";
  it.each([
    ["a permission", permission(seats)],
    [
      "a constraint",
      permission(
        constraint(
          `odrl:leftOperand odrl:recipient ; odrl:operator odrl:eq ; odrl:rightOperand <${BOB}> ; ${seats}`,
        ),
      ),
    ],
    ["a prohibition", prohibition(`odrl:action odrl:delete ; ${seats}`)],
  ])("do not count as unread on %s, and any other term still does", async (_on, body) => {
    const rooms = body.replace(seats, `${seats} ; ex:rooms 2`);
    expect(outcome(await read(body, options))).toBe("permit");
    expect(outcome(await read(body))).not.toBe("permit");
    expect(outcome(await read(rooms, options))).not.toBe("permit");
  });
});
