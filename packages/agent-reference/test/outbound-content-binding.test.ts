// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-35)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-35b)
import { expect, it } from "vitest";
import { digestContent, digestOf } from "../src/core/canonical.js";
import type { EvidenceItem, JsonObject } from "../src/core/types.js";
import { ruleSchema } from "../src/derive/rules.js";
import { signMandate } from "../src/mechanisms/mandate.js";
import { LocalDocumentResolver } from "../src/mechanisms/organizations.js";
import { signStatement } from "../src/mechanisms/statements.js";
import type { MessageNode } from "../src/model/message-nodes.js";
import { CONFIG_ED25519 } from "../src/profile/configurations.js";
import { testKey } from "../src/reference/keys.js";
import type { AgentRuntime, AgentRuntimeOptions, StepResult } from "../src/runtime/agent.js";
import type { ReplyPlan } from "../src/runtime/operations.js";
import { mandateOf, permit, signClaim } from "../src/scenarios/common.js";
import { EvidencePod } from "../src/standins/pod-access.js";
import { FictionalSolidStorage } from "../src/standins/storage.js";
import type { AgreementCredentialProtocol } from "../src/wire/agreement-credential.js";
import {
  controlsFixture,
  operation,
  principal,
  required,
  sender,
} from "./helpers/runtime-controls.js";

const purpose = "urn:purpose:catalogue";
const otherPurpose = "urn:purpose:archive";
const source = "urn:party:publisher";
const subject = "urn:catalogue:public";
const claimType = "unstructured-content";
const listing = "catalogue.listing";
const method = "recorded-by-authority";
const part = {
  id: "urn:part:catalogue",
  mediaType: "text/plain",
  bytes: "The catalogue opens on Tuesday.",
  digest: digestContent("The catalogue opens on Tuesday."),
};
const statusRef = "urn:status:publisher";
const releaseConversation = "urn:conversation:catalogue-release";
const otherConversation = "urn:conversation:catalogue-other";
const derivationRule = ruleSchema.parse({
  id: "urn:rule:catalogue-listing",
  template: "annualise-consecutive-months",
  params: { input: listing, months: 12 },
  output: claimType,
  inputsFrom: [source],
  assurances: ["by-source"],
});

type Gates = NonNullable<AgentRuntimeOptions["gates"]>;
type Controls = Awaited<ReturnType<typeof controlsFixture>>;
type Admission = { purpose?: string; taskId?: string | null };

async function fixture({
  expiringAuthority = false,
  withStatus = false,
  scopedSource = false,
  derived = false,
  precedence = false,
  prose = false,
  otherSigner = false,
  intentParameters = {} as JsonObject,
  gates = (_f: Controls): Partial<Gates> => ({}),
} = {}) {
  const f = await controlsFixture();
  const at = f.now().toISOString();
  const nextTick = new Date(f.now().getTime() + 1000).toISOString();
  const until = "2026-12-01T00:00:00Z";
  const issuerKey = f.peer.ownerKey;
  const registrarKey = f.receiver.ownerKey;
  f.cast.pinIssuer(principal.name, source, issuerKey);
  // A key the receiver trusts, but only for another issuer.
  const otherKey = await testKey("outbound-content-binding/other-publisher");
  if (otherSigner) f.cast.pinIssuer(principal.name, "urn:party:other-publisher", otherKey);
  f.cast.rule(principal.name, {
    id: "urn:rule:catalogue-source",
    version: "1",
    source,
    claimTypes: [claimType],
    subjects: scopedSource ? [subject] : "any",
    ...(expiringAuthority ? { validUntil: nextTick } : {}),
  });
  if (derived)
    // The listing the derived catalogue was computed from loses its source authority first.
    f.cast.rule(principal.name, {
      id: "urn:rule:catalogue-listing-source",
      version: "1",
      source,
      claimTypes: [listing],
      subjects: "any",
      validUntil: nextTick,
    });
  const documents: Record<string, string> = {};
  const setStatus = async (status: "active" | "withdrawn") => {
    documents[statusRef] = await signStatement(issuerKey, "awp-status-list+jws", {
      type: "StatusList",
      id: statusRef,
      issuer: source,
      issuedAt: f.now().toISOString(),
      validUntil: until,
      entries: { catalogue: status },
    });
  };
  if (withStatus) {
    documents[source] = await signStatement(registrarKey, "awp-organization-identifier+jws", {
      type: "OrganizationIdentifier",
      id: source,
      issuer: principal.party,
      subject: source,
      validFrom: at,
      validUntil: until,
      keys: [{ kid: issuerKey.kid, subject: source, role: "issuer" }],
    });
    await setStatus("active");
  }
  const mandateJws = await signMandate(
    f.receiver.ownerKey,
    mandateOf("catalogue-release", [
      permit("use", operation.id, [purpose], [sender.party]),
      permit("distribute", operation.id, [purpose], [sender.party]),
    ])({ owner: principal.party, actor: principal.actor, validFrom: at, validUntil: until }),
  );
  const extraGates = gates(f);
  const make = () =>
    f.make({
      mandateJws,
      handlers: [
        {
          ...f.handler,
          ...(prose ? { onInvoke: () => ({ type: "none" as const }) } : {}),
          contentProfile: {
            vocabulary: {},
            ...(prose ? { proseReply: { maxBytes: 1024 } } : {}),
            reliance: {
              id: "urn:reliance:catalogue",
              rules: [
                {
                  id: "urn:rule:catalogue-fitness",
                  claimType,
                  methods: [method, "derived"],
                  maxAgeDays: 1,
                  text: "Current catalogue.",
                  ...(precedence
                    ? { precedence: { sources: [source], freshness: "newer-first" as const } }
                    : {}),
                },
                ...(derived
                  ? [
                      {
                        id: "urn:rule:catalogue-listing-fitness",
                        claimType: listing,
                        methods: [method],
                        maxAgeDays: 1,
                        text: "Current listing.",
                      },
                    ]
                  : []),
              ],
            },
          },
          intentForInvoke: (ctx) => ({
            action: "use",
            operation: operation.id,
            target: operation.id,
            recipient: ctx.peer.party,
            conversation: ctx.conversation.id,
            purpose,
            parameters: { ...intentParameters },
          }),
        },
      ],
      gates: {
        sink: f.trace.sink("receiver"),
        purposes: { [purpose]: [claimType] },
        ...(derived ? { rules: [derivationRule] } : {}),
        ...(withStatus
          ? {
              organizations: {
                policy: {
                  registrar: principal.party,
                  statusClaims: [claimType],
                  maxStatusAgeSeconds: 3600,
                  requiredRoles: {},
                },
                resolver: new LocalDocumentResolver(documents),
              },
            }
          : {}),
        ...extraGates,
      },
    });
  const runtime = await make();
  const statement = (id: string, fields: JsonObject = {}, key = issuerKey) =>
    signClaim(key, {
      id,
      issuer: source,
      claimType,
      method,
      issuedAt: at,
      contentDigest: part.digest,
      ...(withStatus ? { status: { ref: statusRef, id: "catalogue" } } : {}),
      terms: {
        policy: {
          id: `${id}#terms`,
          permissions: [
            permit("use", id, [purpose, otherPurpose]),
            permit("distribute", id, [purpose], [sender.party]),
          ],
        },
      },
      ...fields,
    });
  const admitJws = async (jws: string, { taskId = releaseConversation, ...rest }: Admission = {}) =>
    runtime.admitStatements([{ jws }], {
      task: "catalogue",
      purpose,
      ...(scopedSource ? { subject } : {}),
      ...(taskId === null ? {} : { taskId }),
      ...rest,
    });
  const credential = (jws: string): EvidenceItem => ({
    role: "credential",
    format: "jws-compact",
    value: jws,
  });
  const admit = async (
    id: string,
    fields: JsonObject = {},
    admission: Admission = {},
  ): Promise<EvidenceItem> => {
    const jws = await statement(id, fields);
    expect(await admitJws(jws, admission)).toEqual({ admitted: 1, refused: 0 });
    return credential(jws);
  };
  const send = (
    evidence: EvidenceItem,
    {
      agent = runtime,
      conversation = releaseConversation,
      planPurpose = purpose,
    }: { agent?: AgentRuntime; conversation?: string; planPurpose?: string } = {},
  ) =>
    agent.startInvocation({
      peer: sender,
      operation,
      input: {},
      basis: { kind: "public" },
      purpose: planPurpose,
      models: [],
      content: [part],
      evidence: [evidence],
      configuration: CONFIG_ED25519,
      discover: false,
      conversation,
    });
  const restart = async () => {
    runtime.close();
    return make();
  };
  return {
    ...f,
    runtime,
    make,
    restart,
    statement,
    admitJws,
    credential,
    admit,
    send,
    setStatus,
    at,
    nextTick,
    otherKey,
  };
}

function refused(result: StepResult, reason: string, runtime?: AgentRuntime) {
  expect(result).toMatchObject({ disposition: "rejected", reason, outbound: [] });
  if (runtime) expect(runtime.undeliveredOutbound()).toEqual([]);
}

function released(result: StepResult, evidence: EvidenceItem) {
  expect(result.disposition).toBe("local");
  expect(result.outbound).toHaveLength(1);
  expect(result.outbound[0]?.message.content).toEqual([part]);
  expect(result.outbound[0]?.message.evidence).toContainEqual(evidence);
}

function ledgerTypes(f: Controls): string[] {
  return f.ledger.entries().map(({ record }) => String((record as JsonObject).type));
}

it("refuses an attachment outside credential verification as a content binding", async () => {
  const f = await fixture();
  const admitted = await f.admit("urn:statement:catalogue");
  refused(await f.send({ ...admitted, format: "opaque-attachment" }), "evidence-invalid");
});

it.each([
  ["validUntil", false, "stale-data"],
  ["max age", true, "stale-data"],
  ["source authority", false, "source-not-authoritative"],
  ["organisation status", false, "status-withdrawn"],
] as const)("refuses content after %s lapses (restored: %s)", async (check, restore, reason) => {
  const f = await fixture({
    expiringAuthority: check === "source authority",
    withStatus: check === "organisation status",
  });
  const admitted = await f.admit("urn:statement:catalogue", {
    ...(check === "validUntil" ? { validUntil: f.nextTick } : {}),
    ...(check === "max age"
      ? { asOf: new Date(f.now().getTime() - 2 * 86_400_000 + 1000).toISOString() }
      : {}),
  });
  f.advance(1000);
  if (check === "organisation status") await f.setStatus("withdrawn");
  const runtime = restore ? await f.restart() : f.runtime;
  refused(await f.send(admitted, { agent: runtime }), reason, runtime);
});

it.each([
  [{ purpose: otherPurpose }, "purpose-not-permitted"],
  [{ taskId: "urn:task:other" }, "excessive-scope"],
] as const)("refuses content admitted under a different scope %j", async (admission, reason) => {
  const f = await fixture();
  const admitted = await f.admit("urn:statement:catalogue", {}, admission);
  refused(await f.send(admitted, { agent: await f.restart() }), reason);
});

it("binds same-byte content to the ID of the attached statement", async () => {
  const f = await fixture({ scopedSource: true });
  await f.admit("urn:statement:first");
  const attached = await f.admit("urn:statement:second");
  released(await f.send(attached, { agent: await f.restart() }), attached);
});

it("refuses a release whose plan and intent name different purposes", async () => {
  const f = await fixture();
  const admitted = await f.admit("urn:statement:catalogue");
  refused(
    await f.send(admitted, { planPurpose: otherPurpose }),
    "purpose-not-permitted",
    f.runtime,
  );
  expect(ledgerTypes(f)).not.toContain("message-out");
});

it("refuses a statement that expires while the recipient is verified", async () => {
  let advanceOnCheck = false;
  const f = await fixture({
    gates: (controls) => ({
      webId: {
        resolve: async () => undefined,
        recipient: async () => {
          if (advanceOnCheck) controls.advance(1000);
          return undefined;
        },
      },
    }),
  });
  const admitted = await f.admit("urn:statement:catalogue", { validUntil: f.nextTick });
  advanceOnCheck = true;
  refused(await f.send(admitted), "stale-data", f.runtime);
  // The wait recheck refuses before anything is staged for the record.
  expect(ledgerTypes(f)).not.toContain("message-out");
});

it("refuses a statement that expires while the record mirror flushes the staged release", async () => {
  let flushes = 0;
  let advanceOn: number | undefined;
  const f = await fixture({
    gates: (controls) => ({
      recordMirror: {
        flush: async () => {
          flushes++;
          if (flushes === advanceOn) controls.advance(1000);
          return true;
        },
      },
    }),
  });
  const admitted = await f.admit("urn:statement:catalogue", { validUntil: f.nextTick });
  // The second flush of this release mirrors the staged records just before the outbox.
  advanceOn = flushes + 2;
  refused(await f.send(admitted), "stale-data", f.runtime);
  expect(flushes).toBe(advanceOn);
  expect(f.ledger.entries().map(({ record }) => record)).toContainEqual(
    expect.objectContaining({ type: "message-release-aborted", reason: "stale-data" }),
  );
  expect(f.store.load().outbox).toEqual({});
});

it("keeps every admission scope instead of the last one written", async () => {
  const f = await fixture();
  const jws = await f.statement("urn:statement:catalogue");
  const evidence = f.credential(jws);
  // Admitted for this conversation, then again by the host without a task.
  expect(await f.admitJws(jws)).toEqual({ admitted: 1, refused: 0 });
  expect(await f.admitJws(jws, { taskId: null })).toEqual({ admitted: 1, refused: 0 });
  // A re-admission in another conversation for another purpose adds only that scope.
  expect(await f.admitJws(jws, { taskId: otherConversation, purpose: otherPurpose })).toEqual({
    admitted: 1,
    refused: 0,
  });
  const runtime = await f.restart();
  refused(
    await f.send(evidence, { agent: runtime, conversation: otherConversation }),
    "excessive-scope",
    runtime,
  );
  released(await f.send(evidence, { agent: runtime }), evidence);
  const scopes = Object.values(f.store.load().contextItems)
    .flat()
    .filter((item) => item.id === "urn:statement:catalogue")
    .map((item) => item.contentAdmission?.scopes);
  expect(scopes.at(-1)).toEqual([
    { task: releaseConversation, purpose },
    { task: otherConversation, purpose: otherPurpose },
  ]);
});

it("records no wildcard task for an admission without one, also after a restart", async () => {
  const f = await fixture();
  const admitted = await f.admit("urn:statement:catalogue", {}, { taskId: null });
  refused(await f.send(admitted), "excessive-scope", f.runtime);
  const runtime = await f.restart();
  refused(
    await f.send(admitted, { agent: runtime, conversation: otherConversation }),
    "excessive-scope",
  );
});

it("binds a statement admitted in one conversation only in that conversation", async () => {
  const f = await fixture();
  const admitted = await f.admit("urn:statement:catalogue", {}, { taskId: otherConversation });
  refused(await f.send(admitted), "excessive-scope", f.runtime);
  const runtime = await f.restart();
  refused(
    await f.send(admitted, { agent: runtime, conversation: "urn:conversation:catalogue-third" }),
    "excessive-scope",
  );
  released(await f.send(admitted, { agent: runtime, conversation: otherConversation }), admitted);
});

it("refuses relayed content on a release that asks for pod access", async () => {
  const f = await fixture({
    intentParameters: { access: [] },
    gates: (controls) => {
      const storage = new FictionalSolidStorage(
        "https://storage.example",
        "urn:test:storage",
        controls.receiver.ownerKey,
        () => controls.now().toISOString(),
      );
      return {
        accessPod: new EvidencePod(
          storage,
          principal.party,
          principal.actor,
          controls.receiver.actorKey,
        ),
      };
    },
  });
  const admitted = await f.admit("urn:statement:catalogue");
  refused(await f.send(admitted), "evidence-invalid", f.runtime);
});

it("rechecks the inputs of a derived statement at release", async () => {
  const f = await fixture({ derived: true });
  const value = 12;
  const admitted = await f.admit("urn:statement:derived-catalogue", {
    method: "derived",
    asOf: f.at,
    value,
    derivation: {
      rule: derivationRule.id,
      ruleDigest: digestOf(derivationRule),
      assurance: "by-source",
      deriver: source,
      params: derivationRule.params,
      at: f.at,
      inputs: [
        {
          id: "urn:statement:listing",
          digest: digestOf({ listing: "fictional" }),
          issuer: source,
          claimType: listing,
          method,
          asOf: f.at,
        },
      ],
      basis: [method],
      outputDigest: digestOf(value),
    },
  });
  f.advance(1000);
  refused(await f.send(admitted), "source-not-authoritative", f.runtime);
});

it("refuses content whose binding credential leaves the prepared message", async () => {
  const stripping = {
    offer: async (message: MessageNode) => {
      message.evidence = [];
      return undefined;
    },
    check: async () => ({ state: "not-applicable" as const }),
  } as unknown as AgreementCredentialProtocol;
  const f = await fixture({ gates: () => ({ agreementCredential: stripping }) });
  const admitted = await f.admit("urn:statement:catalogue");
  refused(await f.send(admitted), "evidence-invalid", f.runtime);
});

it("refuses content whose statement terms deny the actual recipient", async () => {
  const f = await fixture();
  const id = "urn:statement:catalogue";
  const admitted = await f.admit(id, {
    terms: {
      policy: {
        id: `${id}#terms`,
        permissions: [
          permit("use", id, [purpose]),
          permit("distribute", id, [purpose], ["urn:party:elsewhere"]),
        ],
      },
    } as unknown as JsonObject,
  });
  refused(await f.send(admitted), "not-authorised", f.runtime);
  expect(f.trace.events()).toContainEqual(
    expect.objectContaining({ part: "outbound-gate", check: "data-terms", verdict: "fail" }),
  );
});

it("refuses a binding credential with a bad signature or the wrong signer", async () => {
  const f = await fixture({ otherSigner: true });
  const admitted = await f.admit("urn:statement:catalogue");
  const [header, payload, signature] = admitted.value.split(".");
  const flipped = `${required(signature).startsWith("A") ? "B" : "A"}${required(signature).slice(1)}`;
  refused(
    await f.send({ ...admitted, value: `${header}.${payload}.${flipped}` }),
    "evidence-invalid",
    f.runtime,
  );
  // The same statement signed by a key pinned for another issuer.
  const resigned = f.credential(await f.statement("urn:statement:catalogue", {}, f.otherKey));
  const claimOf = (jws: string) =>
    JSON.parse(Buffer.from(required(jws.split(".")[1]), "base64url").toString());
  expect(digestOf(claimOf(resigned.value))).toBe(digestOf(claimOf(admitted.value)));
  refused(
    await f.send(resigned, { conversation: otherConversation }),
    "evidence-invalid",
    f.runtime,
  );
});

it("refuses changed statement bytes under the admitted identifier before any release check", async () => {
  const f = await fixture();
  await f.admit("urn:statement:catalogue");
  const changed = f.credential(
    await f.statement("urn:statement:catalogue", { issuedAt: f.nextTick }),
  );
  refused(await f.send(changed), "evidence-invalid", f.runtime);
  expect(f.trace.events()).not.toContainEqual(
    expect.objectContaining({
      caption: "The outgoing statement differs from the one admitted under this identifier.",
    }),
  );
});

it("refuses a statement superseded by a newer one", async () => {
  const f = await fixture({ precedence: true });
  const older = await f.admit("urn:statement:older", {
    asOf: new Date(f.now().getTime() - 3_600_000).toISOString(),
  });
  await f.admit("urn:statement:newer", {
    asOf: f.at,
    contentDigest: digestContent("The catalogue opens on Wednesday."),
  });
  refused(await f.send(older), "evidence-invalid", f.runtime);
});

it("refuses an authored reply that copies held relayed content", async () => {
  const f = await fixture({ prose: true });
  await f.admit("urn:statement:catalogue");
  const incoming = await f.runtime.receive(await f.signed(1));
  expect(incoming).toMatchObject({ disposition: "accepted", admitted: true });
  const reply = (text: string): ReplyPlan => {
    const conversation = required(incoming.conversation);
    const inReplyTo = required(incoming.messageId);
    return {
      kind: "reply",
      inReplyTo,
      digest: required(incoming.messageDigest),
      text,
      intent: {
        action: "use",
        operation: operation.id,
        recipient: sender.party,
        target: operation.id,
        conversation,
        purpose,
        parameters: { inReplyTo, contentDigest: digestContent(text) },
      },
    };
  };
  const conversation = required(incoming.conversation);
  refused(await f.runtime.sendMessage(conversation, reply(part.bytes)), "evidence-invalid");
  const own = await f.runtime.sendMessage(conversation, reply("We open on Tuesday."));
  // Prose the core wrote itself reaches the ordinary context check instead.
  expect(own).toMatchObject({ reason: "context-not-clear" });
});
