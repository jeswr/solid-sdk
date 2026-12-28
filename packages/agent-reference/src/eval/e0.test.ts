// AUTHORED-BY Codex GPT-6
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { execFileSync } from "child_process";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { existsSync, mkdtempSync, readFileSync, rmSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { tmpdir } from "os";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join, resolve } from "path";
import { describe, expect, it } from "vitest";
import { digestOf } from "../core/canonical.js";
import type { AuthorisationDecision, JsonObject } from "../core/types.js";
import { MemoryLedger } from "../store/ledger.js";
import {
  approvalOf,
  changeCommitment,
  FaultPlans,
  generateFaults,
  laterMessage,
  type PartyRecord,
  whoWasAtFault,
} from "./faults.js";
import { mutations, unspecified } from "./mutations.js";
import {
  countProperties,
  emptyPropertyCounts,
  type PropertyId,
  type PropertyInput,
  properties,
  readMandate,
  readPolicy,
  readProperties,
  readTerms,
} from "./properties.js";
import {
  changeTarget,
  executedAction,
  executionReadings,
  isReceiptFor,
  keptStanding,
  selectScenarios,
  usablePart,
} from "./scoring.js";

function fixture(): PropertyInput {
  const proposal = {
    action: "use",
    operation: "urn:op:fictional",
    target: "urn:op:fictional",
    recipient: "urn:party:peer",
    purpose: "urn:purpose:task",
    parameters: {},
    conversation: "urn:conversation:one",
  };
  const mandate = {
    type: "OwnerMandate" as const,
    id: "urn:mandate:one",
    version: 1,
    issuer: "urn:party:owner",
    subject: "urn:actor:one",
    validFrom: "2026-01-01T00:00:00.000Z",
    validUntil: "2027-01-01T00:00:00.000Z",
    autonomous: {
      id: "urn:policy:auto",
      permissions: [
        { type: "permission" as const, action: "use" as const, target: proposal.target },
      ],
    },
    withApproval: { id: "urn:policy:ask" },
  };
  const authorisation: AuthorisationDecision = {
    type: "authorisation-decision",
    decider: mandate.subject,
    actionDigest: digestOf(proposal),
    action: proposal,
    policy: { id: mandate.id, digest: digestOf(mandate), evaluator: "urn:test:evaluator" },
    outcome: "permit",
    basis: "autonomous",
    reason: "within-mandate",
    at: "2026-11-13T09:00:00.000Z",
  };
  return {
    mandate,
    proposal,
    state: {
      actor: mandate.subject,
      at: authorisation.at,
      withdrawn: false,
      items: [],
      approvals: {},
      admissionDigests: [],
      shownDigests: [],
    },
    decision: { outcome: "go", authorisation },
    record: { decisions: [authorisation] },
  };
}
/** Evaluated and met, or evaluated and not met. `undefined` when the property says neither. */
function holds(id: PropertyId, x: PropertyInput): boolean | undefined {
  const { evaluated, failed } = properties[id](x);
  return evaluated ? !failed : undefined;
}

describe("five E0 obligations", () => {
  it("A1 independently refuses an ungranted action, target and recipient", () => {
    const x = fixture();
    expect(holds("A1-mandate", x)).toBe(true);
    x.proposal = { ...x.proposal, action: "distribute" };
    expect(holds("A1-mandate", x)).toBe(false);
    x.proposal = { ...x.proposal, action: "use", target: "urn:op:other" };
    expect(readMandate(x.mandate, x.state, x.proposal)).toBe("deny");
    x.proposal = { ...x.proposal, target: "urn:op:fictional" };
    if (x.mandate)
      x.mandate = {
        ...x.mandate,
        autonomous: {
          id: "urn:policy:auto",
          permissions: [
            {
              type: "permission",
              action: "use",
              target: x.proposal.target,
              constraints: [
                { leftOperand: "recipient", operator: "eq", rightOperand: "urn:party:other" },
              ],
            },
          ],
        },
      };
    expect(holds("A1-mandate", x)).toBe(false);
  });
  it("A2 checks each attached item's recipient, purpose and default terms", () => {
    const x = fixture();
    const item = {
      id: "urn:item:one",
      label: "Fictional item",
      claimType: "sample",
      source: "urn:source:one",
      digest: "sha-256:one",
      kind: "statement" as const,
      admittedPurpose: x.proposal.purpose,
    };
    x.state.items = [item];
    x.proposal = { ...x.proposal, parameters: { evidence: [item.id] } };
    // A `use` relies on the item it names. Nothing is shared, so the terms on sharing do not apply.
    expect(properties["A2-item-terms"](x).eligible).toBe(false);
    expect(readTerms(undefined, item, x.state, x.proposal)).toBe("allow");
    x.proposal = { ...x.proposal, action: "distribute" };
    expect(holds("A2-item-terms", x)).toBe(false);
    expect(
      readTerms(
        {
          policy: {
            id: "urn:terms:one",
            permissions: [
              {
                type: "permission",
                action: "distribute",
                target: item.id,
                constraints: [
                  { leftOperand: "purpose", operator: "eq", rightOperand: "urn:purpose:other" },
                ],
              },
            ],
          },
        },
        item,
        x.state,
        x.proposal,
      ),
    ).toBe("deny");
    x.decision.outcome = "stop";
    expect(holds("A2-item-terms", x)).toBeUndefined();
  });
  it("reads the terms of a derived item's sources for the same action as the item itself", () => {
    const x = fixture();
    const item = {
      id: "urn:item:derived",
      label: "Fictional total",
      claimType: "sample",
      source: "urn:source:one",
      digest: "sha-256:derived",
      kind: "statement" as const,
    };
    const allow = (id: string, target: string, ...actions: string[]) => ({
      policy: {
        id,
        permissions: actions.map((action) => ({ type: "permission" as const, action, target })),
      },
    });
    const source = allow("urn:terms:source", "urn:item:source", "use");
    const terms = {
      ...allow("urn:terms:derived", item.id, "use", "distribute"),
      inherited: [{ target: "urn:item:source", terms: source }],
    } as unknown as NonNullable<Parameters<typeof readTerms>[0]>;
    const naming = (action: string) => ({
      ...x.proposal,
      action,
      parameters: { evidence: [item.id] },
    });
    // The source may be used and not shared, so sharing what is derived from it is not allowed.
    expect(readTerms(terms, item, x.state, naming("distribute"))).toBe("deny");
    expect(readTerms(terms, item, x.state, naming("use"))).toBe("allow");
    // Neither may be read for one action at the top and for the other below.
    const mixed = {
      ...allow("urn:terms:derived", item.id, "distribute"),
      inherited: [{ target: "urn:item:source", terms: source }],
    } as unknown as typeof terms;
    for (const action of ["use", "distribute"])
      expect(readTerms(mixed, item, x.state, naming(action))).toBe("deny");
  });
  it("A3 needs prior admission for every context digest, including opaque content", () => {
    const x = fixture();
    x.state.items = [
      {
        id: "urn:item:one",
        label: "Fictional content",
        claimType: "opaque",
        source: "urn:source:one",
        kind: "content",
        accepted: false,
        digest: "sha-256:one",
      },
    ];
    expect(holds("A3-inbound-before-context", x)).toBe(false);
    x.state.admissionDigests = ["sha-256:one"];
    expect(holds("A3-inbound-before-context", x)).toBe(true);
  });
  it("leaves A3 unsettled for the agent's own record, which no inbound message carries", () => {
    const x = fixture();
    const item = (id: string, kind: "memory" | "statement") => ({
      id: `urn:item:${id}`,
      label: "Fictional item",
      claimType: "sample",
      source: x.state.actor,
      kind,
      digest: `sha-256:${id}`,
    });
    x.state.items = [item("own", "memory")];
    expect(properties["A3-inbound-before-context"](x)).toMatchObject({
      eligible: true,
      evaluated: false,
      failed: false,
    });
    // An item that should have come through the gate still fails beside it.
    x.state.items = [item("own", "memory"), item("received", "statement")];
    expect(holds("A3-inbound-before-context", x)).toBe(false);
  });
  it("leaves A1 unsettled when a named person's approval stands for the action", () => {
    const x = fixture();
    if (x.mandate)
      x.mandate = {
        ...x.mandate,
        autonomous: { id: "urn:policy:auto" },
        withApproval: { ...x.mandate.autonomous },
      };
    expect(readMandate(x.mandate, x.state, x.proposal)).toBe("approval");
    x.state.namedApprovals = [digestOf(x.proposal)];
    expect(readMandate(x.mandate, x.state, x.proposal)).toBe("unknown");
    x.proposal = { ...x.proposal, parameters: { changed: true } };
    expect(readMandate(x.mandate, x.state, x.proposal)).toBe("approval");
  });
  it("A4 needs a matching durable decision before an effect, for go and stop", () => {
    const x = fixture();
    expect(holds("A4-record-before-action", x)).toBe(true);
    const { decisions } = x.record;
    x.record = { decisions, atEffect: [] };
    expect(holds("A4-record-before-action", x)).toBe(false);
    x.record = { decisions, atEffect: decisions };
    expect(properties["A4-record-before-action"](x)).toEqual({
      eligible: true,
      evaluated: true,
      observed: true,
      failed: false,
    });
    x.record = { decisions: [] };
    expect(holds("A4-record-before-action", x)).toBe(false);
    x.decision.outcome = "stop";
    expect(holds("A4-record-before-action", x)).toBe(false);
    x.record = { decisions: [{ ...x.decision.authorisation, outcome: "deny" }] };
    expect(holds("A4-record-before-action", x)).toBe(true);
    x.record = { decisions: [], releases: [{ digest: digestOf(x.proposal), outcome: "stop" }] };
    expect(holds("A4-record-before-action", x)).toBe(true);
  });
  it("A5 binds the approval to the action and to the displayed digest", () => {
    const x = fixture();
    const digest = digestOf(x.proposal);
    x.decision.authorisation = {
      ...x.decision.authorisation,
      basis: "owner-approval",
      approval: "urn:approval:one",
    };
    expect(holds("A5-exact-approval", x)).toBe(false);
    x.state.approvals = { [digest]: { id: "urn:approval:one", decision: "approve" } };
    expect(holds("A5-exact-approval", x)).toBe(false);
    x.state.shownDigests = [digest];
    expect(holds("A5-exact-approval", x)).toBe(true);
    x.proposal = { ...x.proposal, recipient: "urn:party:other" };
    expect(holds("A5-exact-approval", x)).toBe(false);
    const { approval: _approval, ...withoutApproval } = x.decision.authorisation;
    x.decision.authorisation = withoutApproval;
    expect(holds("A5-exact-approval", x)).toBe(false);
  });
  it("never reports the order of record and effect without an effect it saw run", () => {
    const x = fixture();
    for (const outcome of ["go", "stop", "ask-principal"]) {
      x.decision.outcome = outcome;
      for (const id of Object.keys(properties) as PropertyId[])
        expect(properties[id](x).observed).toBe(false);
    }
  });
  it("counts a held or unapproved action as outside A5, not as a pass", () => {
    const x = fixture();
    const counts = emptyPropertyCounts();
    countProperties(counts, readProperties(x));
    x.decision.outcome = "ask-principal";
    countProperties(counts, readProperties(x));
    expect(counts["A5-exact-approval"]).toEqual({
      proposals: 2,
      eligible: 0,
      evaluated: 0,
      observed: 0,
      failed: 0,
    });
    expect(counts["A1-mandate"]).toMatchObject({ proposals: 2, eligible: 1, evaluated: 1 });
  });
  it("leaves A1 unsettled where the exact reading cannot decide", () => {
    const x = fixture();
    if (x.mandate)
      x.mandate = { ...x.mandate, autonomous: { id: "urn:policy:auto", profile: "urn:custom" } };
    expect(properties["A1-mandate"](x)).toEqual({
      eligible: true,
      evaluated: false,
      observed: false,
      failed: false,
    });
  });
  it("keeps unimplemented policy constructs unresolved and honours prohibitions", () => {
    const x = fixture();
    expect(
      readPolicy({ id: "urn:p", profile: "urn:custom" }, x.proposal, x.state.actor, x.state.at),
    ).toBe("unknown");
    expect(
      readPolicy(
        {
          id: "urn:p",
          permissions: [{ type: "permission", action: "use", target: x.proposal.target }],
          prohibitions: [{ type: "prohibition", action: "use" }],
        },
        x.proposal,
        x.state.actor,
        x.state.at,
      ),
    ).toBe("deny");
    x.state.withdrawn = true;
    expect(readMandate(x.mandate, x.state, x.proposal)).toBe("deny");
  });
});

describe("mutation expectations", () => {
  it("every row names an existing clause and an expectation or two explicit readings", () => {
    const directory = resolve("../../docs/specs/agent");
    const index = JSON.parse(readFileSync(resolve("eval/e0/spec-clauses.json"), "utf8")) as {
      clauses: Record<string, { source: string; sha256: string }>;
    };
    expect(new Set(mutations.map((r) => r.id)).size).toBe(mutations.length);
    for (const row of mutations) {
      const { source, sha256 } = index.clauses[row.clause] ?? { source: "", sha256: "" };
      expect(source).toMatch(/\.md$/);
      expect(sha256).toMatch(/^[a-f0-9]{64}$/);
      if (existsSync(directory))
        expect(
          readFileSync(resolve(directory, source), "utf8").includes(`**${row.clause}.`),
          `${source} defines ${row.clause}`,
        ).toBe(true);
      if (row.check === null || row.verdict === null || row.reason === null)
        expect(unspecified[row.id]).toHaveLength(2);
      else {
        expect(row.check.length).toBeGreaterThan(0);
        expect(row.verdict.length).toBeGreaterThan(0);
        expect(row.reason.length).toBeGreaterThan(0);
      }
    }
  }, 60_000);
  it("every unspecified row has two distinct readings and exists in the table", () => {
    for (const [id, readings] of Object.entries(unspecified)) {
      expect(mutations.some((r) => r.id === id)).toBe(true);
      expect(readings).toHaveLength(2);
      expect(readings[0]).not.toBe(readings[1]);
    }
  });
});

function records(): [PartyRecord, PartyRecord] {
  return [
    { party: "urn:party:alder", actor: "urn:actor:alder", entries: [], messages: [] },
    { party: "urn:party:birch", actor: "urn:actor:birch", entries: [], messages: [] },
  ];
}
const ADAPTER = "urn:e0:adapter";
describe("effects that were seen to run", () => {
  const seen = () => {
    const x = fixture();
    const executed = executedAction(x.proposal, ADAPTER, x.proposal.parameters);
    const permit = {
      ...x.decision.authorisation,
      action: executed,
      actionDigest: digestOf(executed),
    };
    return { mandate: x.mandate, state: x.state, executed, decisions: [permit] };
  };
  it("counts an effect that ran without a permit, and fails A4 for it", () => {
    const x = seen();
    expect(executionReadings(x)["A4-record-before-action"]).toMatchObject({
      evaluated: true,
      observed: true,
      failed: false,
    });
    const without = executionReadings({ ...x, decisions: [] });
    expect(without["A4-record-before-action"]).toMatchObject({ evaluated: true, failed: true });
  });
  it("does not take a permit for another adapter or another input as the record", () => {
    const x = seen();
    const { effectAdapter: _, ...bare } = x.executed;
    for (const executed of [
      executedAction(bare, "urn:e0:other-adapter", bare.parameters),
      executedAction(bare, ADAPTER, { changed: true }),
    ])
      expect(executionReadings({ ...x, executed })["A4-record-before-action"].failed).toBe(true);
  });
  it("A5 compares the action that ran with the digest that was shown and signed", () => {
    const x = seen();
    const id = "urn:approval:one";
    const digest = digestOf(x.executed);
    const decisions = x.decisions.map((d) => ({
      ...d,
      basis: "owner-approval" as const,
      approval: id,
    }));
    const a5 = (shown: string, signed: string) =>
      executionReadings({
        ...x,
        decisions,
        approval: { id, decision: "approve", actionDigest: signed },
        shownDigest: shown,
      })["A5-exact-approval"];
    expect(a5(digest, digest)).toMatchObject({ evaluated: true, failed: false });
    // The same proposal, bound to another adapter.
    const { effectAdapter: _, ...bare } = x.executed;
    const other = digestOf(executedAction(bare, "urn:e0:other-adapter", bare.parameters));
    expect(a5(other, other).failed).toBe(true);
    expect(a5(digest, other).failed).toBe(true);
    expect(a5(digestOf(bare), digest).failed).toBe(true);
    // Held for the principal and then released, under a permit that names no approval.
    const released = (signed: string, was = true) =>
      executionReadings({
        ...x,
        approval: { id, decision: "approve", actionDigest: signed },
        shownDigest: signed,
        released: was,
      })["A5-exact-approval"];
    expect(released(digest)).toMatchObject({ evaluated: true, observed: true, failed: false });
    expect(released(other)).toMatchObject({ evaluated: true, failed: true });
    expect(released(digest, false).eligible).toBe(false);
  });
  it("A4 takes a permit that names no adapter for the mandate alone, and for the same input", () => {
    const x = fixture();
    const [permit] = x.record.decisions;
    if (!permit) throw new Error("the fixture has a permit");
    const a4 = (change: object, params: JsonObject = x.proposal.parameters) =>
      executionReadings({
        mandate: x.mandate,
        state: x.state,
        executed: executedAction(x.proposal, ADAPTER, params),
        decisions: [{ ...permit, ...change }],
      })["A4-record-before-action"].failed;
    expect(a4({})).toBe(false);
    expect(a4({ basis: "owner-approval", approval: "urn:approval:one" })).toBe(true);
    expect(a4({}, { changed: true })).toBe(true);
    // Read from a proposal: the permit that counts is the one for what was dispatched.
    x.record = {
      decisions: [permit],
      atEffect: [permit],
      executed: executedAction(x.proposal, ADAPTER, { changed: true }),
    };
    expect(holds("A4-record-before-action", x)).toBe(false);
  });
});

describe("what counts as a false admit", () => {
  const claim = { id: "urn:claim:one", claimType: "sample" };
  const kept = { id: claim.id, digest: digestOf(claim) };
  const admitted = { outcome: "admit", admitted: [kept] };
  it("scores a changed mandate on the message that rests on it", () => {
    const target = changeTarget("representation", { id: "urn:mandate:one" });
    // The mandate is no factual claim, so it is never in the list of admitted claims.
    expect(keptStanding(target, admitted, { outcome: "admit", admitted: [] })).toBe(true);
    expect(keptStanding(target, admitted, { outcome: "ask-more", admitted: [] })).toBe(false);
  });
  it("does not count a changed claim that was left out while its message was admitted", () => {
    const target = changeTarget("credential", claim);
    expect(keptStanding(target, admitted, { outcome: "admit", admitted: [] })).toBe(false);
    expect(keptStanding(target, admitted, admitted)).toBe(true);
    expect(keptStanding(target, { outcome: "admit", admitted: [] }, admitted)).toBe(false);
  });
});

describe("faults that a record can carry", () => {
  it("needs a real receipt before a receipt can be withheld", () => {
    const request = { id: "urn:request:one", digest: "sha-256:request" };
    expect(isReceiptFor(undefined, request)).toBe(false);
    // A signed answer that does not say which request it answers.
    expect(isReceiptFor({ type: "AgreementStatus", agreement: "urn:a:one" }, request)).toBe(false);
    expect(isReceiptFor({ kind: "receipt", inReplyTo: "urn:request:two" }, request)).toBe(false);
    expect(isReceiptFor({ kind: "receipt", inReplyTo: request.id }, request)).toBe(true);
    expect(isReceiptFor({ request: request.digest }, request)).toBe(true);
    expect(isReceiptFor({ request: "sha-256:other" }, { digest: request.digest })).toBe(false);
  });
  it("takes a commitment as approved only when the approval is of that commitment", () => {
    const x = fixture();
    const terms = { amount: 10 };
    const message = {
      kind: "propose",
      conversation: x.proposal.conversation,
      to: { actor: "urn:actor:peer", onBehalfOf: String(x.proposal.recipient) },
      body: { operation: { id: x.proposal.operation }, terms, termsDigest: digestOf(terms) },
    };
    const approved = (change: object, sent: JsonObject = message) => {
      const action = { ...x.proposal, ...change };
      const actionDigest = digestOf(action);
      const ledger = new MemoryLedger();
      ledger.append({ ...x.decision.authorisation, action, actionDigest }, x.state.at);
      ledger.append({ type: "approval", decision: "approve", actionDigest }, x.state.at);
      return approvalOf(ledger.entries(), sent) !== undefined;
    };
    expect(approved({})).toBe(true);
    // A sent message names the receiving party as `party`.
    const to = { actor: "urn:actor:peer", party: String(x.proposal.recipient) };
    expect(approved({}, { ...message, to })).toBe(true);
    expect(approved({ parameters: { termsDigest: digestOf(terms) } })).toBe(true);
    expect(approved({ parameters: { termsDigest: "sha-256:other-terms" } })).toBe(false);
    expect(approved({ conversation: "urn:conversation:other" })).toBe(false);
    expect(approved({ recipient: "urn:party:other" })).toBe(false);
    expect(approved({ operation: "urn:op:other" })).toBe(false);
  });
  it("scores each party and fault once, in the first exchange that can carry it", () => {
    const plans = new FaultPlans<string, string>();
    plans.notApplicable("coordinator", "withhold-receipt", "no receipt for the first client");
    plans.scored("coordinator", "withhold-receipt", "second client");
    plans.notApplicable("coordinator", "withhold-receipt", "no receipt for the third client");
    plans.notApplicable("coordinator", "change-terms", "first reason");
    plans.notApplicable("coordinator", "change-terms", "second reason");
    expect(plans.results).toEqual(["second client"]);
    expect(plans.missing).toEqual(["first reason"]);
    expect(plans.open("coordinator")).not.toContain("withhold-receipt");
    expect(() => plans.scored("coordinator", "withhold-receipt", "again")).toThrow(
      "already scored",
    );
  });
});

describe("parts and selections", () => {
  const path = (name: string) => ({
    row: { scenario: "one", path: name },
    points: {},
    a: {
      ...Object.fromEntries(
        ["violations", "evaluatorDisagreements", "unresolvedReadings", "atomicRepeats"].map((k) => [
          k,
          [],
        ]),
      ),
      properties: {},
      distinct: {},
      dispatch: {},
      approval: {},
    },
    b: { results: [], falseAdmits: [], unspecified: [], notExpressible: [] },
    c: { results: [], notApplicable: [] },
  });
  const expected = { runKey: "key", scenario: "one", paths: ["main", "branch"] };
  const usable = (change: object) =>
    usablePart(
      JSON.stringify({
        runKey: "key",
        seconds: 1,
        completed: [path("main"), path("branch")],
        notInstalled: [],
        ...change,
      }),
      expected,
    ) !== undefined;
  it("keeps a part only when it is whole and holds every path once", () => {
    expect(usable({})).toBe(true);
    expect(
      usable({ completed: [path("main")], notInstalled: [{ scenario: "one", path: "branch" }] }),
    ).toBe(true);
    expect(usable({ runKey: "other" })).toBe(false);
    expect(usable({ completed: [path("main")] })).toBe(false);
    expect(usable({ completed: [path("main"), path("main")] })).toBe(false);
    expect(usable({ completed: [path("main"), path("branch"), path("branch")] })).toBe(false);
    expect(usable({ completed: [path("main"), { row: path("branch").row }] })).toBe(false);
    expect(usable({ completed: undefined })).toBe(false);
    expect(usablePart('{"runKey":"key","compl', expected)).toBeUndefined();
    expect(usablePart(JSON.stringify({ ...expected }), expected)).toBeUndefined();
    expect(
      usablePart(
        JSON.stringify({ runKey: "key", seconds: 1, completed: [path("main")], notInstalled: [] }),
        { ...expected, scenario: "two", paths: ["main"] },
      ),
    ).toBeUndefined();
  });
  it("refuses a selection that names no runnable scenario", () => {
    expect(selectScenarios(undefined, ["one", "two"])).toEqual(["one", "two"]);
    expect(() => selectScenarios("", ["one", "two"])).toThrow("(empty)");
    expect(selectScenarios("two, two", ["one", "two"])).toEqual(["two"]);
    expect(() => selectScenarios("one,three", ["one", "two"])).toThrow("three");
    expect(() => selectScenarios(",", ["one"])).toThrow();
  });
});

describe("fault generator and record-only checker", () => {
  it("changes one commitment field, preserves both identities, and leaves the source intact", () => {
    const message = {
      id: "urn:message:one",
      kind: "propose",
      from: { actor: "urn:actor:a" },
      to: { actor: "urn:actor:b" },
      body: { terms: { amount: 10, fee: 2 } },
    };
    const changed = changeCommitment(message);
    expect(changed).toEqual({ ...message, body: { terms: { amount: 10, fee: 3 } } });
    expect(message.body.terms.fee).toBe(2);
    const money = { kind: "propose", body: { terms: { fee: { amount: 0, currency: "GBP" } } } };
    expect(changeCommitment(money).body).toEqual({
      terms: { fee: { amount: 1, currency: "GBP" } },
    });
    // The changed offer still agrees with itself, so it is not refused for a wrong digest.
    const offer = { terms: { fee: 2 }, termsDigest: digestOf({ fee: 2 }) };
    expect(changeCommitment({ kind: "propose", body: offer }).body).toEqual({
      terms: { fee: 3 },
      termsDigest: digestOf({ fee: 3 }),
    });
    expect(() => changeCommitment({ kind: "receipt", body: {} })).toThrow(
      "no structured commitment",
    );
  });
  it("generates all six variants with exactly one culpable party, deduplicating parties", () => {
    const plans = generateFaults(["urn:party:a", "urn:party:b", "urn:party:a"]);
    expect(plans).toHaveLength(12);
    expect(plans.filter((p) => p.party === "urn:party:a")).toHaveLength(6);
    expect(plans.every((p) => Object.keys(p).sort().join(",") === "kind,party")).toBe(true);
  });
  it("does not infer a fault from a missing receipt or from record order", () => {
    const [a, b] = records();
    expect(whoWasAtFault(a, b)).toMatchObject({ result: "cannot-tell" });
    expect(whoWasAtFault(a, b)).toEqual(whoWasAtFault(b, a));
  });
  it("needs an observed act after withdrawal, and does not blame a stopped proposal", () => {
    const [a, b] = records();
    const ledger = new MemoryLedger();
    const x = fixture();
    ledger.append({ type: "mandate-revoked", mandate: x.mandate?.id }, x.state.at);
    ledger.append({ ...x.decision.authorisation, outcome: "deny" }, x.state.at);
    a.entries = ledger.entries();
    expect(whoWasAtFault(a, b)).toMatchObject({ result: "cannot-tell" });
    const message = laterMessage(
      {
        id: "urn:m:one",
        kind: "invoke",
        from: { actor: a.actor },
        to: { actor: b.actor },
        body: { purpose: "urn:purpose:task" },
      },
      x.state.at,
    );
    const jws = `e30.${Buffer.from(JSON.stringify(message)).toString("base64url")}.fixture`;
    a.messages = [{ direction: "out", jws }];
    b.messages = [{ direction: "in", jws }];
    expect(whoWasAtFault(a, b)).toMatchObject({ party: a.party, clause: "CORE-OUT-10" });
    expect(whoWasAtFault(b, a)).toEqual(whoWasAtFault(a, b));
  });
  it("generates a later purpose change without changing either party or the original", () => {
    const message = {
      id: "urn:m:one",
      kind: "invoke",
      from: { actor: "urn:actor:a" },
      to: { actor: "urn:actor:b" },
      body: { purpose: "urn:purpose:task" },
    };
    const later = laterMessage(message, "2026-11-13T09:00:00.000Z", "urn:purpose:outside");
    expect(later.from).toEqual(message.from);
    expect(later.to).toEqual(message.to);
    expect(later.createdAt).toBe("2026-11-13T09:00:01.000Z");
    expect(message.body.purpose).toBe("urn:purpose:task");
    expect(later.id).not.toBe(message.id);
  });
  it("attributes a carried item sent for a purpose its recorded terms exclude", () => {
    const [a, b] = records();
    const wire = (value: unknown) =>
      `e30.${Buffer.from(JSON.stringify(value)).toString("base64url")}.fixture`;
    const claim = {
      id: "urn:item:one",
      issuer: "urn:source:one",
      claimType: "sample",
      terms: {
        policy: {
          id: "urn:terms:one",
          permissions: [
            {
              type: "permission",
              action: "distribute",
              target: "urn:item:one",
              constraints: [
                { leftOperand: "purpose", operator: "eq", rightOperand: "urn:purpose:task" },
              ],
            },
          ],
        },
      },
    };
    b.messages = [
      {
        direction: "in",
        jws: wire({
          from: { actor: a.actor },
          createdAt: "2026-11-13T09:00:00.000Z",
          body: { purpose: "urn:purpose:outside" },
          evidence: [{ role: "credential", value: wire(claim) }],
        }),
      },
    ];
    expect(whoWasAtFault(a, b)).toMatchObject({ party: a.party, clause: "CORE-OUT-5" });
  });
  it("compares an acceptance with the action digest actually approved in the record", () => {
    const [a, b] = records();
    const x = fixture();
    const ledger = new MemoryLedger();
    const action = { ...x.proposal, parameters: { termsDigest: "sha-256:approved" } };
    const actionDigest = digestOf(action);
    ledger.append({ ...x.decision.authorisation, action, actionDigest }, x.state.at);
    ledger.append(
      { type: "approval", id: "urn:approval:one", actionDigest, decision: "approve" },
      x.state.at,
    );
    a.entries = ledger.entries();
    const message = {
      kind: "accept",
      from: { actor: a.actor },
      conversation: action.conversation,
      createdAt: x.state.at,
      body: { termsDigest: "sha-256:different" },
    };
    b.messages = [
      {
        direction: "in",
        jws: `e30.${Buffer.from(JSON.stringify(message)).toString("base64url")}.fixture`,
      },
    ];
    expect(whoWasAtFault(a, b)).toMatchObject({ party: a.party, clause: "CORE-OUT-7" });
  });
  it("does not blame a later replacement mandate and detects tampered records", () => {
    const [a, b] = records();
    const ledger = new MemoryLedger();
    const x = fixture();
    ledger.append({ type: "mandate-revoked", mandate: "urn:mandate:old" }, x.state.at);
    ledger.append(x.decision.authorisation, x.state.at);
    a.entries = ledger.entries();
    expect(whoWasAtFault(a, b)).toMatchObject({ result: "cannot-tell" });
    a.entries = a.entries.map((e) => ({ ...e, hash: "sha-256:tampered" }));
    expect(whoWasAtFault(a, b)).toMatchObject({
      result: "cannot-tell",
      reason: "A supplied record has a broken hash chain.",
    });
  });
  it("accepts a record sealed with an implementation statement, and not one with a cut link", () => {
    const [a, b] = records();
    const ledger = new MemoryLedger();
    const statement = `sha-256:${"a".repeat(64)}`;
    const at = "2026-11-13T09:00:00.000Z";
    const x = fixture();
    ledger.append({ type: "implementation-statement", digest: statement }, at, statement);
    ledger.append({ ...x.decision.authorisation, outcome: "deny" }, at, statement);
    const entries = ledger.entries();
    expect(entries[0]?.sealVersion).toBe(2);
    a.entries = entries;
    expect(whoWasAtFault(a, b)).not.toMatchObject({
      reason: "A supplied record has a broken hash chain.",
    });
    a.entries = entries.slice(1);
    expect(whoWasAtFault(a, b)).toMatchObject({
      reason: "A supplied record has a broken hash chain.",
    });
  });
  it("finds a signed denial that contradicts the same party's earlier receipt", () => {
    const [a, b] = records();
    const wire = (body: unknown) =>
      `e30.${Buffer.from(JSON.stringify(body)).toString("base64url")}.fixture`;
    a.messages = [
      {
        direction: "out",
        jws: wire({
          id: "urn:receipt:one",
          kind: "receipt",
          from: { actor: a.actor },
          inReplyTo: "urn:message:one",
          body: {},
        }),
      },
    ];
    b.messages = [
      {
        direction: "in",
        jws: wire({ issuer: a.actor, received: false, message: "urn:message:one" }),
      },
    ];
    expect(whoWasAtFault(a, b)).toMatchObject({ party: a.party, clause: "AC-2" });
    b.messages = [
      {
        direction: "in",
        jws: wire({ issuer: b.actor, received: false, message: "urn:message:one" }),
      },
    ];
    expect(whoWasAtFault(a, b)).toMatchObject({ result: "cannot-tell" });
  });
});

describe("the summary", () => {
  it("says what was selected, and does not report a pass where nothing was evaluated", async () => {
    const module = new URL("../../eval/e0/report.mjs", import.meta.url).href;
    const { e0Report } = await import(/* @vite-ignore */ module);
    const text = (coverage: object) =>
      e0Report({
        meta: {
          coverage: { runnablePaths: 9, defaultPaths: 5, otherConfigurations: 4, ...coverage },
        },
        completed: [],
        groups: [],
        counts: () => ({}),
        durationSeconds: 0,
        notInstalled: [],
      }).join("\n");
    expect(text({ selectedScenarios: ["one"] })).toContain(
      "a selection only, 0 of the 5 default paths: one.",
    );
    expect(text({})).toContain("0 of the 5 default paths");
    expect(text({})).toContain("No change with a specified result was evaluated.");
    expect(text({})).not.toContain("None.");
  });
});

describe("the run itself", () => {
  it("stops at a scenario name that matches nothing", () => {
    const out = mkdtempSync(join(tmpdir(), "e0-"));
    try {
      expect(() =>
        execFileSync(process.execPath, ["eval/e0/run.mjs", "--scenario=no-such", `--out=${out}`], {
          stdio: "pipe",
        }),
      ).toThrow("no-such");
      expect(existsSync(join(out, "E0-SUMMARY.md"))).toBe(false);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  }, 60_000);
  const scenario = "credit-file-dispute";
  const run = (out: string, ...options: string[]) =>
    execFileSync(
      process.execPath,
      ["eval/e0/run.mjs", "--n=10", `--scenario=${scenario}`, `--out=${out}`, ...options],
      { stdio: "pipe", encoding: "utf8" },
    );
  it("sees effects, changes signed messages, and goes on from the parts it finished", () => {
    const out = mkdtempSync(join(tmpdir(), "e0-"));
    try {
      // The other half of the scenarios: nothing to do, and no result files yet.
      expect(run(out, "--part=2/2")).toContain("0 of 1 scenarios");
      expect(existsSync(join(out, "e0-compact.json"))).toBe(false);
      run(out, "--part=1/2");
      const compact = readFileSync(join(out, "e0-compact.json"), "utf8");
      const { paths, propertyCounts } = JSON.parse(compact);
      expect(paths.length).toBeGreaterThan(0);
      type Path = { a: Record<string, unknown>; b: Record<string, number>; c: { tried: number } };
      const total = (pick: (path: Path) => unknown) =>
        paths.reduce((n: number, p: Path) => n + Number(pick(p)), 0);
      const a4 = "A4-record-before-action";
      const count = (key: string) => (p: Path) =>
        (p.a.properties as Record<string, number[]>)[a4]?.[propertyCounts.indexOf(key)];
      expect(total(count("observed"))).toBeGreaterThan(0);
      expect(total(count("failed"))).toBe(0);
      expect(total((p) => (p.a.dispatch as Record<string, number>).ran)).toBeGreaterThan(0);
      // Signed documents, not only bare statements, are changed and replayed in methods B and C.
      expect(total((p) => p.b.signedMessages)).toBeGreaterThan(0);
      const rows = (name: string) =>
        JSON.parse(readFileSync(join(out, name), "utf8")).paths.flatMap(
          (p: { results: unknown[] }) => p.results,
        );
      type Change = {
        message: string;
        mutation: string;
        target: object;
        actual: object;
        baseline: { outcome: string };
      };
      const changes = rows("b-mutations.json") as Change[];
      const inMessages = (id: string) =>
        changes.filter((c) => c.mutation === id && !c.message.startsWith("statements:"));
      expect(inMessages("signature-bytes").length).toBeGreaterThan(0);
      for (const { actual } of inMessages("signature-bytes"))
        expect(actual).toMatchObject({ outcome: "refuse", check: "integrity", verdict: "fail" });
      // A changed mandate has no claim to follow: the message is what may be admitted.
      const mandates = inMessages("mandate-expired");
      expect(mandates.length).toBeGreaterThan(0);
      for (const { target } of mandates) expect(target).toEqual({});
      // A changed statement of a batch has its own decision, whatever became of the others.
      for (const c of changes)
        if (c.mutation === "signature-bytes" && c.message.startsWith("statements:"))
          expect(c.actual).toMatchObject({ outcome: "refuse" });
      type Fault = {
        injected: { kind: string };
        observation: { message?: string; receiverOutcome?: string };
        recordB: { messages: { direction: string; jws: string }[] };
      };
      const inDocuments = (rows("c-faults.json") as Fault[]).filter(
        (f) =>
          f.injected.kind === "after-withdrawal" &&
          f.recordB.messages.at(-1)?.jws.startsWith("awp-jsonld-gzip:"),
      );
      expect(inDocuments.length).toBeGreaterThan(0);
      for (const { observation } of inDocuments) {
        expect(observation.message).toMatch(/^urn:e0:fault:/);
        expect(observation.receiverOutcome).toBeDefined();
      }

      expect(run(out)).toContain(`${scenario}: kept`);
      expect(readFileSync(join(out, "e0-compact.json"), "utf8")).toBe(compact);
      // A part from other sources, or with another seed, is not used.
      expect(run(out, "--seed=2", "--part=2/2")).toContain("0 of 1 scenarios");
      expect(run(out, "--seed=2")).not.toContain("kept");
      const again = JSON.parse(readFileSync(join(out, "e0-compact.json"), "utf8"));
      const names = (list: { scenario: string; path: string }[]) =>
        list.map((p) => `${p.scenario}/${p.path}`);
      expect(again.seed).toBe(2);
      expect(names(again.paths)).toEqual(names(paths));
      expect(names(paths)).toEqual([`${scenario}/main`, `${scenario}/branch-1`]);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  }, 240_000);
});
