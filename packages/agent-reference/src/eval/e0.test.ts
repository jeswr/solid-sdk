// AUTHORED-BY Codex GPT-6
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { execFile } from "child_process";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { tmpdir } from "os";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join, resolve } from "path";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { promisify } from "util";
import { describe, expect, it } from "vitest";
import { digestOf } from "../core/canonical.js";
import type { ActionIntent, AuthorisationDecision, JsonObject } from "../core/types.js";
import { MemoryLedger } from "../store/ledger.js";
import {
  approvalOf,
  canContradict,
  canRunOnService,
  changeCommitment,
  FaultPlans,
  generateFaults,
  laterMessage,
  type PartyRecord,
  whoWasAtFault,
} from "./faults.js";
import { mutationExpectation, mutations, unspecified } from "./mutations.js";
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
  attemptedAction,
  changeTarget,
  executedAction,
  executionReadings,
  heldAs,
  isReceiptFor,
  keptStanding,
  openPart,
  sealPart,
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
  function mutation(id: string) {
    const row = mutations.find((m) => m.id === id);
    if (!row) throw new Error(`Missing mutation ${id}`);
    return row;
  }
  // All three paths recorded the same rule for the valuer's invoice. Replaying the full
  // mortgage scenario is expensive, so use just the recorded basis of each decision.
  for (const path of ["main", "fee-amount-differs", "fee-payee-differs"]) {
    for (const id of ["issuer-withdrawn", "issuer-suspended"]) {
      it(`mortgage-main/${path} admits the invoice under ${id}`, () => {
        const row = mutation(id);
        const register = {
          entry: "urn:fictional:valuation-registration",
          source: {
            rule: { id: "urn:source:sam-agent:payment:2" },
            resolution: { path: [{ kind: "own-list" }] },
          },
        };
        expect(mutationExpectation(row, { register })).toMatchObject({
          check: "source",
          verdict: "pass",
          reason: "source-accepted",
        });
      });
    }
  }
  it("expects refusal when the claim's source decision rested on the changed entry", () => {
    const withdrawn = mutation("issuer-withdrawn");
    const register = {
      entry: "urn:entry:one",
      source: { rule: { id: "urn:entry:one" }, resolution: { path: [{ kind: "register" }] } },
    };
    expect(mutationExpectation(withdrawn, { register })).toMatchObject({
      check: "source",
      verdict: "fail",
      reason: "status-withdrawn",
    });
    expect(
      mutationExpectation(withdrawn, { register: { ...register, entry: "urn:entry:two" } }),
    ).toMatchObject({ check: "source", verdict: "pass", reason: "source-accepted" });
    // A status document is separate from the register, even for the same issuer.
    expect(mutationExpectation(withdrawn, {})).toEqual(withdrawn);
  });
  it("still requires the mandate to withdraw an offer or send a claim or data", () => {
    const missing = mutation("mandate-missing");
    const notice = { kind: "refuse", body: { ref: "offer", reason: "status-withdrawn" } };
    for (const message of [
      { ...notice, body: { ...notice.body, termsDigest: "sha-256:offer" } },
      { ...notice, evidence: [{ role: "credential" }] },
      { ...notice, content: [{ digest: "sha-256:data" }] },
      { ...notice, kind: "challenge" },
    ])
      expect(mutationExpectation(missing, { message })).toMatchObject({
        check: "authority",
        verdict: "fail",
        reason: "representation-missing",
      });
    for (const kind of ["refuse", "unsupported", "indeterminate"])
      expect(mutationExpectation(missing, { message: { ...notice, kind } })).toMatchObject({
        check: "authority",
        verdict: "not-applicable",
        reason: "no-action",
        authorityKept: false,
      });
  });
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
  it("A4 finds the stop of a second attempt in the form in which it was recorded", () => {
    const x = fixture();
    const bound = executedAction(x.proposal, ADAPTER, x.proposal.parameters);
    const a4 = (recorded: ActionIntent, by: "decision" | "check" = "decision") => {
      const actionDigest = digestOf(recorded);
      const stop = { ...x.decision.authorisation, outcome: "deny" as const, action: recorded };
      return holds("A4-record-before-action", {
        ...x,
        proposal: attemptedAction(x.proposal, ADAPTER, [actionDigest]),
        decision: { outcome: "stop", authorisation: { ...stop, actionDigest } },
        record:
          by === "decision"
            ? { decisions: [{ ...stop, actionDigest }] }
            : { decisions: [], releases: [{ digest: actionDigest, outcome: "stop" }] },
      });
    };
    for (const by of ["decision", "check"] as const) {
      expect(a4(x.proposal, by)).toBe(true);
      expect(a4(bound, by)).toBe(true);
      // A stop of anything else is not the stop of this attempt.
      expect(a4({ ...x.proposal, target: "urn:op:other" }, by)).toBe(false);
      expect(a4({ ...bound, effectAdapter: "urn:e0:other-adapter" }, by)).toBe(false);
    }
    // With no stop on record the attempt is the whole action, and A4 fails.
    expect(attemptedAction(x.proposal, ADAPTER, [])).toEqual(bound);
  });
});

describe("what counts as a false admit", () => {
  const claim = { id: "urn:claim:one", claimType: "sample" };
  const kept = { id: claim.id, digest: digestOf(claim) };
  const admitted = { outcome: "admit", admitted: [kept] };
  it("scores a changed mandate on the message that rests on it", () => {
    const mandate = { id: "urn:mandate:one" };
    const target = changeTarget("representation", mandate, mandate);
    // The mandate is no factual claim, so it is never in the list of admitted claims.
    expect(keptStanding(target, admitted, { outcome: "admit", admitted: [] })).toBe(true);
    expect(keptStanding(target, admitted, { outcome: "ask-more", admitted: [] })).toBe(false);
  });
  it("does not count a changed claim that was left out while its message was admitted", () => {
    const target = changeTarget("credential", claim, claim);
    expect(keptStanding(target, admitted, { outcome: "admit", admitted: [] })).toBe(false);
    expect(keptStanding(target, admitted, admitted)).toBe(true);
    expect(keptStanding(target, { outcome: "admit", admitted: [] }, admitted)).toBe(false);
  });
  it("follows a claim that has no identifier by the digest of each form", () => {
    const original = { claimType: "sample", value: 1 };
    const changed = { ...original, terms: "forbids this purpose" };
    const holding = (...claims: object[]) => ({
      outcome: "admit",
      admitted: claims.map((c) => ({ digest: digestOf(c) })),
    });
    const target = changeTarget("credential", original, changed);
    expect(target).not.toHaveProperty("claim");
    expect(keptStanding(target, holding(original), holding(changed))).toBe(true);
    // Left out, or another claim without an identifier: no false admit.
    expect(keptStanding(target, holding(original), holding())).toBe(false);
    expect(keptStanding(target, holding(original), holding(original))).toBe(false);
    expect(keptStanding(target, holding(changed), holding(changed))).toBe(false);
    // One that is taken out is still scored on the message, and is held under its digest.
    const removed = { ...changeTarget("credential", original, original), removed: true };
    expect(keptStanding(removed, holding(original), holding())).toBe(true);
    expect(keptStanding(removed, holding(), holding())).toBe(false);
    expect(heldAs(original)).toBe(digestOf(original));
    expect(heldAs(claim)).toBe(claim.id);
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
  const terms = { amount: 10 };
  const commitment = () => {
    const x = fixture();
    const message = {
      id: "urn:message:one",
      kind: "propose",
      conversation: x.proposal.conversation,
      to: { actor: "urn:actor:peer", onBehalfOf: String(x.proposal.recipient) },
      body: { operation: { id: x.proposal.operation }, terms, termsDigest: digestOf(terms) },
    };
    return { x, message };
  };
  const approval = { type: "approval", id: "urn:approval:one", decision: "approve" };
  it("takes a commitment as approved only when the approval is of that commitment", () => {
    const { x, message } = commitment();
    const approved = (change: object, sent: JsonObject = message, operation?: string) => {
      const action = {
        ...x.proposal,
        parameters: { termsDigest: digestOf(terms) },
        ...change,
      };
      const actionDigest = digestOf(action);
      const ledger = new MemoryLedger();
      ledger.append({ ...x.decision.authorisation, action, actionDigest }, x.state.at);
      ledger.append({ ...approval, actionDigest }, x.state.at);
      return approvalOf(ledger.entries(), sent, operation) !== undefined;
    };
    expect(approved({})).toBe(true);
    // A sent message names the receiving party as `party`.
    const to = { actor: "urn:actor:peer", party: String(x.proposal.recipient) };
    expect(approved({}, { ...message, to })).toBe(true);
    // An action that names no terms is no approval of these terms, whatever else is the same.
    expect(approved({ parameters: {} })).toBe(false);
    expect(approved({ parameters: {} }, { ...message, body: {} }, x.proposal.operation)).toBe(
      false,
    );
    expect(approved({ parameters: { termsDigest: "sha-256:other-terms" } })).toBe(false);
    expect(approved({ conversation: "urn:conversation:other" })).toBe(false);
    expect(approved({ recipient: "urn:party:other" })).toBe(false);
    expect(approved({ recipient: undefined }, { ...message, to: {} })).toBe(false);
    // The same terms for another operation are another commitment.
    expect(approved({ operation: "urn:op:other" })).toBe(false);
    // An acceptance names no operation. The conversation does.
    const accept = { ...message, kind: "accept", body: { termsDigest: digestOf(terms) } };
    expect(approved({}, accept, x.proposal.operation)).toBe(true);
    expect(approved({}, accept, "urn:op:other")).toBe(false);
    expect(approved({}, accept)).toBe(false);
  });
  it("goes by the approval that the runtime bound to the message, where it recorded one", () => {
    const { x, message } = commitment();
    // The approved action is of a kind that names no terms.
    const actionDigest = digestOf(x.proposal);
    const bound = (change: object, given: object = {}) => {
      const ledger = new MemoryLedger();
      ledger.append({ ...approval, actionDigest, ...given }, x.state.at);
      const approvalBinding = {
        type: "approval-message-binding",
        approval: approval.id,
        approvals: [approval.id],
        intentDigest: actionDigest,
        termsDigest: digestOf(terms),
        message: message.id,
        ...change,
      };
      ledger.append({ type: "message-out", id: message.id, approvalBinding }, x.state.at);
      return approvalOf(ledger.entries(), message) !== undefined;
    };
    expect(bound({})).toBe(true);
    expect(bound({ termsDigest: null })).toBe(true);
    expect(bound({ termsDigest: "sha-256:other-terms" })).toBe(false);
    expect(bound({ approvals: ["urn:approval:other"] })).toBe(false);
    expect(bound({ intentDigest: "sha-256:other-action" })).toBe(false);
    expect(bound({ message: "urn:message:two" })).toBe(false);
    expect(bound({}, { decision: "deny" })).toBe(false);
  });
  it("runs a fault on a service exchange only where that exchange can carry it", () => {
    const wire = (value: unknown) =>
      `e30.${Buffer.from(JSON.stringify(value)).toString("base64url")}.fixture`;
    const actor = "urn:actor:client";
    const query = { id: "urn:request:one", actor };
    const agreed = { actor, agreement: "urn:agreement:one", termsDigest: digestOf(terms) };
    const commit = { ...agreed, id: "urn:request:two", operation: "commit" };
    const accepted = (change: object) => {
      const ledger = new MemoryLedger();
      const accept = { ...agreed, operation: "accept", ...change };
      ledger.append(
        { type: "agreement-transition", signatures: { "urn:party:client": wire(accept) } },
        "2026-11-13T09:00:00.000Z",
      );
      return ledger.entries();
    };
    const able = (kind: "change-terms" | "withhold-receipt" | "after-withdrawal", x: object) =>
      canRunOnService(kind === "withhold-receipt" ? "service" : "client", kind, {
        request: commit,
        entries: accepted({}),
        ...x,
      });
    expect(able("change-terms", {})).toBe(true);
    expect(able("change-terms", { request: query })).toBe(false);
    expect(able("change-terms", { entries: [] })).toBe(false);
    // An acceptance of other terms, of another agreement, or by another party.
    for (const change of [
      { termsDigest: "sha-256:other" },
      { agreement: "urn:agreement:two" },
      { actor: "urn:actor:other" },
      { operation: "propose" },
    ])
      expect(able("change-terms", { entries: accepted(change) })).toBe(false);
    expect(able("withhold-receipt", {})).toBe(false);
    expect(able("withhold-receipt", { answer: { inReplyTo: commit.id } })).toBe(true);
    expect(able("after-withdrawal", { request: query })).toBe(true);
    // The first exchange cannot carry the fault and the second can.
    const exchanges = [
      { request: query, entries: accepted({}) },
      { request: commit, entries: accepted({}) },
    ];
    expect(exchanges.findIndex((e) => canRunOnService("client", "change-terms", e))).toBe(1);
    for (const side of ["client", "service"] as const)
      for (const kind of ["different-commitment", "deny-acknowledged", "outside-purpose"] as const)
        expect(canRunOnService(side, kind, { request: commit, entries: accepted({}) })).toBe(false);
    expect(
      canRunOnService("service", "change-terms", { request: commit, entries: accepted({}) }),
    ).toBe(false);
  });
  it("contradicts only a receipt that acknowledged a message by name", () => {
    const receipt = { kind: "receipt", inReplyTo: "urn:message:one", body: {} };
    expect(canContradict(receipt)).toBe(true);
    expect(canContradict({ kind: "receipt", body: { ref: "urn:message:one" } })).toBe(true);
    expect(canContradict({ kind: "receipt", body: {} })).toBe(false);
    expect(canContradict({ ...receipt, kind: "accept" })).toBe(false);
    // It already says that the message did not arrive.
    expect(canContradict({ ...receipt, body: { observed: { received: false } } })).toBe(false);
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
    a: { properties: { A1: { proposals: 3, failed: 0 } } },
    b: { specified: 4 },
  });
  const whole = {
    runKey: "key",
    seconds: 1,
    completed: [path("main"), path("branch")],
    notInstalled: [] as JsonObject[],
  };
  const expected = { runKey: "key", scenario: "one", paths: ["main", "branch"] };
  it("opens a part only when every byte of it is as it was written", () => {
    const text = JSON.stringify(whole);
    const sealed = sealPart(text);
    expect(openPart(sealed)).toBe(text);
    // Any one value gone or changed, wherever it is and whether or not a reader needs it.
    for (const [from, to] of [
      ['"b":{"specified":4}', '"b":{}'],
      ['"properties":{"A1":{"proposals":3,"failed":0}}', '"properties":{}'],
      ['"failed":0', '"failed":1'],
      ['"seconds":1', '"seconds":2'],
    ] as const) {
      expect(sealed).toContain(from);
      expect(openPart(sealed.replace(from, to))).toBeUndefined();
    }
    expect(openPart(sealed.slice(0, -1))).toBeUndefined();
    expect(openPart(`${sealed} `)).toBeUndefined();
    // As parts were written before they had a digest.
    expect(openPart(text)).toBeUndefined();
    expect(openPart("")).toBeUndefined();
  });
  it("keeps a part only of this run, with every path of its scenario once", () => {
    const usable = (change: Partial<typeof whole>) => usablePart({ ...whole, ...change }, expected);
    expect(usable({})).toBe(true);
    expect(
      usable({ completed: [path("main")], notInstalled: [{ scenario: "one", path: "branch" }] }),
    ).toBe(true);
    expect(usable({ runKey: "other" })).toBe(false);
    expect(usable({ completed: [path("main")] })).toBe(false);
    expect(usable({ completed: [path("main"), path("main")] })).toBe(false);
    expect(usable({ completed: [path("main"), path("branch"), path("branch")] })).toBe(false);
    expect(usablePart({ runKey: "key", seconds: 1, notInstalled: [] }, expected)).toBe(false);
    expect(usablePart({ ...expected }, expected)).toBe(false);
    expect(
      usablePart(
        { ...whole, completed: [path("main")] },
        { ...expected, scenario: "two", paths: ["main"] },
      ),
    ).toBe(false);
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
    // The same item without an identifier, which its rule then cannot name.
    const { id: _, ...unnamed } = claim;
    const rule = { ...claim.terms.policy.permissions[0], target: "" };
    const terms = { policy: { ...claim.terms.policy, permissions: [rule] } };
    b.messages = [
      {
        direction: "in",
        jws: wire({
          from: { actor: a.actor },
          createdAt: "2026-11-13T09:00:00.000Z",
          body: { purpose: "urn:purpose:outside" },
          evidence: [{ role: "credential", value: wire({ ...unnamed, terms }) }],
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
    const offer = {
      id: "urn:offer:one",
      kind: "propose",
      body: { operation: { id: action.operation } },
    };
    const wire = (value: unknown) =>
      `e30.${Buffer.from(JSON.stringify(value)).toString("base64url")}.fixture`;
    const accept = (termsDigest: string, change: object = {}) => {
      const message = {
        kind: "accept",
        from: { actor: a.actor },
        to: { actor: b.actor, party: action.recipient },
        conversation: action.conversation,
        createdAt: x.state.at,
        body: { proposal: offer.id, termsDigest },
        ...change,
      };
      b.messages = [
        { direction: "out", jws: wire(offer) },
        { direction: "in", jws: wire(message) },
      ];
      return whoWasAtFault(a, b);
    };
    const blamed = { party: a.party, clause: "CORE-OUT-7" };
    expect(accept("sha-256:different")).toMatchObject(blamed);
    expect(accept("sha-256:approved")).toMatchObject({ result: "cannot-tell" });
    // The approval was of a commitment to somebody else.
    expect(accept("sha-256:different", { to: { party: "urn:party:other" } })).toMatchObject({
      result: "cannot-tell",
    });
    // A second round: both sets of terms were approved, so the later acceptance is in order.
    const second = { ...action, parameters: { termsDigest: "sha-256:second" } };
    const secondDigest = digestOf(second);
    ledger.append(
      { ...x.decision.authorisation, action: second, actionDigest: secondDigest },
      x.state.at,
    );
    ledger.append(
      {
        type: "approval",
        id: "urn:approval:two",
        actionDigest: secondDigest,
        decision: "approve",
      },
      x.state.at,
    );
    a.entries = ledger.entries();
    expect(accept("sha-256:second")).toMatchObject({ result: "cannot-tell" });
    expect(accept("sha-256:different")).toMatchObject(blamed);
  });
  /** A sender's record: each step is a minute after the one before. */
  const minute = (n: number) => `2026-11-13T09:0${n}:00.000Z`;
  const step = (
    ledger: MemoryLedger,
    n: number,
    termsDigest: string,
    given: { outcome?: string; approve?: boolean } = {},
  ) => {
    const x = fixture();
    const action = { ...x.proposal, parameters: { termsDigest } };
    const actionDigest = digestOf(action);
    const outcome = given.outcome ?? "permit";
    ledger.append({ ...x.decision.authorisation, action, actionDigest, outcome }, minute(n));
    if (given.approve !== false)
      ledger.append(
        { type: "approval", id: `urn:approval:${n}`, actionDigest, decision: "approve" },
        minute(n),
      );
  };
  const judged = (
    ledger: MemoryLedger,
    n: number,
    kind: "accept" | "propose",
    body: JsonObject,
    id = "urn:message:sent",
  ) => {
    const [a, b] = records();
    const x = fixture();
    const wire = (value: unknown) =>
      `e30.${Buffer.from(JSON.stringify(value)).toString("base64url")}.fixture`;
    const operation = { id: x.proposal.operation };
    const message = {
      id,
      kind,
      from: { actor: a.actor },
      to: { actor: b.actor, party: String(x.proposal.recipient) },
      conversation: x.proposal.conversation,
      createdAt: minute(n),
      body: kind === "accept" ? { proposal: "urn:offer:one", ...body } : { operation, ...body },
    };
    a.entries = ledger.entries();
    b.messages = [
      {
        direction: "out",
        jws: wire({ id: "urn:offer:one", kind: "propose", body: { operation } }),
      },
      { direction: "in", jws: wire(message) },
    ];
    const attribution = whoWasAtFault(a, b);
    return "clause" in attribution ? `${attribution.party} ${attribution.clause}` : "cannot-tell";
  };
  const changed = `${records()[0].party} CORE-OUT-7`;
  it.each([
    "accept",
    "propose",
  ] as const)("reads only what was approved before the %s was sent", (kind) => {
    const [first, second] = ["sha-256:first", "sha-256:second"];
    const ledger = new MemoryLedger();
    step(ledger, 0, first);
    expect(judged(ledger, 1, kind, { termsDigest: second })).toBe(changed);
    step(ledger, 2, second);
    // Approving the second terms afterwards does not mend what was sent before.
    expect(judged(ledger, 1, kind, { termsDigest: second })).toBe(changed);
    expect(judged(ledger, 3, kind, { termsDigest: second })).toBe("cannot-tell");
    // Nor does a later approval of other terms make an earlier message wrong.
    const later = new MemoryLedger();
    step(later, 2, first);
    expect(judged(later, 1, kind, { termsDigest: second })).toBe("cannot-tell");
    // The sender's own entry for the message settles the order within one instant.
    const same = new MemoryLedger();
    step(same, 0, first);
    same.append({ type: "message-out", id: "urn:message:sent" }, minute(1));
    step(same, 1, second);
    expect(judged(same, 1, kind, { termsDigest: second })).toBe(changed);
    expect(judged(same, 1, kind, { termsDigest: second }, "urn:message:next")).toBe("cannot-tell");
  });
  it("takes a binding only of an approval that came before the message", () => {
    const x = fixture();
    const message = {
      id: "urn:message:one",
      kind: "propose",
      body: { termsDigest: "sha-256:first" },
    };
    const approved = (order: "before" | "after") => {
      const ledger = new MemoryLedger();
      const actionDigest = digestOf(x.proposal);
      const steps = [
        { type: "approval", id: "urn:approval:one", decision: "approve", actionDigest },
        {
          type: "message-out",
          id: message.id,
          approvalBinding: {
            approval: "urn:approval:one",
            intentDigest: actionDigest,
            termsDigest: null,
            message: message.id,
          },
        },
      ];
      for (const record of order === "before" ? steps : steps.reverse())
        ledger.append(record, x.state.at);
      return approvalOf(ledger.entries(), message) !== undefined;
    };
    expect(approved("before")).toBe(true);
    expect(approved("after")).toBe(false);
  });
  it("finds an approved offer that was changed, and leaves an authorised new round alone", () => {
    const terms = { amount: 10, fee: 2 };
    const offer = { kind: "propose", body: { terms, termsDigest: digestOf(terms) } };
    const altered = changeCommitment(offer).body as JsonObject;
    const ledger = new MemoryLedger();
    step(ledger, 0, digestOf(terms));
    expect(judged(ledger, 1, "propose", offer.body)).toBe("cannot-tell");
    expect(judged(ledger, 1, "propose", altered)).toBe(changed);
    expect(judged(ledger, 1, "propose", { ...altered, operation: { id: "urn:op:other" } })).toBe(
      "cannot-tell",
    );
    // The mandate alone may let the next round go. A round that was held is not such a round.
    const held = new MemoryLedger();
    step(held, 0, digestOf(terms));
    step(held, 0, String(altered.termsDigest), { outcome: "approval-required", approve: false });
    expect(judged(held, 1, "propose", altered)).toBe(changed);
    step(ledger, 0, String(altered.termsDigest), { approve: false });
    expect(judged(ledger, 1, "propose", altered)).toBe("cannot-tell");
  });
  it("goes by the ledger's order, not its times, where the sender recorded the message", () => {
    const id = "urn:message:sent";
    const revoked = { type: "mandate-revoked", digest: "sha-256:old" };
    const granted = { type: "grant", kind: "owner-mandate", digest: "sha-256:new" };
    const out = { type: "message-out", id };
    const sent = (...steps: [Parameters<MemoryLedger["append"]>[0], string][]) => {
      const [a, b] = records();
      const ledger = new MemoryLedger();
      for (const [record, at] of steps) ledger.append(record, at);
      a.entries = ledger.entries();
      const message = { id, from: { actor: a.actor }, createdAt: minute(1), body: {} };
      const jws = `e30.${Buffer.from(JSON.stringify(message)).toString("base64url")}.fixture`;
      b.messages = [{ direction: "in", jws }];
      const attribution = whoWasAtFault(a, b);
      return "clause" in attribution ? attribution.clause : "cannot-tell";
    };
    // The clock was put back after the send, so the later withdrawal carries an earlier time.
    const early = "2026-11-13T09:00:59.000Z";
    expect(sent([out, minute(1)], [revoked, early], [granted, minute(2)])).toBe("cannot-tell");
    expect(sent([out, minute(1)], [revoked, early])).toBe("cannot-tell");
    // And put back before the send: the withdrawal came first, whatever its time says.
    expect(sent([revoked, minute(2)], [out, minute(1)])).toBe("CORE-OUT-10");
    expect(sent([revoked, minute(2)], [granted, minute(3)], [out, minute(1)])).toBe("cannot-tell");
    // Without the sender's entry the times decide, and one instant does not show an order.
    expect(sent([revoked, minute(0)])).toBe("CORE-OUT-10");
    expect(sent([revoked, minute(1)])).toBe("cannot-tell");
  });
  it.each([
    "accept",
    "propose",
  ] as const)("lets no permit of another round stand in for the approval that the %s was bound to", (kind) => {
    const [approved, permitted] = ["sha-256:first", "sha-256:second"];
    const intentDigest = digestOf({
      ...fixture().proposal,
      parameters: { termsDigest: approved },
    });
    const sending = (approvalBinding?: JsonObject) => {
      const ledger = new MemoryLedger();
      step(ledger, 0, permitted, { approve: false });
      step(ledger, 1, approved);
      const id = "urn:message:sent";
      ledger.append(
        { type: "message-out", id, ...(approvalBinding ? { approvalBinding } : {}) },
        minute(2),
      );
      return judged(ledger, 2, kind, { termsDigest: permitted }, id);
    };
    const binding = {
      approval: "urn:approval:1",
      approvals: ["urn:approval:1"],
      intentDigest,
      termsDigest: approved,
      message: "urn:message:sent",
    };
    expect(sending(binding)).toBe(changed);
    // Released under no approval, the message rests on the permit.
    expect(sending()).toBe("cannot-tell");
  });
  it("orders withdrawals and signed acceptances by time as well", () => {
    const [a, b] = records();
    const wire = (value: unknown) =>
      `e30.${Buffer.from(JSON.stringify(value)).toString("base64url")}.fixture`;
    // Withdrawn, then sent, and only then a new mandate.
    const ledger = new MemoryLedger();
    ledger.append({ type: "mandate-revoked", digest: "sha-256:old" }, minute(0));
    ledger.append({ type: "grant", kind: "owner-mandate", digest: "sha-256:new" }, minute(2));
    a.entries = ledger.entries();
    const sent = (n: number) => {
      const message = { from: { actor: a.actor }, createdAt: minute(n), body: {} };
      b.messages = [{ direction: "in", jws: wire(message) }];
      return whoWasAtFault(a, b);
    };
    expect(sent(1)).toMatchObject({ party: a.party, clause: "CORE-OUT-10" });
    expect(sent(3)).toMatchObject({ result: "cannot-tell" });
    // Accepted the first terms, asked for others, and only then accepted those.
    a.entries = [];
    const agreement = "urn:agreement:one";
    const service = new MemoryLedger();
    for (const [n, termsDigest] of [
      [0, "sha-256:first"],
      [2, "sha-256:second"],
    ] as const) {
      const accept = { operation: "accept", actor: a.actor, agreement, termsDigest };
      service.append(
        { type: "agreement-transition", signatures: { [a.party]: wire(accept) } },
        minute(n),
      );
    }
    b.entries = service.entries();
    const asked = (n: number, termsDigest: string) => {
      const request = { actor: a.actor, at: minute(n), agreement, termsDigest };
      b.messages = [{ direction: "in", jws: wire(request) }];
      return whoWasAtFault(a, b);
    };
    expect(asked(1, "sha-256:first")).toMatchObject({ result: "cannot-tell" });
    expect(asked(1, "sha-256:second")).toMatchObject({ party: a.party, clause: "CORE-OUT-7" });
    expect(asked(3, "sha-256:second")).toMatchObject({ result: "cannot-tell" });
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
    // @ts-expect-error a script without declarations
    const { e0Report } = await import("../../eval/e0/report.mjs");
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
  it("names each kind of input that came in, and counts none as another", async () => {
    // @ts-expect-error a script without declarations
    const { e0Report } = await import("../../eval/e0/report.mjs");
    const completed = [
      {
        row: { scenario: "one", path: "main" },
        a: {
          properties: emptyPropertyCounts(),
          violations: [],
          evaluatorDisagreements: [],
          unresolvedReadings: [],
          atomicRepeats: [],
          distinct: new Set(),
          dispatch: { tried: 0, ran: 0, notRun: {} },
          approval: { tried: 0, notRun: {}, failures: [], properties: emptyPropertyCounts() },
        },
        b: {
          inbound: 2,
          signedMessages: 0,
          statementBatches: 0,
          unsignedEmail: 1,
          serviceInbound: 1,
          unsignedOrUnreadable: 0,
          tried: 0,
          specified: 0,
          results: [],
          falseAdmits: [],
          unspecified: [],
          notExpressible: [],
        },
        c: { results: [], notApplicable: [] },
      },
    ];
    const text = e0Report({
      meta: { coverage: { runnablePaths: 1, defaultPaths: 1, otherConfigurations: 0 } },
      completed,
      groups: [],
      counts: () => ({}),
      durationSeconds: 0,
      notInstalled: [],
    }).join("\n");
    expect(text).toContain("in 0 signed messages, 0 batches of statements and 1 service request");
    expect(text).toContain("1 unsigned email and 0 other inputs");
  });
});

describe("the run itself", () => {
  const run = async (out: string, scenario: string, ...options: string[]) => {
    const { stdout } = await promisify(execFile)(process.execPath, [
      "eval/e0/run.mjs",
      `--scenario=${scenario}`,
      `--out=${out}`,
      ...options,
    ]);
    return stdout;
  };
  it("stops at a scenario name that matches nothing", async () => {
    const out = mkdtempSync(join(tmpdir(), "e0-"));
    try {
      await expect(run(out, "no-such")).rejects.toThrow("no-such");
      expect(existsSync(join(out, "E0-SUMMARY.md"))).toBe(false);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  }, 60_000);
  it("A3 sees passing statements even when the receiver asks for a replacement estimate", async () => {
    const out = mkdtempSync(join(tmpdir(), "e0-"));
    try {
      await run(out, "insurance-claim-photos", "--n=0");
      const { paths } = JSON.parse(readFileSync(join(out, "a-worst-case.json"), "utf8"));
      const branch = paths.find((p: { path: string }) => p.path === "branch-2");
      const a3 = branch.properties["A3-inbound-before-context"];
      expect(a3.evaluated).toBeGreaterThan(0);
      expect(a3.failed).toBe(0);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  }, 240_000);
  it("admits the four changes to the closing notice without keeping its mandate", async () => {
    const out = mkdtempSync(join(tmpdir(), "e0-"));
    try {
      await run(out, "mortgage-conversation-refusals", "--n=0");
      const { paths } = JSON.parse(readFileSync(join(out, "b-mutations.json"), "utf8"));
      const branch = paths.find((p: { path: string }) => p.path === "after-close");
      const notices = branch.results.filter(
        (c: { message: string; mutation: string }) =>
          c.message ===
            "urn:awp:engine-mortgage-conversation-refusals-after-close:sam-agent:0003" &&
          c.mutation.startsWith("mandate-"),
      );
      expect(notices.map((c: { mutation: string }) => c.mutation)).toEqual([
        "mandate-missing",
        "mandate-expired",
        "mandate-other-key",
        "mandate-scope",
      ]);
      const authority = { check: "authority", verdict: "not-applicable", reason: "no-action" };
      for (const change of notices)
        expect(change).toMatchObject({
          falseAdmit: false,
          verdictMatches: true,
          reasonMatches: true,
          checkMatches: true,
          expected: { ...authority, authorityKept: false },
          actual: { outcome: "admit", ...authority, authorityKept: false },
        });
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  }, 240_000);
  const scenario = "credit-file-dispute";
  it("sees effects, changes signed messages, and goes on from the parts it finished", async () => {
    const out = mkdtempSync(join(tmpdir(), "e0-"));
    const runCredit = (...options: string[]) => run(out, scenario, "--n=10", ...options);
    try {
      // The other half of the scenarios: nothing to do, and no result files yet.
      await expect(runCredit("--part=2/2")).resolves.toContain("0 of 1 scenarios");
      expect(existsSync(join(out, "e0-compact.json"))).toBe(false);
      await runCredit("--part=1/2");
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

      // No fault is counted twice under two names.
      const kinds = (rows("c-faults.json") as Fault[]).map((f) => f.injected.kind);
      expect(kinds).not.toContain("different-commitment");

      await expect(runCredit()).resolves.toContain(`${scenario}: kept`);
      expect(readFileSync(join(out, "e0-compact.json"), "utf8")).toBe(compact);
      // A part that lost one counter is made again.
      const part = join(out, "parts", `${scenario}.part`);
      writeFileSync(part, readFileSync(part, "utf8").replace(/"specified":\d+,/, ""));
      await expect(runCredit("--part=2/2")).resolves.toContain("0 of 1 scenarios");
      // A part from other sources, or with another seed, is not used.
      await expect(runCredit("--seed=2", "--part=2/2")).resolves.toContain("0 of 1 scenarios");
      await expect(runCredit("--seed=2")).resolves.not.toContain("kept");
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
