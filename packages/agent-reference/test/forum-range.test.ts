// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-10-c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-40)
// Brief 31 item 4: range-proving record segments. A segment may carry only the entries
// after an anchor entry, with the anchor's chain hash and the other party's receipt for it.
import { expect, it } from "vitest";
import { z } from "zod";
import { digestOf } from "../src/core/canonical.js";
import { DEFAULT_LIMITS } from "../src/core/limits.js";
import {
  anchorReceiptSchema,
  LocalForum,
  RECORD_LIMITS,
  recordSegmentSchema,
} from "../src/mechanisms/forum.js";
import { verifyCompact } from "../src/mechanisms/jws.js";
import { signStatement, TYP, verifyStatement } from "../src/mechanisms/statements.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { testKey } from "../src/reference/keys.js";
import {
  LEDGER_GENESIS,
  type LedgerEntry,
  type LedgerHead,
  MemoryLedger,
  verifyLedger,
  verifyLedgerRange,
} from "../src/store/ledger.js";
import { MemoryStateStore } from "../src/store/state.js";
import { decodeCompactPayload } from "../src/wire/inspect.js";
import { controlsFixture, sender } from "./helpers/runtime-controls.js";
import { serviceRuns } from "./helpers/service-runs.js";

const runs = serviceRuns();

const AT = "2026-11-13T09:00:00.000Z";
type Attack =
  | "whole"
  | "none"
  | "wrong-anchor"
  | "gap"
  | "forged-anchor"
  | "reversed-receipts"
  | "same-sequence-receipts"
  | "same-point-receipts"
  | "own-respondent"
  | "other-party-entry"
  | "unlinked"
  | "empty"
  | "truncated"
  | "v2-anchor"
  | "v2-wrong-statement"
  | "v2-no-statement"
  | "v2-legacy-after"
  | "v2-legacy-with-statement"
  | "v2-unactivated-anchor"
  | "fee-match"
  | "fee-unrelated"
  | "fee-reversed";

type Activation =
  | "valid"
  | "missing-jws"
  | "bad-signature"
  | "wrong-digest"
  | "wrong-issuer"
  | "other-description"
  | "no-description"
  | "malformed-jwk"
  | "peer-key"
  | "unpinned-key"
  | "hostile-typ"
  | "wrong-thumbprint"
  | "other-party-pin"
  | "other-actor-pin";

function legacyRow(from: LedgerHead, record: LedgerEntry["record"]): LedgerEntry {
  const payload = { seq: from.seq + 1, at: AT, prev: from.hash, record };
  return { ...payload, hash: digestOf(payload) };
}

async function fixture(
  attack: Attack,
  options: {
    activation?: Activation;
    terminalStatement?: "last" | "other" | "unbacked";
    termsDiffer?: boolean;
    /** The stated window of the pin that signs the subject's activation. */
    statementWindow?: { validFrom?: string; validUntil?: string };
  } = {},
) {
  const keys = await Promise.all(["forum", "a", "b", "issuer"].map((id) => testKey(`forum/${id}`)));
  const statementKey = await testKey("forum/b-statement");
  // Pins that each differ from the subject's statement pin in one field only.
  const otherPartyKey = await testKey("forum/b-other-party");
  const otherActorKey = await testKey("forum/b-other-actor");
  const trust = await TrustStore.load({
    version: 1,
    owner: "urn:forum",
    sourceAuthority: [],
    keys: [
      ...keys.map((k, i) => ({
        kid: k.kid,
        alg: k.alg,
        publicJwk: k.publicJwk,
        role: i === 1 || i === 2 ? "actor" : "issuer",
        subject: i === 3 ? "urn:party:2" : i ? `urn:actor:${i}` : "urn:forum",
        ...(i === 1 || i === 2 ? { party: `urn:party:${i}` } : {}),
      })),
      {
        kid: statementKey.kid,
        alg: statementKey.alg,
        publicJwk: statementKey.publicJwk,
        role: "actor",
        subject: "urn:actor:2",
        party: "urn:party:2",
        ...options.statementWindow,
      },
      ...[
        [otherPartyKey, "actor", "urn:actor:2", "urn:party:1"],
        [otherActorKey, "actor", "urn:actor:1", "urn:party:2"],
      ].map(([k, role, subject, party]) => ({
        kid: (k as typeof statementKey).kid,
        alg: (k as typeof statementKey).alg,
        publicJwk: (k as typeof statementKey).publicJwk,
        role: role as "actor" | "issuer",
        subject: subject as string,
        party: party as string,
      })),
    ],
  });
  const forum = new LocalForum({
    identity: "urn:forum",
    key: required(keys[0]),
    trust,
    store: new MemoryStateStore(),
    ledger: new MemoryLedger(),
    now: () => AT,
    responseSeconds: 60,
    observers: [],
    sink: runs.sink(),
  });
  const common = {
    profile: "urn:profile",
    configuration: "urn:config",
    conversation: "urn:conversation",
    createdAt: AT,
    expiresAt: "2026-11-14T09:00:00.000Z",
  };
  const terms = { fee: 0 };
  const offer = {
    ...common,
    id: "urn:offer",
    kind: "propose",
    from: { actor: "urn:actor:1", onBehalfOf: "urn:party:1" },
    to: { actor: "urn:actor:2", party: "urn:party:2" },
    body: {
      operation: { id: "urn:operation", version: "1" },
      terms,
      termsDigest: digestOf(terms),
      round: 1,
    },
  };
  const accept = {
    ...common,
    id: "urn:accept",
    kind: "accept",
    from: { actor: "urn:actor:2", onBehalfOf: "urn:party:2" },
    to: { actor: "urn:actor:1", party: "urn:party:1" },
    body: {
      proposal: "urn:offer",
      termsDigest: digestOf(options.termsDiffer ? { fee: 1 } : terms),
      agreement: "urn:agreement",
    },
  };
  const fee = attack.startsWith("fee-");
  const observation = await signStatement(required(keys[3]), TYP.statement, {
    id: "urn:fee",
    issuer: "urn:party:2",
    subject: "urn:party:1",
    claimType: "fee.charged",
    fee: 100,
    agreement: {
      id: "urn:agreement",
      offer: attack === "fee-unrelated" ? "urn:offer:actual" : offer.id,
      conversation: attack === "fee-unrelated" ? "urn:agreement:actual" : "urn:agreement-talk",
      termsDigest: digestOf(terms),
    },
  });
  const sender = attack === "fee-reversed" ? 1 : 2;
  const recipient = sender === 1 ? 2 : 1;
  const notice = {
    ...common,
    id: "urn:fee-notice",
    kind: "invoke",
    from: { actor: `urn:actor:${sender}`, onBehalfOf: `urn:party:${sender}` },
    to: { actor: `urn:actor:${recipient}`, party: `urn:party:${recipient}` },
    body: {
      operation: { id: "urn:op:fee-notice", version: "1" },
      basis: { kind: "represented" },
      input: {},
    },
    evidence: [{ role: "credential", format: "jws-compact", value: observation }],
  };
  const agreement = {
    digest: digestOf(terms),
    offer: await signStatement(required(keys[1]), TYP.message, {
      ...offer,
      conversation: "urn:agreement-talk",
    }),
    acceptance: await signStatement(required(keys[2]), TYP.message, {
      ...accept,
      conversation: "urn:agreement-talk",
    }),
  };
  const messages = fee ? [notice] : [offer, accept];
  const wires = await Promise.all(
    messages.map((m) => signStatement(required(keys[Number(m.from.actor.at(-1))]), TYP.message, m)),
  );
  async function segment(actor: number) {
    const peer = actor === 1 && attack !== "own-respondent" ? 2 : 1;
    const ledger = new MemoryLedger();
    // Negative cases are measured on the respondent's side.
    const victim = actor === 2;
    const statement = attack.startsWith("v2-") ? digestOf("anchor implementation") : undefined;
    for (const n of [1, 2, 3]) ledger.append({ type: "earlier", n }, AT);
    if (statement && attack !== "v2-unactivated-anchor")
      ledger.append({ type: "implementation-statement", digest: statement }, AT, statement);
    const head = ledger.head();
    const legacy =
      victim && (attack === "v2-legacy-after" || attack === "v2-legacy-with-statement");
    let activeStatement =
      attack === "v2-wrong-statement" && victim ? digestOf("never activated") : statement;
    if (victim && options.activation) {
      const mode = options.activation;
      const key =
        mode === "peer-key"
          ? required(keys[peer])
          : mode === "unpinned-key"
            ? await testKey("forum/unknown")
            : mode === "other-party-pin"
              ? otherPartyKey
              : mode === "other-actor-pin"
                ? otherActorKey
                : statementKey;
      // A header whose typ cannot be turned into a string must fail, not throw.
      const hostileJws = () =>
        [
          Buffer.from(
            JSON.stringify({ alg: key.alg, kid: key.kid, typ: { toString: 1, valueOf: 1 } }),
          ).toString("base64url"),
          Buffer.from(JSON.stringify({})).toString("base64url"),
          "AA",
        ].join(".");
      const payload = {
        id: "urn:implementation:updated",
        issuer: `urn:actor:${mode === "wrong-issuer" ? peer : actor}`,
        key: key.kid,
        ...(mode === "no-description"
          ? {}
          : {
              description: {
                describes: `urn:actor:${mode === "other-description" ? peer : actor}`,
              },
            }),
      };
      activeStatement = digestOf(payload);
      ledger.append(
        {
          type: "implementation-statement",
          id: payload.id,
          digest: activeStatement,
          kid: key.kid,
          publicJwk:
            mode === "malformed-jwk"
              ? { crv: "Ed25519" }
              : mode === "wrong-thumbprint"
                ? required(keys[peer]).publicJwk
                : key.publicJwk,
          ...(mode === "missing-jws"
            ? {}
            : mode === "hostile-typ"
              ? { jws: hostileJws() }
              : {
                  jws: await signStatement(
                    mode === "bad-signature"
                      ? { ...key, privateKey: required(keys[peer]).privateKey }
                      : key,
                    TYP.implementation,
                    mode === "wrong-digest" ? { ...payload, extra: true } : payload,
                  ),
                }),
        },
        AT,
        activeStatement,
      );
    }
    const legacyRows: LedgerEntry[] = [];
    const addRow = (record: LedgerEntry["record"]) => {
      if (legacy) {
        // MemoryLedger carries the preceding statement forward automatically.
        legacyRows.push(legacyRow(legacyRows.at(-1) ?? head, record));
      } else ledger.append(record, AT, activeStatement);
    };
    const archived = [];
    for (const [i, m] of messages.entries()) {
      const direction = m.from.actor === `urn:actor:${actor}` ? "out" : "in";
      addRow({
        type: `message-${direction}`,
        conversation: common.conversation,
        digest: digestOf(m),
      });
      archived.push({ direction, digest: digestOf(m), jws: wires[i] });
    }
    const check = { type: "gate-check", gate: "inbound", check: "integrity", reason: "intact" };
    addRow(check);
    addRow({ type: "gate-decision", checks: [digestOf(check)] });
    const ranged = attack !== "whole";
    const exported = [...ledger.entries(), ...legacyRows].filter(
      (e) => !ranged || e.seq > head.seq,
    );
    const entries = await Promise.all(
      exported.map(async (entry) => ({
        entry: structuredClone(entry),
        proof: await signStatement(
          attack === "other-party-entry" && victim ? otherPartyKey : required(keys[actor]),
          "awp-record-entry+jws",
          entry,
        ),
      })),
    );
    if (attack === "gap" && victim) entries.splice(1, 1);
    if (attack === "empty" && victim) entries.splice(0);
    if (attack === "truncated" && victim) entries.pop();
    const witness = attack === "forged-anchor" && victim ? actor : peer;
    const anchorStatement =
      victim && (attack === "v2-no-statement" || attack === "v2-legacy-after")
        ? undefined
        : statement;
    const ownPartyWitness = attack === "own-respondent" && !victim;
    const receipt = await signStatement(
      ownPartyWitness ? otherPartyKey : required(keys[witness]),
      "awp-record-anchor+jws",
      {
        type: "RecordAnchorReceipt",
        ...(anchorStatement && { statement: anchorStatement }),
        actor: `urn:actor:${ownPartyWitness ? 2 : witness}`,
        party: `urn:party:${witness}`,
        subject: `urn:actor:${actor}`,
        subjectParty: `urn:party:${actor}`,
        seq: head.seq,
        // "unlinked": the peer attests a hash that is not the entry the range follows.
        hash:
          attack === "unlinked" && victim
            ? required(ledger.entries()[head.seq - 2]).hash
            : head.hash,
        at: AT,
      },
    );
    const anchor = {
      seq: head.seq,
      hash:
        attack === "wrong-anchor" && victim
          ? `sha-256:${"0".repeat(64)}`
          : attack === "unlinked" && victim
            ? required(ledger.entries()[head.seq - 2]).hash
            : head.hash,
      receipt,
    };
    const { seq, hash } = legacyRows.at(-1) ?? ledger.head();
    const end = { seq, hash };
    const terminalStatement =
      victim && options.terminalStatement === "unbacked"
        ? digestOf("statement no entry carries")
        : victim && options.terminalStatement === "other"
          ? statement
          : victim && options.terminalStatement === "last"
            ? activeStatement
            : undefined;
    const witnessedEnd = async (point: LedgerHead) => ({
      ...point,
      receipt: await signStatement(required(keys[peer]), "awp-record-anchor+jws", {
        type: "RecordAnchorReceipt",
        actor: `urn:actor:${peer}`,
        party: `urn:party:${peer}`,
        subject: `urn:actor:${actor}`,
        subjectParty: `urn:party:${actor}`,
        ...point,
        ...(terminalStatement && { statement: terminalStatement }),
        at: AT,
        interval: {
          conversation: common.conversation,
          from: ranged ? { seq: anchor.seq, hash: anchor.hash } : LEDGER_GENESIS,
        },
      }),
    });
    const terminal = await witnessedEnd(end);
    const unorderedEnds: Partial<Record<Attack, LedgerHead>> = {
      "reversed-receipts": { seq: 2, hash: required(ledger.entries()[1]).hash },
      "same-sequence-receipts": { seq: head.seq, hash: digestOf("different chain point") },
      "same-point-receipts": head,
    };
    const unorderedEnd = victim && unorderedEnds[attack];
    return {
      terminal,
      signed: await signStatement(required(keys[actor]), "awp-record-segment+jws", {
        type: "RecordSegment",
        actor: `urn:actor:${actor}`,
        party: `urn:party:${actor}`,
        conversation: common.conversation,
        ...(ranged ? { anchor } : {}),
        terminal: unorderedEnd ? await witnessedEnd(unorderedEnd) : terminal,
        entries,
        messages: archived,
      }),
    };
  }
  const claimant = await segment(1),
    respondent = await segment(2);
  const claim = await signStatement(required(keys[1]), "awp-forum-claim+jws", {
    type: "ForumClaim",
    id: "urn:case",
    actor: "urn:actor:1",
    party: "urn:party:1",
    respondent: attack === "own-respondent" ? "urn:party:1" : "urn:party:2",
    conversation: common.conversation,
    segment: claimant.signed,
    answerThrough: respondent.terminal,
    ...(fee ? { observation, agreement } : {}),
    allegation: fee ? "fee-not-in-terms" : "records-differ",
    at: AT,
  });
  const answer = await signStatement(required(keys[2]), "awp-forum-answer+jws", {
    type: "ForumAnswer",
    case: "urn:case",
    actor: "urn:actor:2",
    party: "urn:party:2",
    request: "",
    segment: respondent.signed,
    at: AT,
  });
  async function decision() {
    const jws = forum.decisionFor("urn:case");
    if (!jws) throw Error("no decision");
    return (
      await verifyStatement(jws, {
        trust,
        typ: TYP.statement,
        role: "issuer",
        schema: z.record(z.string(), z.unknown()),
        limits: RECORD_LIMITS,
        at: AT,
        verifier: "urn:reader",
      })
    ).payload;
  }
  const submit = () => forum.submit(claim);
  return {
    submit,
    decision,
    async run() {
      expect(await submit(), attack).toMatchObject({ ok: true });
      const response = await signStatement(required(keys[2]), "awp-forum-answer+jws", {
        ...(
          await verifyStatement(answer, {
            trust,
            typ: "awp-forum-answer+jws",
            role: "actor",
            schema: z.record(z.string(), z.unknown()),
            limits: RECORD_LIMITS,
            at: AT,
            verifier: "urn:reader",
          })
        ).payload,
        request: forum.requestFor("urn:case"),
      });
      await forum.answer(response);
      return decision();
    },
  };
}

it("decides a range segment as it decides the whole record, and refuses a bad anchor or a gap", async () => {
  const outcomes = {
    whole: { reason: "evidence-missing" },
    none: { reason: "evidence-missing" },
    "wrong-anchor": { reason: "evidence-invalid", problem: "anchor-not-attested" },
    "forged-anchor": { reason: "evidence-invalid", problem: "anchor-not-attested" },
    gap: { reason: "record-unavailable", problem: "sequence gap" },
    unlinked: { reason: "record-unavailable", problem: "anchor link" },
    empty: { reason: "record-unavailable", problem: "self-attested-response-terminal" },
    truncated: { reason: "record-unavailable", problem: "self-attested-response-terminal" },
  };
  for (const [attack, wanted] of Object.entries(outcomes) as [
    Attack,
    { reason: string; problem?: string },
  ][]) {
    const decision = await (await fixture(attack)).run();
    expect(decision?.reason, attack).toBe(wanted.reason);
    if (wanted.problem)
      expect((decision?.point as { problem?: string } | undefined)?.problem, attack).toBe(
        wanted.problem,
      );
  }
});

it.each([
  ["reversed-receipts", "anchor-not-before-terminal"],
  ["same-sequence-receipts", "conflicting-witness-receipts"],
  ["same-point-receipts", "conflicting-witness-receipts"],
] as const)("refuses %s without finding fault", async (attack, problem) => {
  expect(await (await fixture(attack)).run()).toMatchObject({
    reason: "record-unavailable",
    fault: "unsettled",
    settled: false,
    point: { problem, sequence: 3 },
  });
});

it("refuses its own party's witness receipt even when the claimant names that party as respondent", async () => {
  const f = await fixture("own-respondent");
  expect(await f.submit()).toMatchObject({ ok: false, reason: "evidence-invalid" });
  expect(await f.decision()).toMatchObject({
    point: { problem: "anchor-not-attested", sequence: 3 },
  });
});

it("binds entry proofs to both the segment actor and the segment party", async () => {
  expect(await (await fixture("other-party-entry")).run()).toMatchObject({
    reason: "evidence-invalid",
    fault: "urn:party:2",
    point: { problem: "entry-signature", sequence: 4 },
  });
});

it("checks the first range entry against the anchor and the chain after it", () => {
  const ledger = new MemoryLedger();
  for (const n of [1, 2, 3, 4, 5]) ledger.append({ type: "entry", n }, AT);
  const all = ledger.entries();
  const anchor = { seq: 2, hash: required(all[1]).hash };
  expect(verifyLedgerRange(all.slice(2), anchor, ledger.head()).ok).toBe(true);
  expect(
    verifyLedgerRange(all.slice(2), { ...anchor, hash: "sha-256:other" }, ledger.head()).problem,
  ).toBe("anchor link");
  expect(verifyLedgerRange([all[2], all[4]].map(required), anchor, ledger.head()).problem).toBe(
    "sequence gap",
  );
  expect(verifyLedgerRange(all.slice(3), anchor, ledger.head()).problem).toBe("sequence gap");
});

it("rejects a sealed range that names a statement never brought into force", () => {
  const ledger = new MemoryLedger();
  const statement = digestOf("never activated");
  ledger.append({ type: "first" }, AT, statement);
  ledger.append({ type: "second" }, AT, statement);
  const entries = ledger.entries();
  const expected = {
    ok: false,
    problem: "implementation statement is not in force",
    firstBadSeq: 1,
  };
  expect(verifyLedger(entries)).toMatchObject(expected);
  expect(verifyLedgerRange(entries, LEDGER_GENESIS, ledger.head())).toMatchObject(expected);
});

it("checks the signed anchor statement before accepting a forum range", async () => {
  expect(await (await fixture("v2-anchor")).run()).toMatchObject({ reason: "evidence-missing" });
  expect(await (await fixture("v2-wrong-statement")).run()).toMatchObject({
    reason: "record-unavailable",
    point: { problem: "implementation statement is not in force" },
  });
});

it("AC-13 accepts legacy rows after an anchor that omits the statement", () => {
  const statement = digestOf("activated statement");
  const ledger = new MemoryLedger();
  const anchor = ledger.append(
    { type: "implementation-statement", digest: statement },
    AT,
    statement,
  );
  const first = legacyRow(anchor, { type: "first" });
  const last = legacyRow(first, { type: "last" });
  const range = [first, last];
  const refused = {
    ok: false,
    firstBadSeq: first.seq,
    problem: "legacy entry after implementation activation",
  };
  expect(verifyLedgerRange(range, anchor, last)).toMatchObject({ ok: true });
  expect(verifyLedgerRange(range, anchor, last, undefined, statement)).toMatchObject(refused);
  expect(verifyLedger([anchor, ...range])).toMatchObject(refused);
});

it("AC-13 accepts legacy forum rows only when the anchor omits its statement", async () => {
  expect(await (await fixture("v2-legacy-after")).run()).toMatchObject({
    reason: "evidence-missing",
    recordStatements: expect.arrayContaining([
      expect.objectContaining({
        party: "urn:party:2",
        anchor: expect.objectContaining({ sequence: 4, statement: null }),
        first: expect.objectContaining({ sequence: 5, statement: null }),
        terminal: expect.objectContaining({ sequence: 8, statement: null }),
      }),
    ]),
  });
  expect(await (await fixture("v2-legacy-with-statement")).run()).toMatchObject({
    reason: "record-unavailable",
    point: { problem: "legacy entry after implementation activation" },
  });
});

it("reports the implementation statement at each record point used to decide a terms dispute", async () => {
  const { kid } = await testKey("forum/b-statement");
  const anchor = digestOf("anchor implementation");
  const updated = digestOf({
    id: "urn:implementation:updated",
    issuer: "urn:actor:2",
    key: kid,
    description: { describes: "urn:actor:2" },
  });
  const f = await fixture("v2-anchor", { activation: "valid", termsDiffer: true });
  expect(await f.run()).toMatchObject({
    reason: "terms-digest-mismatch",
    point: { message: "urn:accept" },
    recordStatements: [
      {
        actor: "urn:actor:1",
        party: "urn:party:1",
        anchor: { sequence: 4, statement: anchor },
        first: { sequence: 5, statement: anchor },
        terminal: { sequence: 8, statement: anchor },
        evidence: [
          { message: "urn:accept", sequence: 6, statement: anchor },
          { message: "urn:offer", sequence: 5, statement: anchor },
        ],
      },
      {
        actor: "urn:actor:2",
        party: "urn:party:2",
        anchor: { sequence: 4, statement: anchor },
        first: { sequence: 5, statement: updated },
        terminal: { sequence: 9, statement: updated },
        evidence: [
          { message: "urn:accept", sequence: 7, statement: updated },
          { message: "urn:offer", sequence: 6, statement: updated },
        ],
      },
    ],
  });
});

it("AC-13 requires a starting activation for V2 rows after an anchor without a statement", async () => {
  expect(await (await fixture("v2-no-statement")).run()).toMatchObject({
    reason: "record-unavailable",
    point: { problem: "implementation statement is not in force" },
  });
  expect(await (await fixture("v2-no-statement", { activation: "valid" })).run()).toMatchObject({
    reason: "evidence-missing",
  });
});

it("AC-12 accepts an anchor's claimed digest without proving an earlier activation", async () => {
  const ledger = new MemoryLedger();
  const anchor = ledger.append({ type: "earlier" }, AT);
  const statement = digestOf("never activated");
  const first = ledger.append({ type: "first" }, AT, statement);
  const last = ledger.append({ type: "last" }, AT, statement);
  expect(verifyLedgerRange([first, last], anchor, last, undefined, statement)).toMatchObject({
    ok: true,
  });
  expect(verifyLedger(ledger.entries())).toMatchObject({
    ok: false,
    firstBadSeq: first.seq,
    problem: "implementation statement is not in force",
  });
  expect(await (await fixture("v2-unactivated-anchor")).run()).toMatchObject({
    reason: "evidence-missing",
  });
});

it("rejects malformed anchor statements and statement claims at genesis", () => {
  const ledger = new MemoryLedger();
  const anchor = ledger.append({ type: "earlier" }, AT);
  const last = ledger.append({ type: "last" }, AT);
  const refused = { ok: false, problem: "invalid anchor implementation statement" };
  expect(verifyLedgerRange([last], anchor, last, undefined, "not-a-digest")).toMatchObject(refused);
  expect(
    verifyLedgerRange(ledger.entries(), LEDGER_GENESIS, last, undefined, digestOf("S")),
  ).toMatchObject(refused);
});

it("AC-14 checks activation form in the chain verifier", () => {
  const initial = digestOf("initial implementation");
  const updated = digestOf("updated implementation");
  const check = (record: LedgerEntry["record"]) => {
    const ledger = new MemoryLedger();
    const anchor = ledger.append(
      { type: "implementation-statement", digest: initial },
      AT,
      initial,
    );
    const activation = ledger.append(record, AT, updated);
    const last = ledger.append({ type: "note" }, AT, updated);
    return verifyLedgerRange([activation, last], anchor, last, undefined, initial);
  };
  const activation = { type: "implementation-statement", digest: updated };
  expect(check(activation)).toMatchObject({ ok: true });
  const refused = { ok: false, firstBadSeq: 2, problem: "invalid implementation activation" };
  expect(check({ ...activation, producer: "core" })).toMatchObject(refused);
  expect(check({ ...activation, digest: initial })).toMatchObject(refused);
});

it.each([
  "missing-jws",
  "bad-signature",
  "wrong-digest",
  "wrong-issuer",
  "other-description",
  "no-description",
  "malformed-jwk",
  "peer-key",
  "unpinned-key",
  "hostile-typ",
  "wrong-thumbprint",
  "other-party-pin",
  "other-actor-pin",
] as const)("AC-14 refuses a forum activation with %s", async (activation) => {
  expect(await (await fixture("v2-anchor", { activation })).run()).toMatchObject({
    reason: "evidence-invalid",
    point: { problem: "invalid implementation activation signature", sequence: 5 },
  });
});

it.each([
  ["typ", "invalid", { alg: "EdDSA", kid: "k", typ: { toString: 1, valueOf: 1 } }],
  ["alg", "unsupported", { alg: { toString: 1, valueOf: 1 }, kid: "k", typ: TYP.implementation }],
] as const)("verifyCompact rejects a header %s that cannot be stringified", async (_, outcome, header) => {
  const jws = [JSON.stringify(header), "{}", "x"]
    .map((part) => Buffer.from(part).toString("base64url"))
    .join(".");
  await expect(
    verifyCompact(jws, {
      typ: TYP.implementation,
      limits: RECORD_LIMITS,
      allowedAlgs: ["EdDSA"],
      resolve: () => undefined,
    }),
  ).resolves.toMatchObject({ outcome });
});

it("AC-14 accepts a forum activation with the subject's pinned statement key", async () => {
  expect(await (await fixture("v2-anchor", { activation: "valid" })).run()).toMatchObject({
    reason: "evidence-missing",
  });
});

it("ID-4 judges a forum activation's key at the time the forum receives it", async () => {
  const run = async (statementWindow: { validFrom?: string; validUntil?: string }) =>
    (await fixture("v2-anchor", { activation: "valid", statementWindow })).run();
  expect(await run({ validFrom: AT })).toMatchObject({ reason: "evidence-missing" });
  expect(await run({ validUntil: AT })).toMatchObject({
    reason: "evidence-invalid",
    point: { problem: "invalid implementation activation signature", sequence: 5 },
  });
});

it("AC-16 rejects a terminal statement that differs from the last entry", async () => {
  expect(
    await (await fixture("v2-anchor", { activation: "valid", terminalStatement: "other" })).run(),
  ).toMatchObject({
    reason: "record-unavailable",
    point: { problem: "terminal implementation statement mismatch", sequence: 9 },
  });
});

it("AC-16 rejects a terminal statement when the last entry names none", async () => {
  expect(await (await fixture("none", { terminalStatement: "unbacked" })).run()).toMatchObject({
    reason: "record-unavailable",
    point: { problem: "terminal implementation statement mismatch" },
  });
});

it.each([
  "last",
  undefined,
] as const)("AC-16 accepts a terminal statement of %s", async (terminalStatement) => {
  expect(
    await (await fixture("v2-anchor", { activation: "valid", terminalStatement })).run(),
  ).toMatchObject({ reason: "evidence-missing" });
});

it("AC-10 signs the statement the subject supplies for its head, when present", async () => {
  const f = await controlsFixture();
  const witness = await f.make();
  const subjectLedger = new MemoryLedger();
  const actual = digestOf("subject's active statement");
  subjectLedger.append(
    { type: "implementation-statement", digest: actual },
    f.now().toISOString(),
    actual,
  );
  const head = { actor: sender.actor, party: sender.party, ...subjectLedger.head() };
  const claimed = digestOf("a different statement");
  for (const statement of [claimed, undefined]) {
    const { jws } = await witness.witnessRecordHead({ ...head, ...(statement && { statement }) });
    const checked = await verifyCompact(jws, {
      typ: "awp-record-anchor+jws",
      allowedAlgs: ["EdDSA"],
      limits: DEFAULT_LIMITS,
      resolve: (kid) => (kid === f.receiver.actorKey.kid ? f.receiver.actorKey : undefined),
    });
    expect(checked.outcome).toBe("valid");
    if (checked.outcome !== "valid") throw Error("Expected a verified witness receipt");
    const receipt = anchorReceiptSchema.parse(checked.payload);
    expect(receipt).toMatchObject({ seq: head.seq, hash: head.hash, subject: head.actor });
    if (statement) expect(receipt.statement).toBe(claimed);
    else expect(receipt).not.toHaveProperty("statement");
  }
});

it("AC-15 exports every activation in a witnessed interval in full", async () => {
  const f = await controlsFixture();
  const runtime = await f.make();
  const start = runtime.recordHead();
  await runtime.installHandler({
    ...f.handler,
    description: { ...f.handler.description, version: "2" },
  });
  await runtime.installHandler({
    ...f.handler,
    description: { ...f.handler.description, version: "3" },
  });
  const end = runtime.recordHead();
  const conversation = "urn:test:activation-export";
  const receipt = (point: typeof start, closing: boolean) =>
    signStatement(f.peer.actorKey, "awp-record-anchor+jws", {
      type: "RecordAnchorReceipt",
      actor: sender.actor,
      party: sender.party,
      subject: f.receiver.identity.actor,
      subjectParty: f.receiver.identity.party,
      ...point,
      at: f.now().toISOString(),
      ...(closing
        ? { interval: { conversation, from: start } }
        : { statement: runtime.recordStatementAt(start) }),
    });
  const { jws } = await runtime.exportRecord(
    conversation,
    { ...start, receipt: await receipt(start, false) },
    { ...end, receipt: await receipt(end, true) },
  );
  const expected = f.ledger
    .entries()
    .filter(
      ({ seq, sealVersion, record }) =>
        seq > start.seq &&
        seq <= end.seq &&
        sealVersion === 2 &&
        record.type === "implementation-statement",
    );
  expect(expected).toHaveLength(2);
  const segment = recordSegmentSchema.parse(decodeCompactPayload(jws));
  const disclosed = segment.entries.map(({ entry }) => entry);
  expect(disclosed.filter(({ record }) => record?.type === "implementation-statement")).toEqual(
    expected,
  );
});

it("describes the scope of the range verifier's implementation statement checks", () => {
  const ledger = new MemoryLedger();
  const entry = ledger.append({ type: "note" }, AT);
  const { scope } = verifyLedgerRange([entry], LEDGER_GENESIS, entry);
  expect(scope).toContain("that the anchor's statement was activated");
  expect(scope).toContain("signed");
});

it("checks statement changes and refuses legacy seals after activation in a range", () => {
  const ledger = new MemoryLedger();
  ledger.enableRangeCommitments();
  const initial = digestOf("initial implementation");
  const updated = digestOf("updated implementation");
  ledger.append({ type: "implementation-statement", digest: initial }, AT, initial);
  const anchor = ledger.head();
  const note = ledger.append({ type: "note" }, AT, initial);
  const activation = ledger.append(
    { type: "implementation-statement", digest: updated },
    AT,
    updated,
  );
  const latest = ledger.append({ type: "note" }, AT, updated);
  expect(
    verifyLedgerRange(
      [note, activation, { ...latest, record: null }],
      anchor,
      latest,
      undefined,
      initial,
    ).ok,
  ).toBe(true);
  // AC-15: a redacted activation does not establish the new statement.
  expect(
    verifyLedgerRange(
      [note, { ...activation, record: null }, latest],
      anchor,
      latest,
      undefined,
      initial,
    ),
  ).toMatchObject({
    ok: false,
    firstBadSeq: activation.seq,
    problem: "implementation statement is not in force",
  });
  const payload = {
    seq: latest.seq + 1,
    at: AT,
    prev: latest.hash,
    record: { type: "implementation-statement" },
  };
  const legacy = { ...payload, hash: digestOf(payload) };
  expect(verifyLedgerRange([legacy], latest, legacy, undefined, updated)).toMatchObject({
    ok: false,
    problem: "legacy entry after implementation activation",
  });
});

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("missing test fixture");
  return value;
}

it("requires a terminal commitment and refuses empty and tail-truncated ranges", async () => {
  for (const attack of ["empty", "truncated"] as const)
    expect(await (await fixture(attack)).run()).toMatchObject({ reason: "record-unavailable" });
});

it("does not find a lender at fault using an unrelated agreement or reversed fee notice", async () => {
  expect(await (await fixture("fee-match")).run()).toMatchObject({ reason: "not-authorised" });
  for (const attack of ["fee-unrelated", "fee-reversed"] as const)
    expect(await (await fixture(attack)).run()).toMatchObject({ reason: "evidence-missing" });
});
