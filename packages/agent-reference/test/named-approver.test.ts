// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43)
import { expect, it } from "vitest";
import { loadCase } from "../src/engine/load.js";
import { runScenario } from "../src/engine/run.js";
import { approvalsRuleSchema, ORGANISATION_APPROVAL_TYP } from "../src/gates/approvals.js";
import type { GateContext } from "../src/gates/common.js";
import { type MandateRule, mandateSchema } from "../src/mechanisms/mandate.js";
import { signStatement } from "../src/mechanisms/statements.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { policyDataset, policyFromStore } from "../src/model/store/policy.js";
import { CONFIG_WEBID } from "../src/profile/configurations.js";
import { testKey } from "../src/reference/keys.js";
import { wireDigest } from "../src/runtime/transmission.js";
import { Cast, mandateOf, signClaim } from "../src/scenarios/common.js";
import { FictionalWebIdDirectory } from "../src/standins/webid.js";
import { TrustResolver } from "../src/trust/resolver.js";
import { readNQuads, writeNQuads } from "../src/wire/store-quads.js";

const at = "2026-11-13T09:00:00.000Z";
const end = "2026-11-13T10:00:00.000Z";
const person = "https://reviewer.example/profile#me";
const org = "urn:publisher";
const roleHolder = "urn:role-holder";
const directory = "urn:directory";
const operation = "urn:op:publish-note";
const conversation = "urn:task:publish-note";
const adapter = "urn:adapter:publish-note";
const namedRule = { count: 1, people: [person], distinctFromRequester: true };
const permission = {
  id: "urn:rule:publish-note",
  action: "use",
  type: "permission",
  target: operation,
} satisfies MandateRule;

async function fixture({
  peopleRule = namedRule,
  personDecisions,
  endpoint = true,
  block,
  requester = "urn:requester",
  role = false,
  webId = false,
  invoke = false,
}: {
  peopleRule?: MandateRule["approvals"];
  personDecisions?: GateContext["personDecisions"];
  endpoint?: boolean;
  block?: "party" | "key" | "actor";
  requester?: string;
  role?: boolean;
  webId?: boolean;
  invoke?: boolean;
} = {}) {
  const cast = new Cast(() => new Date(at));
  const publisher = await cast.add(
    { name: "publisher", party: org, actor: "urn:publisher:agent" },
    mandateOf(
      "named-approver",
      [],
      [personDecisions ? permission : { ...permission, approvals: peopleRule }],
    ),
    [operation],
  );
  const reviewer = await cast.add(
    {
      name: "reviewer",
      party: person,
      actor: webId ? "https://reviewer.example/agent#id" : "urn:reviewer:agent",
      ...(endpoint ? { email: "agent@reviewer.example" } : {}),
    },
    mandateOf("reviewer", [], []),
    [],
  );
  const other = await cast.add(
    {
      name: "other",
      party: webId ? "https://other.example/profile#me" : "urn:other",
      actor: webId ? "https://other.example/agent#id" : "urn:other:agent",
    },
    mandateOf("other", [], []),
    [],
  );
  cast.pin("publisher", "reviewer");
  cast.pin("publisher", "other");
  const roleKey = await testKey("named-approver-role");
  const directoryKey = await testKey("named-approver-directory");
  cast.pinIssuer("publisher", roleHolder, roleKey);
  cast.pinIssuer("publisher", directory, directoryKey);
  cast.rule("publisher", {
    id: "urn:directory:rule",
    version: "1",
    source: directory,
    claimTypes: ["organization.role"],
    subjects: "any",
  });

  const trust = cast.trust.get("publisher")!;
  if (block === "key")
    cast.trust.set("publisher", {
      ...trust,
      blockedKeys: [{ kid: reviewer.actorKey.kid, from: at }],
    });
  const resolver = new TrustResolver({
    principal: org,
    name: (id) => id ?? "unknown",
    trust: await TrustStore.load(cast.trust.get("publisher")),
    ownList: [
      { party: org, tasks: [operation] },
      { party: other.identity.party, tasks: [operation] },
      ...(block === "party" || block === "actor"
        ? [{ party: block === "party" ? person : reviewer.identity.actor, tasks: [], block: true }]
        : []),
    ],
  });
  const profiles = webId
    ? new FictionalWebIdDirectory(
        {
          identity: "https://issuer.example/#provider",
          key: await testKey("approver-webid-provider"),
        },
        { identity: "https://issuer.example/#register", key: directoryKey },
        [reviewer, other].map(({ identity, actorKey, ownerKey }) => ({
          actor: identity.actor,
          party: identity.party,
          actorKey,
          partyKey: ownerKey,
        })),
        () => at,
        { from: at, until: end },
      )
    : undefined;
  await profiles?.setup();
  let released = 0;
  const { runtime, ledger } = await cast.runtime(
    "publisher",
    invoke
      ? [
          {
            description: {
              id: operation,
              version: "0.1",
              label: "Publish a note",
              pattern: "invoke",
              access: "public",
              roles: ["initiator"],
              models: [],
              effects: [],
              outcomes: [],
            },
            requiresRepresentation: false,
            intentForInvoke: ({ conversation, peer }, input) => ({
              action: "use",
              operation,
              target: operation,
              conversation: conversation.id,
              recipient: peer.party,
              parameters: input,
            }),
          },
        ]
      : [],
    [
      {
        id: adapter,
        async execute() {
          released++;
          return { conclusion: "completed", observed: {} };
        },
        async reconcile() {
          return { conclusion: "not-executed", reason: "nothing submitted" };
        },
      },
    ],
    webId ? [CONFIG_WEBID] : undefined,
    {
      gates: {
        webId: profiles,
        personDecisions,
        requester,
        resolver,
        reliance: {
          id: "urn:profile:review",
          rules: [
            {
              id: "urn:profile:review:role",
              claimType: "organization.role",
              methods: ["recorded-by-authority"],
              maxAgeDays: 1,
              text: "Use current directory role statements.",
            },
          ],
        },
      },
    },
  );
  if (role) {
    const jws = await signClaim(directoryKey, {
      id: "urn:directory:role",
      issuer: directory,
      subject: roleHolder,
      claimType: "organization.role",
      method: "recorded-by-authority",
      asOf: at,
      organization: org,
      role: "controller",
      subjectKey: roleKey.kid,
      status: "active",
      validFrom: at,
      validUntil: end,
    });
    const admission = await runtime.admitStatements([{ jws }], {
      task: conversation,
      taskId: conversation,
      operation,
    });
    expect(admission, JSON.stringify(ledger.entries().slice(-12))).toMatchObject({ admitted: 1 });
  }
  const propose = (task = conversation) =>
    runtime.runTask({
      taskId: task,
      kind: "publish-note",
      plan: {
        key: `${task}:effect`,
        adapter,
        activityType: "urn:activity:publish-note",
        intent: {
          action: "use",
          operation,
          target: operation,
          recipient: org,
          conversation,
          parameters: { language: "en" },
        },
        params: { language: "en" },
      },
    });
  const held = await (invoke
    ? runtime.startInvocation({
        peer: other.identity,
        operation: { id: operation, version: "0.1" },
        conversation,
        configuration: CONFIG_WEBID,
        discover: false,
        input: {},
        basis: { kind: "public" },
        models: [],
      })
    : propose());
  expect(held.pendingApproval, JSON.stringify(held)).toBeDefined();
  const pending = runtime.pendingApprovals()[0]!;
  const payload = {
    type: "OrganisationApproval",
    id: "urn:approval:note",
    signer: person,
    actor: publisher.identity.actor,
    actionDigest: pending.actionDigest,
    conversation: pending.conversation,
    issuedAt: at,
    validUntil: end,
  };
  const sign = (change: Partial<typeof payload> = {}, key = reviewer.actorKey) =>
    signStatement(key, ORGANISATION_APPROVAL_TYP, { ...payload, ...change });
  const submit = async (change: Partial<typeof payload> = {}, key = reviewer.actorKey) =>
    runtime.submitOrganisationApproval(await sign(change, key));
  return {
    runtime,
    ledger,
    pending,
    reviewer,
    other,
    roleKey,
    profiles,
    sign,
    submit,
    propose,
    released: () => released,
  };
}

it("routes a gate-built request to the named person's bound agent and releases once", async () => {
  const f = await fixture();
  expect(f.runtime.pendingNamedApprovalRequests()).toEqual([
    {
      party: person,
      toActor: f.reviewer.identity.actor,
      endpoints: ["mailto:agent@reviewer.example"],
      conversation,
      actionDigest: f.pending.actionDigest,
      prompt: expect.stringContaining(`Action digest: ${f.pending.actionDigest}`),
    },
  ]);
  const jws = await f.sign();
  expect((await f.runtime.submitOrganisationApproval(jws)).disposition).toBe("accepted");
  expect(f.released()).toBe(1);
  expect(f.runtime.pendingNamedApprovalRequests()).toEqual([]);
  // Re-park the same intent on a different local task. The valid digest alone cannot
  // make an already consumed approval usable again.
  expect((await f.propose("urn:task:retry-note")).pendingApproval).toBe(f.pending.actionDigest);
  expect(await f.runtime.submitOrganisationApproval(jws)).toMatchObject({
    disposition: "rejected",
    reason: "approval-denied",
    outbound: [],
  });
  expect(f.released()).toBe(1);
});

it("accepts the named party's own pinned key for a person decision", async () => {
  const f = await fixture({ personDecisions: [{ action: "use", decider: { person } }] });
  expect((await f.submit({}, f.reviewer.ownerKey)).disposition).toBe("accepted");
  expect(f.released()).toBe(1);
});

it("checks the current WebID actor binding when that identity suite is selected", async () => {
  const valid = await fixture({ webId: true });
  expect((await valid.submit()).disposition).toBe("accepted");
  expect(valid.released()).toBe(1);

  const changed = await fixture({ webId: true });
  await changed.profiles!.swapProfile(
    changed.reviewer.identity.actor,
    await testKey("changed-approver-profile"),
  );
  expect(await changed.submit()).toMatchObject({
    disposition: "rejected",
    reason: "approval-denied",
    outbound: [],
  });
  expect(changed.released()).toBe(0);
});

it("rechecks a named person's WebID binding when transmitting an approved message", async () => {
  const f = await fixture({ webId: true, invoke: true });
  const approval = await f.submit();
  expect(approval.outbound, JSON.stringify(approval)).toHaveLength(1);
  const [outbound] = approval.outbound;
  const request = {
    messageId: outbound!.id,
    binding: "fictional-provider",
    externalId: "fictional-delivery",
    wireDigest: wireDigest(outbound!.wire),
  };
  expect(await f.runtime.checkTransmission(request)).toEqual({ ok: true });
  await f.profiles!.swapProfile(f.reviewer.identity.actor, await testKey("changed-before-send"));
  const sent: string[] = [];
  expect(
    await f.runtime.transmit(request, {
      async send() {
        sent.push(outbound!.id);
        return { outcome: "accepted", providerRef: "fictional" };
      },
    }),
  ).toMatchObject({ status: "refused", reason: "not-authorised" });
  expect(sent).toEqual([]);
});

it("refuses a trusted signer who is not named, and keeps the hold usable", async () => {
  const f = await fixture();
  expect(await f.submit({ signer: f.other.identity.party }, f.other.actorKey)).toMatchObject({
    disposition: "rejected",
    reason: "approval-denied",
    outbound: [],
  });
  expect(f.released()).toBe(0);
  expect((await f.submit()).disposition).toBe("accepted");
  expect(f.released()).toBe(1);
});

it("refuses a named identity signed with another party's key", async () => {
  const f = await fixture();
  expect(await f.submit({}, f.other.actorKey)).toMatchObject({
    disposition: "rejected",
    reason: "approval-denied",
    outbound: [],
  });
  expect(await f.submit({}, await testKey("unbound-named-approval"))).toMatchObject({
    disposition: "rejected",
    reason: "approval-denied",
    outbound: [],
  });
  expect(f.released()).toBe(0);
});

it.each([
  ["expired", { validUntil: at }, "approval-denied"],
  ["not yet issued", { issuedAt: "2026-11-13T09:00:30.000Z" }, "approval-denied"],
  [
    "issued one nanosecond ahead",
    { issuedAt: "2026-11-13T09:00:00.000000001Z" },
    "approval-denied",
  ],
  [
    "issued outside supported precision",
    { issuedAt: "2026-11-13T09:00:00.0000000001Z" },
    "approval-denied",
  ],
  ["wrong digest", { actionDigest: "sha-256:wrong" }, "approval-mismatch"],
  ["wrong conversation", { conversation: "urn:wrong" }, "approval-mismatch"],
  ["wrong audience", { actor: "urn:wrong" }, "approval-mismatch"],
] as const)("refuses an approval that is %s", async (_, change, reason) => {
  const f = await fixture();
  expect(await f.submit(change)).toMatchObject({ disposition: "rejected", reason, outbound: [] });
  expect(f.released()).toBe(0);
});

it.each([
  person,
  "urn:reviewer:agent",
])("refuses the named approver when the requester is %s", async (requester) => {
  const f = await fixture({ requester });
  expect(await f.submit()).toMatchObject({
    disposition: "rejected",
    reason: "approval-denied",
    outbound: [],
  });
  expect(f.released()).toBe(0);
});

it.each([
  "party",
  "key",
  "actor",
] as const)("refuses an approver under a current %s block", async (block) => {
  const f = await fixture({ block });
  expect(f.runtime.pendingNamedApprovalRequests()).toEqual([]);
  expect(await f.submit()).toMatchObject({
    disposition: "rejected",
    reason: "approval-denied",
    outbound: [],
  });
  expect(f.released()).toBe(0);
});

it("leaves an unroutable request held and records the party and reason", async () => {
  const f = await fixture({ endpoint: false });
  expect(f.runtime.pendingNamedApprovalRequests()).toEqual([]);
  expect(f.runtime.pendingApprovals()).toHaveLength(1);
  expect(f.ledger.entries().map((entry) => entry.record)).toContainEqual(
    expect.objectContaining({
      type: "approval-requested",
      detail: `No current actor route to named approver: ${person}.`,
    }),
  );
  expect(f.released()).toBe(0);
});

it.each([
  "role",
  "person",
] as const)("requires both distinct signatures when the %s approves first", async (first) => {
  const rule = { ...namedRule, roles: ["controller"], count: 2 };
  const f = await fixture({ peopleRule: rule, role: true });
  const roleApproval = (id: string) => f.submit({ signer: roleHolder, id }, f.roleKey);
  const personApproval = (id: string) => f.submit({ id });
  const [one, two] =
    first === "role" ? [roleApproval, personApproval] : [personApproval, roleApproval];
  expect((await one("urn:approval:first")).disposition).toBe("pending-approval");
  expect((await one("urn:approval:duplicate-signer")).disposition).toBe("pending-approval");
  expect(f.released()).toBe(0);
  expect((await two("urn:approval:second")).disposition).toBe("accepted");
  expect(f.released()).toBe(1);
});

it("validates approval rules and preserves both kinds of designation through RDF", () => {
  expect(
    approvalsRuleSchema.safeParse({ count: 1, people: [], roles: [], distinctFromRequester: false })
      .success,
  ).toBe(false);
  expect(
    approvalsRuleSchema.safeParse({ ...namedRule, people: ["not-an-identifier"] }).success,
  ).toBe(false);
  const policy = {
    id: "urn:policy:named",
    permissions: [{ ...permission, approvals: { ...namedRule, roles: ["controller"] } }],
  };
  const mandate = mandateOf(
    "named",
    [],
    policy.permissions,
  )({
    owner: org,
    actor: "urn:publisher:agent",
    validFrom: at,
    validUntil: end,
  });
  expect(mandateSchema.safeParse(mandate).success).toBe(true);
  expect(policyFromStore(readNQuads(writeNQuads(policyDataset(policy))), policy.id)).toEqual(
    policy,
  );
});

it("runs the published approval and refusal paths", async () => {
  const { profile, scenario } = loadCase(
    new URL("../", import.meta.url).pathname,
    "named-approver",
  );
  const paths = await runScenario(profile, scenario);
  expect(paths).toHaveLength(2);
  expect(paths[0]?.trace?.events).toContainEqual(
    expect.objectContaining({ outcome: "go", effectRelease: true }),
  );
  expect(paths[1]?.trace?.events.some((event) => event.effectRelease)).toBe(false);
  expect(paths.map(({ path, actual, disagrees }) => ({ path, actual, disagrees }))).toEqual([
    {
      path: "main",
      actual: expect.objectContaining({ outcome: "ask-principal" }),
      disagrees: false,
    },
    {
      path: "unnamed",
      actual: expect.objectContaining({ outcome: "stop", reason: "approval-denied" }),
      disagrees: false,
    },
  ]);
});
