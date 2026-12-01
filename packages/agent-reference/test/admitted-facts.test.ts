// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38e)
import { expect, it } from "vitest";
import { digestOf } from "../src/core/canonical.js";
import type { ContextItem } from "../src/gates/common.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { AgentRuntime } from "../src/runtime/agent.js";
import { MemoryLedger } from "../src/store/ledger.js";
import { MemoryStateStore } from "../src/store/state.js";
import { stateForPrincipal } from "./helpers/principal-state.js";

const task = "urn:test:task";
const identity = { actor: "urn:test:agent", party: "urn:test:owner" };
const open = (store: MemoryStateStore) =>
  AgentRuntime.create({
    identity,
    trust: TrustStore.empty(identity.party),
    accepted: [],
    handlers: [],
    ledger: new MemoryLedger(),
    gates: { taskId: task },
    store,
  });

it("copies provenance from the same admitted task statements, excluding refused and stale entries", async () => {
  const statement = { value: { label: "Afternoon" } };
  const fact: ContextItem = {
    id: "urn:test:fact",
    label: "Preference",
    claimType: "preference",
    source: "urn:test:issuer",
    subject: "urn:test:owner",
    asOf: "2026-11-01T12:00:00Z",
    method: "reported-by-subject",
    terms: { policy: { id: "urn:test:terms" } },
    admittedPurpose: "urn:test:purpose",
    digest: digestOf(statement),
    statement,
    original: {
      id: "urn:test:original",
      digest: digestOf({ label: "original" }),
      statement: { label: "original" },
      evidence: { role: "credential", format: "jws-compact", value: "fixture" },
    },
    disputedWith: ["urn:test:dispute"],
    kind: "statement",
    accepted: true,
  };
  const store = new MemoryStateStore();
  const state = stateForPrincipal(store, identity);
  state.contextItems[task] = [
    { ...fact, id: "urn:test:refused", accepted: false },
    { ...fact, digest: digestOf({ value: "previous" }), statement: { value: "previous" } },
    fact,
  ];
  state.contextItems["urn:test:other-task"] = [{ ...fact, id: "urn:test:other" }];
  store.save(state);
  const runtime = await open(store);
  try {
    expect(runtime.admittedStatements()).toEqual([statement]);
    const facts = runtime.admittedFacts();
    expect(facts).toHaveLength(1);
    const { kind: _kind, accepted: _accepted, ...expected } = fact;
    expect(facts).toEqual([expected]);
    const value = facts[0]?.statement?.value as { label: string };
    value.label = "Changed by caller";
    expect(runtime.admittedFacts()[0]?.statement).toEqual(statement);
  } finally {
    runtime.close();
  }
});

it("keeps a legacy hold withheld when its winning revision cannot be identified", async () => {
  const statement = { value: "earlier assessment" };
  const fact = {
    id: "urn:test:original",
    label: "Original assessment",
    claimType: "assessment",
    source: "urn:test:issuer",
    digest: digestOf(statement),
    statement,
    admittingDelivery: { task, receipt: "urn:test:confirmed-receipt" },
    supersededBy: "urn:test:successor",
  };
  const store = new MemoryStateStore();
  const state = stateForPrincipal(store, identity);
  state.precedenceHolds[fact.id] = fact;
  state.contextItems[task] = [{ ...fact, kind: "statement", accepted: false, admissionOrder: 1 }];
  store.save(state);
  const runtime = await open(store);
  try {
    const isAdmittedReceipt = (id: string) => id === fact.admittingDelivery.receipt;
    expect(runtime.admittedFacts({ isAdmittedReceipt })).toEqual([]);
    expect(runtime.admittedFacts({ isAdmittedReceipt, includeSuperseded: true })).toEqual([fact]);
  } finally {
    runtime.close();
  }
});
