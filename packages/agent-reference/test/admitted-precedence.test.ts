// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 8)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 2)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-80h)
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { mkdtempSync, rmSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { tmpdir } from "os";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { expect, it, onTestFinished, vi } from "vitest";
import { digestOf } from "../src/core/canonical.js";
import type { JsonObject } from "../src/core/types.js";
import { unverifiedEvidenceClaim } from "../src/mechanisms/selective.js";
import { signStatement } from "../src/mechanisms/statements.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { stateDataset, stateFromRdf } from "../src/model/store/state.js";
import { CONFIG_ED25519, CONFIG_EMAIL, CONFIG_PUBLIC } from "../src/profile/configurations.js";
import { testKey } from "../src/reference/keys.js";
import type { OperationHandler } from "../src/runtime/operations.js";
import { wireDigest } from "../src/runtime/transmission.js";
import { craftSigned, mandateOf, permit, signClaim } from "../src/scenarios/common.js";
import { reissue } from "../src/setup.js";
import { FileLedger } from "../src/store/ledger.js";
import { FileStateStore, type RuntimeState } from "../src/store/state.js";
import { TrustResolver } from "../src/trust/resolver.js";
import {
  controlsFixture,
  operation,
  principal,
  required,
  sender,
} from "./helpers/runtime-controls.js";

const issuer = "urn:test:fictional-assessor";
const purpose = "urn:test:assessment-purpose";
const task = "urn:test:assessment-task";
const weaker = "urn:test:weaker-assessment";
const stronger = "urn:test:stronger-assessment";
const erasure = { id: "urn:op:erasure-request", version: "0.1" };
const mailbox = "mailto:clinic@fictional.example";
const appointment = "Appointment confirmed.";

function statement(id: string, day: number, value: string) {
  return {
    id,
    claimType: "assessment",
    issuer,
    subject: sender.party,
    asOf: `2026-11-${day}T09:00:00.000Z`,
    method: "recorded-by-authority",
    value,
  };
}

function restrictedAppointment(usePurpose?: string): JsonObject {
  return {
    ...statement(weaker, 11, appointment),
    terms: {
      policy: {
        id: "urn:test:no-appointment-distribution",
        permissions: [
          {
            type: "permission",
            action: "use",
            ...(usePurpose && {
              target: weaker,
              constraints: [
                { leftOperand: "purpose", operator: "isAnyOf", rightOperand: [usePurpose] },
              ],
            }),
          },
        ],
        prohibitions: [{ type: "prohibition", action: "distribute" }],
      },
    },
  };
}

async function fixture(describeFor?: OperationHandler["describeFor"], reviewChallenge = false) {
  const directory = mkdtempSync(join(tmpdir(), "awp-admitted-precedence-"));
  let close = () => {};
  onTestFinished(() => {
    close();
    rmSync(directory, { recursive: true, force: true });
  });
  const f = await controlsFixture();
  const receiver = await reissue(f.receiver, {
    now: f.now(),
    mandate: mandateOf(
      "assessment",
      [operation.id, erasure.id].map((target) => ({ type: "permission", action: "use", target })),
      [
        permit("distribute", "urn:op:email", [purpose], [mailbox]),
        ...(reviewChallenge ? [permit("distribute", operation.id, [purpose])] : []),
      ],
    ),
    representationOperations: [operation.id, erasure.id],
    validityDays: 60,
  });
  const pin = await signStatement(receiver.ownerKey, "awp-email-endpoint-pin+jws", {
    type: "EmailEndpointPin",
    issuer: principal.party,
    endpoint: mailbox,
    purposes: [purpose],
    validUntil: "2026-12-01T00:00:00.000Z",
  });
  const sent: JsonObject[] = [];
  const key = await testKey("awp-admitted-precedence:issuer");
  f.cast.pinIssuer(principal.name, issuer, key);
  f.cast.rule(principal.name, {
    id: "urn:test:assessment-sources",
    version: "1",
    source: issuer,
    claimTypes: ["assessment"],
    subjects: "any",
  });
  const trust = await TrustStore.load(f.cast.trust.get(principal.name));
  const resolver = new TrustResolver({
    principal: principal.name,
    trust,
    name: String,
    ownList: [
      { party: sender.party, tasks: [operation.id, erasure.id] },
      { party: sender.actor, tasks: [operation.id, erasure.id] },
      { party: mailbox, tasks: ["urn:op:email"] },
    ],
  });
  const open = async () => {
    const ledger = new FileLedger(join(directory, "ledger"));
    const runtime = await f.make({
      mandateJws: receiver.mandateJws,
      representationJws: receiver.representationJws,
      accepted: [CONFIG_ED25519, CONFIG_PUBLIC, CONFIG_EMAIL],
      store: new FileStateStore(join(directory, "state")),
      ledger,
      trust,
      handlers: [
        {
          ...f.handler,
          description: { ...f.handler.description, pattern: "negotiate" },
          describeFor,
          agreementDelivery: "offeror",
          intentForProposal: (ctx) => required(f.handler.intentForInvoke?.(ctx, {})),
          onProposal: (ctx) => ({
            type: "accept",
            intent: required(f.handler.intentForInvoke?.(ctx, {})),
          }),
          onInvoke: (_context, { input }) =>
            input.refuse ? { type: "refuse", reason: "not-authorised" } : { type: "none" },
        },
        { ...f.handler, description: { ...f.handler.description, ...erasure } },
      ],
      effects: [
        {
          id: "urn:test:mail-adapter",
          plainTextEmail: true,
          execute: async (_key, params) => {
            sent.push(params);
            return { conclusion: "completed", observed: {} };
          },
          reconcile: async () => ({ conclusion: "uncertain", reason: "not checked" }),
        },
      ],
      gates: {
        resolver,
        taskId: task,
        sink: f.trace.sink(principal.name),
        email: {
          pins: [pin],
          from: "mailto:agent@fictional.example",
          structuredReply: "https://fictional.example/form",
        },
        reliance: {
          id: "urn:test:assessment-reliance",
          rules: [
            {
              id: "urn:test:assessment-fitness",
              claimType: "assessment",
              methods: ["recorded-by-authority"],
              maxAgeDays: 30,
              text: "Use the newer assessment from the accepted source.",
              precedence: { sources: [issuer], freshness: "newer-first" },
            },
          ],
        },
      },
    });
    close = () => runtime.close();
    return { runtime, ledger };
  };
  let { runtime, ledger } = await open();
  let sequence = 0;
  const admittedReceipts = new Set<string>();
  const credentials = (claims: readonly JsonObject[]) =>
    Promise.all(
      claims.map(async (statement) => ({
        role: "credential",
        format: "jws-compact",
        value: await signClaim(key, statement),
      })),
    );

  const openAgreement = async () => {
    const opening = f.message(++sequence);
    const terms = { purpose };
    const offer = await runtime.receive(
      await craftSigned(f.peer, {
        ...opening,
        from: { actor: sender.actor },
        kind: "propose",
        body: { operation, terms, termsDigest: digestOf(terms), round: 1 },
      }),
    );
    const ref = required(offer.outbound[0]).id;
    const before = required(runtime.conversation(opening.conversation));
    expect(before.phase).toBe("agreed");
    const agreement = required(before.agreement);
    return { conversation: opening.conversation, ref, agreement, before };
  };
  const sendDelivery = async (
    conversation: string,
    ref: string,
    claims: readonly JsonObject[],
    agreed = true,
  ) =>
    runtime.receive(
      await craftSigned(f.peer, {
        ...f.message(++sequence),
        conversation,
        from: { actor: sender.actor },
        kind: "deliver",
        body: {
          ref,
          operation,
          output: {},
          basis: agreed
            ? { kind: "agreement", agreement: ref }
            : { kind: "invocation", invocation: ref },
        },
        evidence: await credentials(claims),
      }),
    );
  const decision = () =>
    f.trace.events().findLast((e) => e.part === "inbound-gate" && e.kind === "decision");
  return {
    openAgreement,
    sendDelivery,
    decision,
    async invoke(conversation: string, challenge?: { id: string; nonce: string }) {
      const message = f.message(++sequence);
      return runtime.receive(
        await craftSigned(f.peer, {
          ...message,
          conversation,
          from: { actor: sender.actor },
          body: {
            ...message.body,
            purpose,
            input: { refuse: false },
            ...(challenge && { challenge }),
          },
        }),
      );
    },
    async standaloneDelivery(claims: readonly JsonObject[]) {
      const start = await f.start(runtime);
      const invoke = required(start.outbound[0]);
      return sendDelivery(invoke.conversation, invoke.id, claims, false);
    },
    async notice(kind: "receipt" | "refuse", claims: JsonObject[]) {
      const { conversation, ref, agreement, before } = await openAgreement();
      const result = await runtime.receive(
        await craftSigned(f.peer, {
          ...f.message(++sequence),
          from: { actor: sender.actor },
          conversation,
          inReplyTo: ref,
          kind,
          body:
            kind === "receipt"
              ? { ref: agreement, activity: agreement, outcome: "completed", final: false }
              : { ref, reason: "not-authorised" },
          evidence: await credentials(claims),
        }),
      );
      expect(result).toMatchObject({
        disposition: "rejected",
        reason: "completeness-not-established",
        outbound: [],
      });
      expect(runtime.conversation(conversation)).toEqual(before);
      expect(decision()).toMatchObject({
        outcome: "refuse",
        reason: "completeness-not-established",
      });
      expect(runtime.pendingApprovals()).toEqual([]);
    },
    async deliver(
      claim: JsonObject | JsonObject[],
      {
        describe = false,
        refusal,
        withReceipt = true,
        usePurpose = purpose,
      }: {
        describe?: boolean;
        refusal?: "not-authorised" | "tie";
        withReceipt?: boolean;
        usePurpose?: string | null;
      } = {},
    ) {
      const message = f.message(++sequence);
      const receipt = `urn:test:assessment-receipt:${sequence}`;
      const evidence = await credentials(Array.isArray(claim) ? claim : [claim]);
      const wire = await craftSigned(f.peer, {
        ...message,
        from: { actor: f.peer.identity.actor },
        ...(describe
          ? { kind: "describe", body: {} }
          : {
              body: {
                ...message.body,
                ...(usePurpose && { purpose: usePurpose }),
                input: { refuse: refusal === "not-authorised" },
              },
            }),
        evidence,
      });
      const result = await runtime.receive(wire, withReceipt ? { admissionReceipt: receipt } : {});
      if (refusal === "tie") {
        expect(ledger.entries().map(({ record }) => record)).toContainEqual({
          type: "precedence-unresolved",
          statements: [weaker, stronger],
          purpose: usePurpose,
        });
        // The inbound challenge's diagnostic text is held by the outbound gate.
        expect(result.reason).toBe("context-not-clear");
        if (reviewChallenge) return { message, approval: required(result.pendingApproval) };
      } else {
        expect(result.reason).toBe(refusal);
      }
      if (!refusal) {
        expect(result).toMatchObject({ disposition: "accepted", admitted: true });
        if (withReceipt) admittedReceipts.add(receipt);
      }
    },
    async erase(id: string) {
      const message = f.message(++sequence);
      const wire = await craftSigned(f.peer, {
        ...message,
        body: {
          ...message.body,
          operation: erasure,
          input: { subject: sender.party, items: [id] },
        },
      });
      await runtime.receive(wire);
      expect(ledger.entries().map(({ record }) => record)).toContainEqual(
        expect.objectContaining({ type: "items-deleted", items: [id] }),
      );
    },
    /** Send an email, and approve it unless the gate stops it before anybody is asked. */
    async sendEmail(text: string) {
      const proposed = await runtime.sendEmail({
        taskId: "urn:test:appointment-email",
        adapter: "urn:test:mail-adapter",
        to: mailbox,
        text,
        purpose,
      });
      const approval = runtime.pendingApprovals()[0];
      if (!approval) return proposed;
      expect(approval.intent.parameters.text).toEqual(expect.stringContaining(text));
      return runtime.submitApproval(
        await f.cast.approval(principal.name, approval.actionDigest, approval.conversation),
      );
    },
    sent,
    async approve(digest: string, conversation: string) {
      return runtime.submitApproval(await f.cast.approval(principal.name, digest, conversation));
    },
    conversation: (id: string) => runtime.conversation(id),
    runtime: () => runtime,
    ledger: () => ledger,
    now: f.now,
    advance: f.advance,
    emailDecision: () => f.trace.events().findLast((event) => event.kind === "decision"),
    recall(includeSuperseded = false) {
      return runtime
        .admittedFacts({ includeSuperseded, isAdmittedReceipt: (id) => admittedReceipts.has(id) })
        .map(({ statement, supersededBy }) => ({
          statement,
          ...(supersededBy && { supersededBy }),
        }));
    },
    coreFacts: () => runtime.admittedStatements(),
    activeFacts: () => runtime.admittedFacts().map(({ statement }) => statement),
    async restart(rewrite?: (state: RuntimeState) => void) {
      runtime.close();
      if (rewrite) {
        const store = new FileStateStore(join(directory, "state"));
        try {
          const state = store.load();
          rewrite(state);
          store.save(state);
        } finally {
          store.close();
        }
      }
      ({ runtime, ledger } = await open());
    },
  };
}

it.each([
  { variant: "changed", value: "refused revision" },
  { variant: "identical", value: "confirmed replacement" },
])("keeps a confirmed loser superseded when a $variant delivery of its winner is refused", async ({
  value,
}) => {
  const f = await fixture();
  const loser = statement(weaker, 11, "original assessment");
  const winner = statement(stronger, 12, "confirmed replacement");
  await f.deliver(loser);
  await f.deliver(winner);
  expect(f.recall()).toEqual([{ statement: winner }]);
  await f.deliver({ ...winner, value }, { refusal: "not-authorised" });
  expect.soft(f.recall()).toEqual([{ statement: winner }]);
  expect
    .soft(f.recall(true))
    .toEqual(
      expect.arrayContaining([
        { statement: loser, supersededBy: winner.id },
        { statement: winner },
      ]),
    );
  await f.restart();
  expect(f.recall()).toEqual([{ statement: winner }]);
});

/** The higher-ranked assessment's terms expire during its first terms check. */
async function expiringFixture() {
  const f = await controlsFixture();
  const key = await testKey("awp-admitted-precedence:clock");
  f.cast.pinIssuer(principal.name, issuer, key);
  f.cast.rule(principal.name, {
    id: "urn:test:assessment-sources",
    version: "1",
    source: issuer,
    claimTypes: ["assessment"],
    subjects: "any",
  });
  const termsId = "urn:test:expiring-terms";
  const sink = f.trace.sink(principal.name);
  const expiry = new Date(f.now().getTime() + 1_000).toISOString();
  const onInvoke = vi.fn<NonNullable<OperationHandler["onInvoke"]>>(() => ({ type: "none" }));
  const runtime = await f.make({
    handlers: [{ ...f.handler, onInvoke }],
    gates: {
      sink: {
        ...sink,
        emit(event, observation) {
          sink.emit(event, observation);
          if (event.check === "terms" && event.rule?.id === termsId && event.verdict === "pass")
            f.advance(1_000);
        },
      },
      actionClaims: [{ action: operation.id, claims: ["assessment"] }],
      reliance: {
        id: "urn:test:assessment-reliance",
        rules: [
          {
            id: "urn:test:assessment-fitness",
            claimType: "assessment",
            methods: ["recorded-by-authority"],
            maxAgeDays: 30,
            text: "Use the newer assessment from the accepted source.",
            precedence: { sources: [issuer], freshness: "newer-first" },
          },
        ],
      },
    },
  });
  onTestFinished(() => runtime.close());
  const lower = await signClaim(key, statement(weaker, 11, "lower"));
  const higher = await signClaim(key, {
    ...statement(stronger, 12, "higher"),
    terms: {
      policy: {
        id: termsId,
        permissions: [
          {
            type: "permission",
            action: "use",
            target: stronger,
            constraints: [{ leftOperand: "dateTime", operator: "lt", rightOperand: expiry }],
          },
        ],
      },
    },
  });
  const receive = async (sequence: number, ...claims: string[]) => {
    const message = f.message(sequence);
    return runtime.receive(
      await craftSigned(f.peer, {
        ...message,
        body: { ...message.body, purpose },
        evidence: claims.map((value) => ({ role: "credential", format: "jws-compact", value })),
      }),
    );
  };
  const handlerEvidence = () =>
    onInvoke.mock.lastCall?.[2].map((item) => unverifiedEvidenceClaim(item).id);
  return { ...f, runtime, onInvoke, expiry, lower, higher, receive, handlerEvidence };
}

it("does not deliver an expired assessment that comes back under an unpinned key", async () => {
  const f = await expiringFixture();
  await f.receive(1, f.lower, f.higher);
  expect(f.handlerEvidence()).toEqual([stronger]);
  const { iat: _iat, ...claim } = unverifiedEvidenceClaim({
    role: "credential",
    format: "jws-compact",
    value: f.higher,
  }) as JsonObject;
  const resigned = await signClaim(await testKey("awp-admitted-precedence:unpinned"), claim);
  await f.receive(2, f.lower, resigned);
  expect(f.onInvoke).toHaveBeenCalledTimes(2);
  expect(f.handlerEvidence()).toEqual([weaker]);
});

it("admits a direct batch at one instant, so its winner still supersedes the other statement", async () => {
  const f = await expiringFixture();
  expect(
    await f.runtime.admitStatements([{ jws: f.lower }, { jws: f.higher }], { task, purpose }),
  ).toEqual({ admitted: 2, refused: 0 });
  expect(f.now().toISOString()).toBe(f.expiry);
  const state = f.store.load();
  expect(Object.keys(state.precedenceHolds)).toEqual([weaker]);
  expect(state.precedenceHolds[weaker]?.supersededBy).toBe(stronger);
});

it("does not show describeFor a held assessment whose terms have expired", async () => {
  const seen: JsonObject[] = [];
  const f = await fixture((_ctx, evidence) => {
    seen.push(...evidence.map(unverifiedEvidenceClaim));
    return undefined;
  });
  const held = {
    ...statement(weaker, 11, "original assessment"),
    terms: {
      policy: {
        id: "urn:test:short-terms",
        permissions: [
          {
            type: "permission",
            action: "use",
            target: weaker,
            constraints: [
              {
                leftOperand: "dateTime",
                operator: "lt",
                rightOperand: "2026-11-13T09:30:00.000Z",
              },
            ],
          },
        ],
      },
    },
  };
  const winner = statement(stronger, 12, "winning assessment");
  // The hook may read the superseded assessment while its terms still allow use.
  await f.deliver([held, winner], { describe: true });
  expect(seen).toEqual([held, winner]);
  f.advance(3600_000);
  await f.deliver([held, winner], { describe: true });
  expect(seen.slice(2)).toEqual([winner]);
});

it("keeps one evidence-use instant through terms, precedence and handler delivery", async () => {
  const { receive, lower, higher, onInvoke, expiry, handlerEvidence, ...f } =
    await expiringFixture();
  // The first request begins before expiry, but the clock reaches expiry during its terms check.
  expect(await receive(1, lower, higher)).toMatchObject({
    disposition: "accepted",
    admitted: true,
  });
  expect(f.now().toISOString()).toBe(expiry);
  expect(handlerEvidence()).toEqual([stronger]);

  // A later request with only the expired assessment cannot cover the required claim.
  await receive(2, higher);
  expect(f.trace.events()).toContainEqual(
    expect.objectContaining({ check: "fitness", reason: "evidence-missing" }),
  );
  expect(onInvoke).toHaveBeenCalledTimes(1);

  expect(await receive(3, lower, higher)).toMatchObject({
    disposition: "accepted",
    admitted: true,
  });
  expect(onInvoke).toHaveBeenCalledTimes(2);
  expect(handlerEvidence()).toEqual([weaker]);
});

it("does not let a weaker admitted revision confirm a refused winner's precedence", async () => {
  const f = await fixture();
  const original = statement(weaker, 11, "original assessment");
  const refusedWinner = statement(stronger, 12, "refused replacement");
  const admittedRevision = statement(stronger, 10, "weaker revision");
  await f.deliver(original);
  await f.deliver(refusedWinner, { refusal: "not-authorised" });
  expect(f.recall()).toEqual([{ statement: original }]);
  await f.deliver(admittedRevision);
  const expected = [{ statement: original }, { statement: admittedRevision }];
  expect.soft(f.recall()).toHaveLength(expected.length);
  expect.soft(f.recall()).toEqual(expect.arrayContaining(expected));
  await f.restart();
  expect(f.recall()).toEqual(expect.arrayContaining(expected));
});

it("supersedes a refused revision without marking the earlier confirmed revision", async () => {
  const f = await fixture();
  const confirmed = statement(weaker, 10, "confirmed assessment");
  const refused = statement(weaker, 11, "refused revision");
  const winner = statement(stronger, 12, "later assessment");
  await f.deliver(confirmed);
  await f.deliver(refused, { refusal: "not-authorised" });
  expect(f.recall()).toEqual([{ statement: confirmed }]);
  await f.deliver(winner);
  const expected = [{ statement: confirmed }, { statement: winner }];
  expect.soft(f.recall(true)).toHaveLength(expected.length);
  expect.soft(f.recall(true)).toEqual(expect.arrayContaining(expected));
  await f.restart();
  expect(f.recall(true)).toEqual(expect.arrayContaining(expected));
  expect(f.coreFacts()).toEqual([winner]);
});

it.each([
  "receipt",
  "refuse",
] as const)("silently rejects a %s with conflicting assessments", async (kind) => {
  const f = await fixture();
  await f.notice(kind, [statement(weaker, 11, "first"), statement(stronger, 11, "second")]);
});

const conflicts = [statement(weaker, 11, "first"), statement(stronger, 11, "second")] as const;

it("refuses a delivery without a replacement path", async () => {
  const f = await fixture(undefined, true);
  const result = await f.standaloneDelivery(conflicts);
  expect(f.decision()).toMatchObject({ outcome: "refuse", reason: "completeness-not-established" });
  expect(result.outbound.map((m) => m.kind)).toEqual(["refuse"]);
});

it("refuses a held challenge after a newer invocation is admitted", async () => {
  const f = await fixture(undefined, true);
  await f.deliver(conflicts[0]);
  const { message, approval } = required(await f.deliver(conflicts[1], { refusal: "tie" }));
  const { conversation } = message;
  expect(await f.invoke(conversation)).toMatchObject({ admitted: true });
  const before = structuredClone(f.conversation(conversation));
  await f.restart();
  expect(await f.approve(approval.actionDigest, conversation)).toMatchObject({
    disposition: "rejected",
    reason: "protocol-violation",
    outbound: [],
  });
  expect(f.conversation(conversation)).toEqual(before);
});

it("refuses a held challenge once the agreement delivery has arrived", async () => {
  const f = await fixture(undefined, true);
  const { conversation, agreement } = await f.openAgreement();
  const held = await f.sendDelivery(conversation, agreement, conflicts);
  const approval = required(held.pendingApproval);
  expect(
    await f.sendDelivery(conversation, agreement, [statement(stronger, 12, "updated")]),
  ).toMatchObject({ admitted: true });
  const before = structuredClone(f.conversation(conversation));
  expect(await f.approve(approval.actionDigest, conversation)).toMatchObject({
    disposition: "rejected",
    reason: "protocol-violation",
    outbound: [],
  });
  expect(f.conversation(conversation)).toEqual(before);
});

it.each([
  "live",
  "restarted",
])("opens a replacement window for a held agreement delivery (%s)", async (mode) => {
  const f = await fixture(undefined, true);
  const { conversation, agreement, before } = await f.openAgreement();
  const held = await f.sendDelivery(conversation, agreement, conflicts);
  const delivery = "urn:msg:catalogue:2";
  const approval = required(held.pendingApproval);
  expect(f.conversation(conversation)).toEqual(before);
  if (mode === "restarted")
    await f.restart((state) => {
      const restored = stateFromRdf(stateDataset(state));
      expect(restored.pending[approval.actionDigest]?.continuation).toMatchObject({
        challengedRequest: {
          kind: "deliver",
          agreement,
          ref: delivery,
          operation,
          purpose,
          expected: { phase: "agreed", agreement },
        },
      });
    });
  const result = await f.approve(approval.actionDigest, conversation);
  const challenge = required(result.outbound[0]).message;
  if (challenge.kind !== "challenge") throw new Error("Expected challenge");
  expect(challenge.body.ref).toBe(delivery);
  const after = required(f.conversation(conversation));
  expect(after.history).toEqual([
    ...before.history,
    { direction: "out", kind: "challenge", id: challenge.id, phaseAfter: "agreed" },
  ]);
  expect(after.requests?.[agreement]).toMatchObject({
    replacementUntil: challenge.body.needs.expiresAt,
    replacementChallenge: challenge.id,
  });
  expect(after.requests?.[agreement]?.delivery).toBeUndefined();
  if (mode === "restarted") await f.restart();
  expect(
    await f.sendDelivery(conversation, agreement, [statement(stronger, 12, "updated")]),
  ).toMatchObject({ admitted: true });
  expect(f.conversation(conversation)?.requests?.[agreement]?.delivered).toBe(true);
});

it.each(
  ["the exchange has closed", "the delivery has arrived", "the window has ended"].flatMap(
    (when) => [
      [when, "live"],
      [when, "restarted"],
    ],
  ),
)("keeps back the challenge to a delivery once %s (%s)", async (when, mode) => {
  const f = await fixture(undefined, true);
  const { conversation, agreement } = await f.openAgreement();
  const held = await f.sendDelivery(conversation, agreement, conflicts);
  const approval = required(held.pendingApproval);
  const out = required((await f.approve(approval.actionDigest, conversation)).outbound[0]);
  const { message, wire } = out;
  if (message.kind !== "challenge") throw new Error("Expected challenge");
  if (mode === "restarted") await f.restart();
  expect(f.runtime().mayRepeatReply(out.id)).toBe(true);
  const request = () => required(f.conversation(conversation)?.requests?.[agreement]);
  if (when === "the exchange has closed") {
    f.runtime()["closeLocally"](conversation, "refused", "closed for the test");
    expect(request().replacementChallenge).toBe(out.id);
  } else if (when === "the delivery has arrived") {
    expect(
      await f.sendDelivery(conversation, agreement, [statement(stronger, 12, "updated")]),
    ).toMatchObject({ admitted: true });
    expect(request().replacementChallenge).toBeUndefined();
  } else f.advance(Date.parse(message.body.needs.expiresAt) - f.now().getTime());
  expect(f.now().getTime()).toBeLessThan(Date.parse(message.expiresAt));
  if (mode === "restarted") {
    f.runtime()["persist"]();
    await f.restart();
  }
  const reason = when === "the window has ended" ? "expired" : "protocol-violation";
  const start = f.ledger().entries().length;
  const send = vi.fn();
  expect(f.runtime().mayRepeatReply(out.id)).toBe(false);
  expect(
    await f
      .runtime()
      .transmit(
        { messageId: out.id, binding: "test", externalId: "test", wireDigest: wireDigest(wire) },
        { send },
      ),
  ).toMatchObject({ status: "refused", reason });
  expect(send).not.toHaveBeenCalled();
  const rows = f
    .ledger()
    .entries()
    .slice(start)
    .map(({ record }) => record);
  expect(rows.filter(({ type }) => type === "gate-decision")).toMatchObject([
    { outcome: "stop", reason },
  ]);
  expect(rows.filter(({ type }) => type === "transmission-refused")).toHaveLength(1);
});

it.each([
  "live",
  "restarted",
])("releases the exact challenge for an opening request (%s)", async (mode) => {
  const f = await fixture(undefined, true);
  await f.deliver(statement(weaker, 11, "first"));
  const { message, approval } = required(
    await f.deliver(statement(stronger, 11, "second"), { refusal: "tie" }),
  );
  const { conversation } = message;
  const requestDigest = digestOf({ ...message.body, purpose, input: { refuse: false } });
  const before = { phase: "open", history: [], messageCount: 0 };
  expect(f.conversation(conversation)).toMatchObject(before);
  if (mode === "restarted") {
    await f.restart((state) => {
      const restored = stateFromRdf(stateDataset(state));
      expect(restored.pending[approval.actionDigest]?.continuation).toMatchObject({
        challengedRequest: {
          kind: "invoke",
          ref: message.id,
          requestDigest,
          purpose,
          operation,
          expected: { phase: "open" },
        },
      });
    });
  }
  const result = await f.approve(approval.actionDigest, conversation);
  expect(result.outbound).toHaveLength(1);
  expect(result.outbound[0]?.message).toMatchObject({
    kind: "challenge",
    body: { ref: message.id },
  });
  expect(f.conversation(conversation)).toMatchObject({
    phase: "challenged",
    challenge: { ref: message.id, requestDigest, purpose },
    operation,
    history: [{ direction: "out", kind: "challenge", id: result.outbound[0]?.id }],
    messageCount: 1,
  });
  const after = required(f.conversation(conversation));
  expect(after.invocation).toBeUndefined();
  expect(after.requests?.[message.id]).toBeUndefined();
  if (mode === "restarted") await f.restart();
  const { id, nonce } = required(after.challenge);
  expect(await f.invoke(conversation, { id, nonce })).toMatchObject({ admitted: true });
});

it("recalls an earlier confirmed statement after a refused tie live and after restart", async () => {
  const f = await fixture();
  const confirmed = statement(weaker, 11, "confirmed assessment");
  const conflicting = statement(stronger, 11, "conflicting assessment");
  await f.deliver(confirmed);
  expect(f.recall()).toEqual([{ statement: confirmed }]);
  await f.deliver(conflicting, { refusal: "tie" });
  expect(f.coreFacts()).toEqual([]);
  expect.soft(f.recall()).toEqual([{ statement: confirmed }]);
  expect.soft(f.recall(true)).toEqual([{ statement: confirmed }]);
  await f.restart();
  expect(f.recall()).toEqual([{ statement: confirmed }]);
  expect(f.coreFacts()).toEqual([]);
});

it("supersedes a confirmed loser when an identical retry of its refused winner is admitted", async () => {
  const f = await fixture();
  const loser = statement(weaker, 11, "original assessment");
  const winner = statement(stronger, 12, "winning assessment");
  await f.deliver(loser);
  await f.deliver(winner, { refusal: "not-authorised" });
  expect(f.recall()).toEqual([{ statement: loser }]);
  await f.deliver(winner, { refusal: "not-authorised" });
  expect(f.recall()).toEqual([{ statement: loser }]);
  await f.deliver(winner);
  expect.soft(f.recall()).toEqual([{ statement: winner }]);
  expect
    .soft(f.recall(true))
    .toEqual(
      expect.arrayContaining([{ statement: loser, supersededBy: stronger }, { statement: winner }]),
    );
  await f.restart();
  expect(f.recall()).toEqual([{ statement: winner }]);
});

it.each([
  { variant: "new", repeat: false },
  { variant: "repeated", repeat: true },
])("keeps a held $variant same-delivery revision from restoring an older sibling without receipts", async ({
  repeat,
}) => {
  const f = await fixture();
  const original = statement(weaker, 10, "original assessment");
  const replacement = statement(weaker, 11, "revised assessment");
  const winner = statement(stronger, 12, "winning assessment");
  await f.deliver(original, { withReceipt: false });
  expect(f.activeFacts()).toEqual([original]);
  if (repeat) await f.deliver(replacement, { withReceipt: false });
  await f.deliver([repeat ? original : replacement, winner], { withReceipt: false });
  expect(f.activeFacts()).toEqual([winner]);
  expect(f.coreFacts()).toEqual([winner]);
  await f.restart();
  expect.soft(f.activeFacts()).toEqual([winner]);
  expect(f.coreFacts()).toEqual([winner]);
  const freshest = statement(weaker, 13, "latest assessment");
  await f.deliver(freshest, { withReceipt: false });
  await f.restart();
  expect(f.activeFacts()).toEqual([freshest]);
});

it.each([
  { variant: "explicit accepted flag", omitAccepted: false },
  { variant: "omitted accepted flag", omitAccepted: true },
])("keeps a receipt-free hold and its terms after describeFor reads it ($variant)", async ({
  omitAccepted,
}) => {
  const seen: JsonObject[] = [];
  const f = await fixture((_ctx, evidence) => {
    seen.push(...evidence.map(unverifiedEvidenceClaim));
    return undefined;
  });
  const original = statement(weaker, 10, "original assessment");
  // The purpose-bound revision reaches the describe hook without a fresh admission.
  const usePurpose = omitAccepted ? purpose : null;
  const replacement = restrictedAppointment(usePurpose ?? undefined);
  const winner = statement(stronger, 12, "winning assessment");
  await f.deliver(original, { withReceipt: false, usePurpose });
  expect(f.activeFacts()).toEqual([original]);
  await f.deliver([replacement, winner], { withReceipt: false, usePurpose });
  await f.restart(
    omitAccepted
      ? (state) => {
          const items = required(state.contextItems[task]);
          const index = items.findIndex(
            (item) => item.kind === "precedence-hold" && item.id === weaker,
          );
          const { accepted, ...hold } = required(items[index]);
          expect(accepted).toBe(false);
          items[index] = hold;
        }
      : undefined,
  );
  expect(f.activeFacts()).toEqual([winner]);

  await f.deliver(replacement, { describe: true, withReceipt: false });
  expect(seen).toEqual([replacement]);
  expect.soft(f.activeFacts()).toEqual([winner]);
  await f.sendEmail(appointment);
  expect.soft(f.emailDecision()).toMatchObject({ outcome: "stop", reason: "prohibited" });
  expect.soft(f.sent).toEqual([]);
  await f.restart((state) => {
    const hold = required(state.contextItems[task]).find(
      (item) => item.kind === "precedence-hold" && item.id === weaker,
    );
    expect.soft(hold).toMatchObject({
      statement: replacement,
      exposedToCore: true,
      supersededBy: winner.id,
      admissionOrder: expect.any(Number),
    });
    if (omitAccepted) expect(hold).not.toHaveProperty("accepted");
    else expect(hold).toHaveProperty("accepted", false);
  });
  expect(f.activeFacts()).toEqual([winner]);
  expect(f.coreFacts()).toEqual([winner]);
});

function legacySnapshot(state: RuntimeState) {
  // Before revision links were added, the gate stored only the winning ID in both places.
  const hold = required(state.precedenceHolds[weaker]);
  expect(hold.supersededBy).toBe(stronger);
  const { supersedingRevision: _winner, ...legacy } = hold;
  state.precedenceHolds[weaker] = legacy;
  state.contextItems[task] = (state.contextItems[task] ?? []).map(
    ({ supersedingRevision: _revision, ...item }) => item,
  );
}

it.each([
  { verdict: "refused", refusal: "not-authorised" as const },
  { verdict: "confirmed" },
])("preserves a legacy hold with a single retained $verdict successor", async ({ refusal }) => {
  const f = await fixture();
  const loser = statement(weaker, 11, "original assessment");
  const winner = statement(stronger, 12, "winning assessment");
  await f.deliver(loser);
  await f.deliver(winner, refusal ? { refusal } : {});
  expect(f.recall()).toEqual([{ statement: refusal ? loser : winner }]);
  await f.restart((state) => {
    legacySnapshot(state);
    expect(state.precedenceHolds[weaker]).not.toHaveProperty("supersedingRevision");
    expect(required(state.contextItems[task]).filter((item) => item.id === stronger)).toEqual([
      expect.objectContaining({ statement: winner }),
    ]);
  });
  expect(f.recall()).toEqual(refusal ? [] : [{ statement: winner }]);
  const held = { statement: loser, supersededBy: stronger };
  expect(f.recall(true)).toEqual(refusal ? [held] : [held, { statement: winner }]);
});

it("does not confirm a winning retry admitted for a different purpose", async () => {
  const f = await fixture();
  const loser = statement(weaker, 11, "original assessment");
  const winner = statement(stronger, 12, "winning assessment");
  await f.deliver(loser);
  await f.deliver(winner, { refusal: "not-authorised" });
  await f.deliver(winner, { usePurpose: "urn:test:other-assessment-purpose" });
  const expected = [{ statement: loser }, { statement: winner }];
  expect.soft(f.recall()).toEqual(expected);
  await f.restart();
  expect(f.recall()).toEqual(expected);
});

it("keeps a legacy hold when its successor has multiple retained revisions", async () => {
  const f = await fixture();
  const loser = statement(weaker, 10, "original assessment");
  const winner = statement(stronger, 11, "winning assessment");
  await f.deliver(loser);
  await f.deliver(winner);
  await f.deliver(statement(stronger, 12, "refused revision"), { refusal: "not-authorised" });
  await f.restart(legacySnapshot);
  expect(f.recall()).toEqual([{ statement: winner }]);
  expect(f.recall(true)).toEqual(
    expect.arrayContaining([{ statement: loser, supersededBy: stronger }, { statement: winner }]),
  );
});

it("persists a new precedence hold on a restored fact", async () => {
  const f = await fixture();
  const loser = statement(weaker, 11, "original assessment");
  const winner = statement(stronger, 12, "winning assessment");
  await f.deliver(loser);
  await f.restart();
  await f.deliver(winner);
  await f.restart();
  expect(f.recall()).toEqual([{ statement: winner }]);
});

it.each([
  { variant: "confirmed winning", usePurpose: purpose },
  { variant: "different-purpose", usePurpose: "urn:test:other-assessment-purpose" },
])("preserves the precedence verdict after erasing a $variant retry", async ({ usePurpose }) => {
  const f = await fixture();
  const period = { start: "2026-11-01", end: "2026-11-09" };
  const original = { ...statement(weaker, 11, "original assessment"), period };
  const winner = { ...statement(stronger, 12, "winning assessment"), period };
  await f.deliver(original);
  await f.deliver(winner, { refusal: "not-authorised" });
  await f.deliver(winner, { usePurpose });
  const superseded = usePurpose === purpose;
  const available = superseded ? [] : [{ statement: original }];
  const retained = [{ statement: original, ...(superseded && { supersededBy: stronger }) }];
  expect(f.recall()).toEqual([...available, { statement: winner }]);
  await f.erase(winner.id);
  expect.soft(f.recall()).toEqual(available);
  expect.soft(f.recall(true)).toEqual(retained);
  await f.restart();
  expect(f.recall()).toEqual(available);
  expect(f.recall(true)).toEqual(retained);
});

it("keeps a legacy loser held when a newer winning revision never entered core context", async () => {
  const f = await fixture();
  const refused = statement(stronger, 10, "refused revision");
  const loser = statement(weaker, 11, "original assessment");
  const winner = statement(stronger, 12, "winning assessment");
  await f.deliver(refused, { refusal: "not-authorised", usePurpose: null });
  await f.deliver(loser, { usePurpose: null });
  await f.deliver(winner, { describe: true });
  expect(f.coreFacts()).toEqual([]);
  expect(f.recall()).toEqual([]);
  await f.restart(legacySnapshot);
  expect.soft(f.recall()).toEqual([]);
  expect(f.recall(true)).toEqual([{ statement: loser, supersededBy: stronger }]);
});

it.each([
  { variant: "live", reopen: false, legacy: false },
  { variant: "reopened", reopen: true, legacy: false },
  { variant: "round-three snapshot", reopen: true, legacy: true },
])("enforces the distribution ban on a precedence loser seen by describeFor ($variant)", async ({
  reopen,
  legacy,
}) => {
  const seen: JsonObject[] = [];
  const f = await fixture((_ctx, evidence) => {
    seen.push(...evidence.map(unverifiedEvidenceClaim));
    return undefined;
  });
  const loser = restrictedAppointment();
  const winner = statement(stronger, 12, "Updated assessment");
  await f.deliver([loser, winner], { describe: true, withReceipt: !legacy });
  expect(seen).toEqual([loser, winner]);
  expect(f.coreFacts()).toEqual([winner]);
  const roundThreeSnapshot = (state: RuntimeState) => {
    const items = required(state.contextItems[task]);
    state.contextItems[task] = items.map(({ exposedToCore: _exposure, ...item }) => item);
  };
  const quote = required(seen.find(({ id }) => id === weaker));
  if (reopen) await f.restart(legacy ? roundThreeSnapshot : undefined);
  // No approval lifts the ban, so nobody is asked for one (CORE-C-3a).
  const stopped = await f.sendEmail(String(quote.value));
  expect(stopped).not.toHaveProperty("pendingApproval");
  expect(stopped).toHaveProperty("effect.conclusion", "not-executed");
  expect(f.coreFacts()).toEqual([winner]);
  expect.soft(f.emailDecision()).toMatchObject({ outcome: "stop", reason: "prohibited" });
  expect(f.sent).toEqual([]);
});

it("keeps a describe loser out of email context when no hook saw it", async () => {
  const f = await fixture();
  const winner = statement(stronger, 12, "Updated assessment");
  await f.deliver([restrictedAppointment(), winner], { describe: true, withReceipt: false });
  await f.restart();
  expect(f.coreFacts()).toEqual([]);
  await f.sendEmail(appointment);
  expect(f.emailDecision()).toMatchObject({ outcome: "go" });
  expect(f.sent).toEqual([expect.objectContaining({ text: expect.stringContaining(appointment) })]);
});

it.each([
  { variant: "unseen, live", shown: false, reopen: false },
  { variant: "unseen, reopened", shown: false, reopen: true },
  { variant: "seen, reopened", shown: true, reopen: true },
])("checks approved email against a precedence loser according to its context exposure ($variant)", async ({
  shown,
  reopen,
}) => {
  const f = await fixture();
  const loser = restrictedAppointment();
  const winner = statement(stronger, 12, "Updated assessment");
  if (shown) await f.deliver(loser, { withReceipt: false });
  await f.deliver(shown ? winner : [loser, winner], { withReceipt: false });
  if (reopen) await f.restart();
  expect(f.coreFacts()).toEqual([winner]);
  await f.sendEmail(appointment);
  expect
    .soft(f.emailDecision())
    .toMatchObject(shown ? { outcome: "stop", reason: "prohibited" } : { outcome: "go" });
  expect(f.sent).toEqual(
    shown ? [] : [expect.objectContaining({ text: expect.stringContaining(appointment) })],
  );
});
