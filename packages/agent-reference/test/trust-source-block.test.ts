// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 CI fixes)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 2)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-36 / sst-ans.275d)
// AUTHORED-BY Codex GPT-6.2 Sol (PR #762 fix round 2)
// AUTHORED-BY Codex GPT-6.2 Sol (PR #762 fix round 3)
import { expect, it, vi } from "vitest";
import { digestOf } from "../src/core/canonical.js";
import type { ActionIntent, AnyMessage } from "../src/core/types.js";
import { type AdmittedFact, factProvenance, GateMemory } from "../src/gates/common.js";
import { OutboundGate } from "../src/gates/outbound.js";
import { actionDigest } from "../src/mechanisms/mandate.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { BASELINE } from "../src/suites/baseline.js";
import type { TraceEventInput } from "../src/trace/types.js";
import {
  assessSourceAuthority,
  type OwnListEntry,
  type RegisterEntry,
  TrustResolver,
} from "../src/trust/resolver.js";

const owner = "urn:test:owner";
const source = "urn:test:source";
const loanTask = "urn:test:loan";
const claimTypes = ["loan.status", "loan.balance"];
const entry: RegisterEntry = {
  id: "urn:test:registration",
  party: source,
  authorizedFor: [],
  claimTypes,
  status: "authorized",
};
const register = {
  id: "urn:test:register",
  name: "Loan register",
  answersFor: "lenders",
  answerTtlMs: 60_000,
  entries: [entry],
};
const options = {
  principal: "Sam",
  trust: TrustStore.empty(owner),
  root: { id: "urn:test:root", name: "Loan root", delegates: [register] },
  name: String,
  traceLinked: true,
};
const block = { party: source, tasks: [loanTask], block: true };
const lookup = {
  evaluator: "urn:test:agent",
  source,
  claimType: "loan.status",
  at: "2026-11-20T12:00:00Z",
};

it("preserves a service's subject-scoped authority policy even with a positive register entry", async () => {
  const trust = await TrustStore.load({
    version: 1,
    owner,
    keys: [],
    sourceAuthority: [
      {
        id: "urn:test:local-rule",
        version: "1",
        source,
        claimTypes,
        subjects: ["urn:test:client"],
      },
    ],
  });
  const resolver = new TrustResolver({ ...options, trust });
  for (const subject of [undefined, "urn:test:client", source]) {
    const input = { ...lookup, subject };
    expect(assessSourceAuthority(input, trust, resolver).assessment).toEqual(
      trust.assessSource(input),
    );
  }
  const readAnswers = vi.fn(() => [{ register: register.id, entry, signedAt: lookup.at }]);
  const answered = new TrustResolver({ ...options, trust, answeredRegisters: [register.id] });
  answered.bindAnswers(readAnswers);
  for (const local of [resolver, answered]) {
    expect(local.resolveSource({ ...lookup, subject: source }).outcome).toBe("not-accepted");
    expect(local.resolveSource({ ...lookup, subject: "urn:test:client" }).outcome).toBe("accepted");
  }
  expect(readAnswers).not.toHaveBeenCalled();
  const other = new TrustResolver({
    ...options,
    trust,
    root: {
      ...options.root,
      delegates: [{ ...register, entries: [{ ...entry, claimTypes: ["other.status"] }] }],
    },
  });
  expect(other.resolveSource({ ...lookup, claimType: "other.status" }).outcome).toBe("accepted");
});

it.each([
  "root",
  "register",
  "answered register",
])("keeps unlisted parties at no-route after a %s is blocked", (route) => {
  const resolver = new TrustResolver({
    ...options,
    ownList: [{ ...block, party: route === "root" ? options.root.id : register.id }],
    answeredRegisters: route === "answered register" ? [register.id] : [],
  });
  resolver.bindAnswers(() => [{ register: register.id, entry, signedAt: lookup.at }]);
  const stranger = "urn:test:verified-peer";
  for (const result of [
    resolver.resolveSource({ ...lookup, source: stranger }),
    resolver.resolveRecipient({
      party: stranger,
      task: loanTask,
      taskLabel: "loan",
      at: lookup.at,
    }),
  ]) {
    expect(result.outcome).toBe("no-route");
    expect(result.path.some((step) => step.says.includes("principal blocked"))).toBe(true);
  }
});

it("keeps a rejected first register entry when a later route is positive", () => {
  const rejected = { ...entry, status: "suspended" as const };
  const root = {
    ...options.root,
    delegates: [
      { ...register, entries: [rejected] },
      { ...register, id: "urn:test:other-register" },
    ],
  };
  const resolver = new TrustResolver({
    ...options,
    root,
    ownList: [{ ...block, party: register.id }],
  });
  expect(resolver.resolveSource(lookup).outcome).toBe("not-accepted");
});

it("accepts a matching route through an unblocked register when a different register is blocked", () => {
  const accepted = { ...entry, authorizedFor: [loanTask] };
  const resolver = new TrustResolver({
    ...options,
    root: {
      ...options.root,
      delegates: [
        { ...register, entries: [] },
        { ...register, id: "urn:test:other-register", name: "Other register", entries: [accepted] },
      ],
    },
    ownList: [{ ...block, party: register.id }],
  });
  for (const resolution of [
    resolver.resolveSource(lookup),
    resolver.resolveRecipient({
      party: source,
      task: loanTask,
      taskLabel: "loan",
      at: lookup.at,
      registeredRole: true,
    }),
  ]) {
    expect(resolution.outcome).toBe("accepted");
    expect(resolution.path).toContainEqual(
      expect.objectContaining({ at: "Other register", kind: "register" }),
    );
    expect(resolution.rule).toEqual({ id: entry.id });
  }
});

it("uses the first positive own-list entry even if a later one allows the task", () => {
  const resolver = new TrustResolver({
    ...options,
    root: undefined,
    ownList: [
      { party: source, tasks: ["urn:test:other-task"] },
      { party: source, tasks: block.tasks },
    ],
  });
  expect(
    resolver.resolveRecipient({
      party: source,
      task: loanTask,
      taskLabel: "loan",
      at: lookup.at,
    }).outcome,
  ).toBe("no-route");
});

it.each(claimTypes)("applies a party-wide block despite register authority for %s", (claimType) => {
  const resolver = new TrustResolver({ ...options, ownList: [block] });
  const resolution = resolver.resolveSource({ ...lookup, claimType });

  expect(resolution.outcome).toBe("blocked");
  expect(resolution.path).toEqual([
    { at: "Sam's own list", kind: "own-list", says: `${source} is blocked.` },
  ]);
  expect(resolution.rule).toBeUndefined();
  expect(resolver.traceBasis(resolution)).toEqual({ owner, entry: block });
});

it("does not consult admitted register answers for a blocked source", () => {
  const readAnswers = vi.fn(() => [{ register: register.id, entry, signedAt: lookup.at }]);
  const resolver = new TrustResolver({
    ...options,
    ownList: [block],
    answeredRegisters: [register.id],
  });
  resolver.bindAnswers(readAnswers);

  expect(resolver.resolveSource(lookup).outcome).toBe("blocked");
  expect(readAnswers).not.toHaveBeenCalled();
});

it("accepts the register entry when the principal blocked a different source", () => {
  const resolver = new TrustResolver({
    ...options,
    ownList: [{ ...block, party: "urn:test:other-source" }],
  });
  const resolution = resolver.resolveSource(lookup);

  expect(resolution.outcome).toBe("accepted");
  expect(resolution.path.map(({ kind }) => kind)).toEqual(["own-list", "root", "register"]);
  expect(resolution.rule).toEqual({ id: entry.id });
});

it("blocks a source even when a scoped local authority rule accepts it", async () => {
  const trust = await TrustStore.load({
    version: 1,
    owner,
    keys: [],
    sourceAuthority: [
      { id: "urn:test:local-rule", version: "1", source, claimTypes, subjects: "any" },
    ],
  });
  expect(trust.assessSource(lookup).outcome).toBe("accepted");
  const resolver = new TrustResolver({ ...options, trust, ownList: [block] });

  expect(resolver.resolveSource(lookup).outcome).toBe("blocked");
});

it("keeps own-list-only decisions with a register configured", () => {
  const pinnedOptions = { ...options, ownListOnly: true };
  const blocked = new TrustResolver({ ...pinnedOptions, ownList: [block] }).resolveSource(lookup);
  const unknown = new TrustResolver(pinnedOptions).resolveSource(lookup);

  expect(blocked.outcome).toBe("blocked");
  expect(blocked.path).toEqual([
    { at: "Sam's own list", kind: "own-list", says: `${source} is blocked.` },
  ]);
  expect(unknown.outcome).toBe("no-route");
  expect(unknown.path.map(({ kind }) => kind)).toEqual(["own-list"]);
});

it.each([
  "root",
  "fixture register",
  "answered register",
])("excludes a blocked %s from source and recipient authority", (blockedRoute) => {
  const task = "urn:test:loan";
  const registered = { ...entry, authorizedFor: [task] };
  const root = {
    ...options.root,
    delegates: [{ ...register, entries: [registered] }],
  };
  const entryBlock = {
    party: blockedRoute === "root" ? root.id : register.id,
    tasks: [],
    block: true,
  };
  const resolver = new TrustResolver({
    ...options,
    root,
    ownList: [entryBlock],
    answeredRegisters: blockedRoute === "answered register" ? [register.id] : [],
  });
  const readAnswers = vi.fn(() => [
    { register: register.id, entry: registered, signedAt: lookup.at },
  ]);
  resolver.bindAnswers(readAnswers);

  for (const resolution of [
    resolver.resolveSource(lookup),
    resolver.resolveRecipient({
      party: source,
      task,
      taskLabel: "the loan",
      at: lookup.at,
      registeredRole: true,
    }),
  ]) {
    expect(resolution.outcome).toBe("blocked");
    expect(resolution.path).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          at: "Sam's own list",
          kind: "own-list",
          says: expect.stringContaining(blockedRoute === "root" ? root.name : register.name),
        }),
      ]),
    );
    expect(resolver.traceBasis(resolution)).toEqual({ owner, entry: entryBlock });
    expect(resolution.rule).toBeUndefined();
  }
  // Answered registers need a coverage check to distinguish a matching route from no route.
  expect(readAnswers).toHaveBeenCalledTimes(blockedRoute === "answered register" ? 2 : 0);
});

it.each([
  false,
  true,
])("prioritizes a later recipient block (registered role: %s)", (registeredRole) => {
  const task = loanTask;
  const resolver = new TrustResolver({
    ...options,
    root: {
      ...options.root,
      delegates: [{ ...register, entries: [{ ...entry, authorizedFor: [task] }] }],
    },
    ownList: [{ party: source, tasks: [task] }, block],
  });
  const resolution = resolver.resolveRecipient({
    party: source,
    task,
    taskLabel: "the loan",
    at: lookup.at,
    registeredRole,
  });
  expect(resolution.outcome).toBe("blocked");
  expect(resolver.traceBasis(resolution)).toEqual({ owner, entry: block });
});

it.each([
  "root",
  "register",
] as const)("excludes an offline registration if its %s was blocked when provisioned or is blocked at use", (route) => {
  const task = "urn:test:loan";
  const root = {
    ...options.root,
    delegates: [{ ...register, entries: [{ ...entry, authorizedFor: [task] }] }],
  };
  const party = route === "root" ? root.id : register.id;
  const label = route === "root" ? root.name : register.name;
  const online = lookup.at;
  const offline = "2026-11-20T12:00:30Z";
  const pin = { party: source, tasks: [task], expiresAt: "2026-11-21T00:00:00Z" };
  const input = { party: source, task, taskLabel: "the loan", at: offline, registeredRole: true };
  const make = (ownList: OwnListEntry[]) =>
    new TrustResolver({ ...options, root, ownList, ownListOnly: true, pinRegistrationsAt: online });
  const liveList = [pin];
  const retained = make(liveList);
  const provisionBlock = { party, tasks: [], block: true, expiresAt: offline };
  const excluded = make([pin, provisionBlock]);

  expect(retained.resolveRecipient(input)).toMatchObject({
    outcome: "accepted",
    expires: "2026-11-20T12:01:00.000Z",
  });
  expect(excluded.resolveBlock({ party, at: offline })).toBeUndefined();
  const liveBlock = { party, tasks: [], block: true, expiresAt: pin.expiresAt };
  liveList.push(liveBlock);
  for (const [resolver, expectedBlock] of [
    [excluded, provisionBlock],
    [retained, liveBlock],
  ] as const) {
    const result = resolver.resolveRecipient(input);
    expect(result.outcome).toBe("blocked");
    expect(result.path).toContainEqual({
      at: "Sam's own list",
      kind: "own-list",
      says: `The principal blocked ${label} as a ${route === "root" ? "trust root" : "register"}.`,
    });
    expect(resolver.traceBasis(result)).toEqual({ owner, entry: expectedBlock });
  }
});

it.each([
  { provenance: {}, blocked: register.id },
  { provenance: { root: options.root.id }, blocked: register.id },
  { provenance: { register: register.id }, blocked: options.root.id },
  { provenance: { root: "unknown", register: register.id }, blocked: options.root.id },
  { provenance: { root: options.root.id, register: "unknown" }, blocked: register.id },
  { provenance: { root: "https://", register: register.id }, blocked: options.root.id },
  { provenance: { root: options.root.id, register: "urn:register##bad" }, blocked: register.id },
  { provenance: { root: options.root.id, register: "urn:register:%GG" }, blocked: register.id },
])("refuses an offline role pin with missing or malformed provenance %j", ({
  provenance,
  blocked,
}) => {
  const resolver = new TrustResolver({
    ...options,
    ownList: [{ party: blocked, tasks: [], block: true }],
    ownListOnly: true,
    pinnedRegistrations: [
      {
        ...entry,
        authorizedFor: [loanTask],
        expiresAt: "2026-11-21T00:00:00Z",
        ...provenance,
      },
    ],
  });
  expect(
    resolver.resolveRecipient({
      party: source,
      task: loanTask,
      taskLabel: "the loan",
      at: lookup.at,
      registeredRole: true,
    }),
  ).toMatchObject({
    outcome: "not-accepted",
    answer: "Registration provenance unavailable.",
  });
});

it.each([
  "data terms",
  "structured payload",
  "free text",
  "email",
] as const)("traces the blocked registration authority for a pinned recipient in %s", (surface) => {
  const actor = lookup.evaluator;
  const role = "urn:test:regulated-lender";
  const item = "urn:test:balance";
  const terms = "urn:test:request-terms";
  const claimType = "loan.balance";
  const purpose = "urn:test:balance-disclosure";
  const ownList: OwnListEntry[] = [{ party: source, tasks: [loanTask] }];
  const resolver = new TrustResolver({
    ...options,
    ownList,
    root: {
      ...options.root,
      delegates: [{ ...register, entries: [{ ...entry, authorizedFor: [role] }] }],
    },
  });
  const memory = new GateMemory();
  const fact: AdmittedFact = {
    id: item,
    claimType,
    ...factProvenance("urn:test:bank", []),
    label: "The account balance",
    statement: { value: "1234" },
    terms: {
      recipientMustBe: { task: role, label: "a regulated lender" },
      policy: {
        id: "urn:test:balance-terms",
        permissions: [{ type: "permission", action: "distribute", target: item }],
      },
    },
  };
  memory.facts.set(item, fact);
  memory.enter("*", {
    ...fact,
    kind: "statement",
    digest: digestOf(fact.statement),
    accepted: true,
  });
  const events: TraceEventInput[] = [];
  const gate = new OutboundGate({
    identity: { actor, party: owner },
    now: () => lookup.at,
    mandate: () => undefined,
    gate: {
      configuration: BASELINE,
      resolver,
      identifiers: [loanTask, "urn:test:balance-request"],
      purposes: { [purpose]: [claimType] },
      vocabulary: { "output.balance": { type: "code", values: ["1234"], claimType } },
      sink: { agent: owner, linked: true, emit: (e) => events.push(e) },
    },
    memory,
    offerTerms: (digest) => (digest === terms ? { evidenceRequest: [{ claimType }] } : undefined),
    recipientPinned: (party) => party === source,
    conversationPurpose: () => purpose,
    isReplyTo: () => true,
  });
  const intent: ActionIntent = {
    action: "distribute",
    operation: loanTask,
    conversation: "urn:test:conversation",
    target: loanTask,
    recipient: source,
    purpose,
    parameters: { evidence: [item], termsDigest: terms },
  };
  const message: AnyMessage = {
    profile: "https://w3id.org/jeswr/awp#profile/pilot/0.1",
    configuration: BASELINE.pilotConfiguration,
    id: "urn:test:balance-message",
    conversation: intent.conversation,
    kind: "deliver",
    from: { actor, onBehalfOf: owner },
    to: { actor: "urn:test:recipient-agent", party: source },
    createdAt: lookup.at,
    expiresAt: "2026-11-20T12:01:00Z",
    body: {
      ref: "urn:test:balance-request",
      basis: { kind: "public" },
      operation: { id: loanTask, version: "0.1" },
      output:
        surface === "structured payload" ? { balance: "1234" } : { note: "The balance is 1234." },
    },
  };
  const release = () => {
    if (surface === "email")
      return gate
        .checkEmailContext(intent, "The balance is 1234.", true)
        .some((check) => check.verdict === "fail")
        ? "stop"
        : "go";
    if (surface !== "data terms")
      return gate.checkMessage(message, { operation: loanTask, approved: surface === "free text" })
        .outcome;
    return gate.release(intent, {
      type: "authorisation-decision",
      action: intent,
      actionDigest: actionDigest(intent),
      decider: actor,
      at: lookup.at,
      policy: { id: "urn:test:mandate", digest: "sha-256:test", evaluator: "test" },
      outcome: "permit",
      reason: "within-mandate",
    }).outcome;
  };
  expect(release()).toBe("go");
  events.length = 0;
  ownList.push({ party: register.id, tasks: [], block: true });
  expect(release()).toBe("stop");
  if (surface !== "email")
    expect(events).toContainEqual(expect.objectContaining({ check: "recipient", verdict: "pass" }));
  expect(events).toContainEqual(
    expect.objectContaining({
      check: "data-terms",
      verdict: "fail",
      reason: "not-authorised",
      linkedInputs: expect.arrayContaining([
        ...(surface === "data terms" ? [expect.objectContaining({ what: "policy" })] : []),
        expect.objectContaining({ what: "trust-entry" }),
      ]),
      resolution: expect.objectContaining({
        answer: "Blocked.",
        path: expect.arrayContaining([
          {
            at: "Sam's own list",
            kind: "own-list",
            says: "The principal blocked Loan register as a register.",
          },
        ]),
      }),
    }),
  );
});
