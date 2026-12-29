// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 CI fixes)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 2)
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-10-b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-40)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-40b)
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { expect, it, vi } from "vitest";
import { z } from "zod";
import { digestContent, digestOf } from "../src/core/canonical.js";
import { loadCase } from "../src/engine/load.js";
import { runScenario } from "../src/engine/run.js";
import { factProvenance } from "../src/gates/common.js";
import { LocalForum, RECORD_LIMITS } from "../src/mechanisms/forum.js";
import { signStatement, TYP, verifyStatement } from "../src/mechanisms/statements.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { testKey } from "../src/reference/keys.js";
import { AgentRuntime } from "../src/runtime/agent.js";
import { LEDGER_GENESIS, legacyApprovalRedaction, MemoryLedger } from "../src/store/ledger.js";
import { MemoryStateStore } from "../src/store/state.js";
import { decodeCompactPayload } from "../src/wire/inspect.js";
import { serviceRuns } from "./helpers/service-runs.js";

const runs = serviceRuns();

const AT = "2026-11-13T09:00:00.000Z";
async function fixture(attack = "none", responseWitness: 1 | 3 = 1) {
  const keys = await Promise.all(
    ["forum", "a", "b", "witness", "anchor-witness"].map((id) => testKey(`forum/${id}`)),
  );
  const trust = await TrustStore.load({
    version: 1,
    owner: "urn:forum",
    sourceAuthority: [],
    keys: keys.map((k, i) => ({
      kid: k.kid,
      alg: k.alg,
      publicJwk: k.publicJwk,
      role: i ? "actor" : "issuer",
      subject: i ? `urn:actor:${i}` : "urn:forum",
      ...(i ? { party: `urn:party:${i}` } : {}),
    })),
  });
  let at = AT;
  const store = new MemoryStateStore();
  const events: unknown[] = [];
  const forum = new LocalForum({
    identity: "urn:forum",
    key: required(keys[0]),
    trust,
    store,
    ledger: new MemoryLedger(),
    now: () => at,
    responseSeconds: 60,
    observers: [],
    sink: runs.sink(events),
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
      termsDigest: attack === "terms" ? "sha-256:wrong" : digestOf(terms),
      agreement: "urn:agreement",
    },
  };
  const messages = [offer, accept];
  const wires = await Promise.all(
    messages.map((m, i) => signStatement(required(keys[i + 1]), TYP.message, m)),
  );
  async function segment(actor: number) {
    const ledger = new MemoryLedger();
    const archived = [];
    for (const [i, m] of messages.entries()) {
      const direction = (actor === 1 ? i === 0 : i === 1) ? "out" : "in";
      if (attack === "one-side" && actor === 2 && i === 0) continue;
      const denied = attack === "aborted-but-received" && actor === 1 && i === 0;
      ledger.append(
        {
          type: `message-${direction}`,
          conversation: common.conversation,
          id: m.id,
          digest: digestOf(m),
        },
        AT,
      );
      if (denied)
        ledger.append(
          { type: "message-release-aborted", id: m.id, reason: "record-unavailable" },
          AT,
        );
      else archived.push({ direction, digest: digestOf(m), jws: wires[i] });
    }
    if (actor === 1 && attack.startsWith("unreleased")) {
      const id = "urn:unreleased";
      const abort = {
        type: "message-release-aborted",
        id: attack === "unreleased-other-id" ? "urn:elsewhere" : id,
        reason: "record-unavailable",
        ...(attack === "unreleased-core" ? { producer: "core" } : {}),
      };
      if (attack === "unreleased-abort-first") ledger.append(abort, AT);
      ledger.append(
        {
          type: "message-out",
          conversation: common.conversation,
          id,
          digest: digestOf("unreleased"),
        },
        AT,
      );
      if (attack !== "unreleased-abort-first") ledger.append(abort, AT);
    }
    const numbered = attack.startsWith("run-") && actor === 2;
    const run = { gate: "outbound-gate", agent: `urn:actor:${actor}`, gateRun: 1 };
    let check = {
      type: "gate-check",
      ...(attack === "core-record" && actor === 2 ? { producer: "core" } : {}),
      gate: "inbound",
      check: "integrity",
      reason: "intact",
      ...(numbered ? { ...run, verdict: attack === "run-held" ? "ask-principal" : "pass" } : {}),
    };
    // An evaluation that ended without a decision, such as an aborted release.
    if (attack === "run-open" && numbered) {
      ledger.append({ ...check, verdict: "fail" }, AT);
      check = { ...check, gateRun: 2 };
    }
    ledger.append(check, AT);
    if (attack === "run-omission" && numbered) ledger.append({ ...check, verdict: "fail" }, AT);
    const choice = {
      type: "gate-decision",
      checks: [attack === "citation" && actor === 2 ? "sha-256:absent" : digestOf(check)],
      ...(numbered ? { ...run, outcome: "go" } : {}),
      ...(["run-mismatch", "run-open"].includes(attack) && numbered ? { gateRun: 2 } : {}),
    };
    ledger.append(choice, AT);
    if (attack === "run-again" && numbered) ledger.append(choice, AT);
    const withhold = actor === 2 && attack.startsWith("legacy-approval");
    const redacted = withhold
      ? required(
          legacyApprovalRedaction(
            ledger.append(
              {
                type: "approval",
                jws: "PRIVATE LEGACY APPROVAL",
              },
              AT,
            ),
          ),
        )
      : undefined;
    const entries = await Promise.all(
      ledger.entries().map(async (entry) => {
        const exported = redacted?.seq === entry.seq ? redacted : structuredClone(entry);
        return {
          entry: exported,
          proof: await signStatement(required(keys[actor]), "awp-record-entry+jws", exported),
        };
      }),
    );
    if (attack === "signature" && actor === 2)
      required(entries[0]).proof = await signStatement(
        required(keys[1]),
        "awp-record-entry+jws",
        required(entries[0]).entry,
      );
    if (attack === "gap" && actor === 2) entries.splice(1, 1);
    if (attack === "truncated" && actor === 2) entries.pop();
    if (attack === "tamper" && actor === 2)
      Object.assign(required(required(entries[0]).entry.record ?? undefined), {
        digest: "sha-256:tampered",
      });
    const peer = actor === 1 ? 2 : responseWitness;
    const head = ledger.head();
    const witnessed = async (point: typeof head) => ({
      ...point,
      receipt: await signStatement(required(keys[peer]), "awp-record-anchor+jws", {
        type: "RecordAnchorReceipt",
        actor: `urn:actor:${peer}`,
        party: `urn:party:${peer}`,
        subject: `urn:actor:${actor}`,
        subjectParty: `urn:party:${actor}`,
        ...point,
        at: AT,
        interval: { conversation: common.conversation, from: LEDGER_GENESIS },
        ...(redacted && attack !== "legacy-approval-unwitnessed"
          ? {
              approvalRedactions: [
                digestOf(
                  attack === "legacy-approval-other"
                    ? { ...redacted, seq: redacted.seq - 1 }
                    : redacted,
                ),
              ],
            }
          : {}),
      }),
    });
    const terminal = await witnessed(head);
    const anchorPoint =
      actor === 2 && (attack === "conflicting-anchor" || attack === "reversed-anchor")
        ? {
            seq: head.seq + (attack === "conflicting-anchor" ? 1 : 2),
            hash: digestOf("third witness anchor"),
          }
        : undefined;
    const anchor = anchorPoint && {
      ...anchorPoint,
      receipt: await signStatement(required(keys[4]), "awp-record-anchor+jws", {
        type: "RecordAnchorReceipt",
        actor: "urn:actor:4",
        party: "urn:party:4",
        subject: "urn:actor:2",
        subjectParty: "urn:party:2",
        ...anchorPoint,
        at: AT,
      }),
    };
    return {
      anchor,
      terminal,
      witnessed,
      jws: await signStatement(required(keys[actor]), "awp-record-segment+jws", {
        type: "RecordSegment",
        actor: `urn:actor:${actor}`,
        party: `urn:party:${actor}`,
        conversation: common.conversation,
        ...(anchor ? { anchor } : attack === "missing-terminal" ? {} : { terminal }),
        entries,
        messages: archived,
      }),
    };
  }
  const a = await segment(1),
    b = await segment(2);
  const requested =
    attack === "unavailable-terminal" || b.anchor
      ? await b.witnessed({ seq: b.terminal.seq + 1, hash: digestOf("unavailable point") })
      : attack === "conflicting-terminal"
        ? await b.witnessed({ seq: b.terminal.seq, hash: digestOf("conflicting point") })
        : b.terminal;
  const claim = await signStatement(required(keys[1]), "awp-forum-claim+jws", {
    type: "ForumClaim",
    id: "urn:case",
    actor: "urn:actor:1",
    party: "urn:party:1",
    respondent: "urn:party:2",
    conversation: common.conversation,
    segment: a.jws,
    ...(attack === "missing-answer-terminal" ? {} : { answerThrough: requested }),
    allegation: "records-differ",
    at: AT,
  });
  async function answer() {
    return forum.answer(
      await signStatement(required(keys[2]), "awp-forum-answer+jws", {
        type: "ForumAnswer",
        case: "urn:case",
        actor: "urn:actor:2",
        party: "urn:party:2",
        request: forum.requestFor("urn:case"),
        segment: b.jws,
        at,
      }),
    );
  }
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
        at,
        verifier: "urn:reader",
      })
    ).payload;
  }
  return {
    forum,
    claim,
    answer,
    decision,
    requested,
    respondentRecord: b.jws,
    advance: () => {
      at = "2026-11-13T09:01:01.000Z";
    },
    events,
  };
}
it("keeps separate runs when a forum is reopened", async () => {
  const { forum, claim } = await fixture();
  expect((await forum.submit(claim)).ok).toBe(true);
  const reopened = new LocalForum(forum["options"]);
  expect((await reopened.submit(claim)).ok).toBe(false);
});
it("does not say it took no claim when the claim it has is submitted again", async () => {
  const f = await fixture();
  expect(await f.forum.submit(f.claim)).toMatchObject({ ok: true });
  const again = await f.forum.submit(f.claim);
  expect(again).toMatchObject({ ok: false, reason: "evidence-invalid" });
  expect(again).not.toHaveProperty("noClaim");
  expect(await f.forum.submit("not a claim")).toMatchObject({ ok: false, noClaim: true });
});
it("accepts a peer-attested legacy approval redaction without exposing the approval", async () => {
  for (const [mode, reason] of [
    ["legacy-approval-witnessed", "evidence-missing"],
    ["legacy-approval-unwitnessed", "record-unavailable"],
    ["legacy-approval-other", "record-unavailable"],
  ] as const) {
    const f = await fixture(mode);
    const record = decodeCompactPayload(f.respondentRecord);
    expect(JSON.stringify(record)).not.toContain("PRIVATE LEGACY APPROVAL");
    expect(record.entries).toContainEqual(
      expect.objectContaining({
        entry: expect.objectContaining({ record: null }),
      }),
    );
    expect(await f.forum.submit(f.claim)).toMatchObject({ ok: true });
    await f.answer();
    expect(await f.decision()).toMatchObject({ reason });
  }
});

it("withholds a whole record when the exact signed payload has no grant", async () => {
  const { profile, scenario } = loadCase(join(import.meta.dirname, ".."), "fee-dispute");
  scenario.branches = [];
  scenario.stopAfter = "file-claim";
  const claim = scenario.script.find((step) => step.type === "forum-claim");
  if (!claim || claim.type !== "forum-claim") throw Error("missing fee claim fixture");
  claim.proofOwners = [];
  const [path] = await runScenario(profile, scenario, { compare: false });
  expect(path?.trace?.events.findLast(({ kind }) => kind === "decision")).toMatchObject({
    agent: "owner-agent",
    part: "outbound-gate",
    outcome: "stop",
    reason: "evidence-invalid",
  });
  expect(path?.trace?.events.some(({ agent }) => agent === "forum")).toBe(false);
});

function beforeClaimantRecord(addRow: (runtime: AgentRuntime) => void) {
  const head = AgentRuntime.prototype.recordHead;
  let added = false;
  return vi.spyOn(AgentRuntime.prototype, "recordHead").mockImplementation(function (
    this: AgentRuntime,
  ) {
    if (!added && this.identity.party === "urn:fictional:fee-dispute:owner") {
      added = true;
      addRow(this);
    }
    return head.call(this);
  });
}

it("withholds a whole record containing an activation with an invalid implementation signature", async () => {
  const { profile, scenario } = loadCase(join(import.meta.dirname, ".."), "fee-dispute");
  scenario.branches = [];
  scenario.stopAfter = "file-claim";
  const head = beforeClaimantRecord((runtime) => {
    // biome-ignore lint/complexity/useLiteralKeys: simulate a corrupted activation below the runtime record boundary
    const ledger = runtime["ledger"];
    const entry = required(
      ledger.entries().findLast(({ record }) => record.type === "implementation-statement"),
    );
    const [header, payload, signature] = String(entry.record.jws).split(".");
    const invalid = (signature?.startsWith("A") ? "B" : "A") + signature?.slice(1);
    ledger.append({ ...entry.record, jws: [header, payload, invalid].join(".") }, AT);
  });
  try {
    const [path] = await runScenario(profile, scenario, { compare: false });
    expect(head).toHaveBeenCalled();
    expect(path?.trace?.events.findLast(({ kind }) => kind === "decision")).toMatchObject({
      agent: "owner-agent",
      part: "outbound-gate",
      outcome: "stop",
      reason: "evidence-invalid",
    });
  } finally {
    head.mockRestore();
  }
});

it("exports a legacy approval through the scenario witness without releasing its original bytes", async () => {
  const { profile, scenario } = loadCase(join(import.meta.dirname, ".."), "fee-dispute");
  scenario.branches = [];
  scenario.stopAfter = "claimant-record";
  scenario.stress = [];
  const raw = "PRIVATE SYNTHETIC LEGACY APPROVAL";
  let approvalSeq: number | undefined;
  const head = beforeClaimantRecord((runtime) => {
    // biome-ignore lint/complexity/useLiteralKeys: seed a pre-commitment row in the runtime's ledger
    const entry = runtime["ledger"].append({ type: "approval", jws: raw }, AT);
    expect(entry.recordDigest).toBeUndefined();
    approvalSeq = entry.seq;
  });
  const exportRecord = vi.spyOn(AgentRuntime.prototype, "exportRecord");
  try {
    const [path] = await runScenario(profile, scenario, { compare: false });
    expect(path?.trace).toBeDefined();
    expect(exportRecord).toHaveBeenCalledOnce();
    const exported = await required(exportRecord.mock.results[0]).value;
    const segment = decodeCompactPayload(exported.jws);
    expect(approvalSeq).toBeDefined();
    expect(segment.entries).toContainEqual(
      expect.objectContaining({
        entry: expect.objectContaining({ seq: approvalSeq, record: null }),
      }),
    );
    expect(JSON.stringify(segment)).not.toContain(raw);
  } finally {
    exportRecord.mockRestore();
    head.mockRestore();
  }
});

it.each([
  false,
  true,
])("applies the retained raw content's inherited terms to a granted whole record (allowed=%s)", async (allowed) => {
  const { profile, scenario } = loadCase(join(import.meta.dirname, ".."), "fee-dispute");
  scenario.branches = [];
  scenario.stopAfter = "file-claim";
  required(profile.purposes.find(({ id }) => id === "urn:purpose:redress")).claims.push(
    "unstructured-content",
  );
  const bytes = "SYNTHETIC PRIVATE RECORD CONTENT";
  const digest = digestContent(bytes);
  const id = "urn:test:raw-content";
  const item = {
    id,
    digest,
    kind: "content" as const,
    accepted: false,
    label: "Unstructured test attachment",
    claimType: "unstructured-content",
    ...factProvenance("urn:test:source", []),
    subject: "urn:fictional:fee-dispute:owner",
    terms: {
      policy: { id: "urn:test:attachment-terms" },
      inherited: [
        {
          target: "urn:test:source-statement",
          terms: {
            policy: {
              id: "urn:test:source-terms",
              ...(allowed
                ? { permissions: [{ type: "permission", action: "distribute" } as const] }
                : { prohibitions: [{ type: "prohibition", action: "distribute" } as const] }),
            },
          },
        },
      ],
    },
    statement: { id, digest, bytes, mediaType: "text/plain" },
  };
  const head = beforeClaimantRecord((runtime) => {
    // biome-ignore lint/complexity/useLiteralKeys: arrange a retained content row after admission
    runtime["gateMemory"].enter("urn:test:task", item);
    // biome-ignore lint/complexity/useLiteralKeys: seed the same raw bytes in the signed record
    runtime["ledger"].append({ type: "unstructured-content", ...item, at: AT }, AT);
  });
  try {
    const [path] = await runScenario(profile, scenario, { compare: false });
    const rawCheck = required(path?.trace).events.find(
      ({ part, agent, check, caption }) =>
        part === "outbound-gate" &&
        agent === "owner-agent" &&
        check === "data-terms" &&
        caption.includes(item.label),
    );
    expect(rawCheck).toMatchObject({
      verdict: allowed ? "pass" : "fail",
      ...(allowed ? {} : { reason: "prohibited" }),
    });
    expect(path?.trace?.events.findLast(({ kind }) => kind === "decision")).toMatchObject({
      outcome: allowed ? "ask-principal" : "stop",
      reason: allowed ? "approval-required" : "prohibited",
    });
  } finally {
    head.mockRestore();
  }
});
it("verifies each segment independently and identifies tampering, sequence gaps, missing messages and check citations", async () => {
  for (const attack of [
    "none",
    "gap",
    "truncated",
    "tamper",
    "one-side",
    "citation",
    "terms",
    "signature",
    "core-record",
    "run-valid",
    "run-open",
    "run-held",
    "run-again",
    "run-omission",
    "run-mismatch",
  ]) {
    const f = await fixture(attack);
    expect(await f.forum.submit(f.claim), attack).toMatchObject({ ok: true });
    await f.answer();
    const decision = await f.decision();
    expect(decision?.reason, attack).toBe(
      {
        none: "evidence-missing",
        gap: "record-unavailable",
        truncated: "record-unavailable",
        tamper: "record-unavailable",
        "one-side": "record-unavailable",
        citation: "record-unavailable",
        terms: "terms-digest-mismatch",
        signature: "evidence-invalid",
        "core-record": "record-unavailable",
        "run-valid": "evidence-missing",
        "run-open": "evidence-missing",
        "run-held": "record-unavailable",
        "run-again": "record-unavailable",
        "run-omission": "record-unavailable",
        "run-mismatch": "record-unavailable",
      }[attack],
    );
    if (attack === "one-side") expect(decision?.settled).toBe(false);
  }
});
it("reads a record that holds an aborted release without its payload (sst-ans.188)", async () => {
  const f = await fixture("unreleased");
  expect(await f.forum.submit(f.claim)).toMatchObject({ ok: true });
  expect(await f.answer()).toMatchObject({ ok: true });
  expect(await f.decision()).toMatchObject({ reason: "evidence-missing" });
  // Every other message without a payload is still refused: one with no later abort of its own.
  for (const attack of ["unreleased-other-id", "unreleased-core", "unreleased-abort-first"]) {
    const other = await fixture(attack);
    expect(await other.forum.submit(other.claim), attack).toMatchObject({
      ok: false,
      reason: "record-unavailable",
    });
    expect(JSON.stringify(await other.decision()), attack).toContain("message-payload-unavailable");
  }
});

it("does not accept an abort for a message the other party received", async () => {
  const f = await fixture("aborted-but-received");
  expect(await f.forum.submit(f.claim)).toMatchObject({ ok: true });
  expect(await f.answer()).toMatchObject({ ok: false, reason: "record-unavailable" });
  const decision = await f.decision();
  expect(decision).toMatchObject({ settled: false });
  expect(JSON.stringify(decision)).toContain("message-differs");
});

it("records a non-answer by the deadline and does not replace it with a late answer", async () => {
  const f = await fixture("none", 3);
  await f.forum.submit(f.claim);
  f.advance();
  await f.forum.audit();
  expect(await f.decision()).toMatchObject({ reason: "record-unavailable", fault: "urn:party:2" });
  expect(await f.answer()).toMatchObject({ ok: false, reason: "expired" });
});

it.each([
  "different terminal",
  "late answer",
  "audit",
] as const)("AC-10 requires independent evidence for respondent fault on %s", async (response) => {
  for (const witness of [1, 3] as const) {
    const f = await fixture("unavailable-terminal", witness);
    expect(await f.forum.submit(f.claim)).toMatchObject({ ok: true });
    if (response !== "different terminal") f.advance();
    if (response === "audit") await f.forum.audit();
    else expect(await f.answer()).toMatchObject({ ok: false, reason: "record-unavailable" });
    expect(await f.decision()).toMatchObject(
      witness === 1
        ? {
            reason: "record-unavailable",
            fault: "unsettled",
            settled: false,
            point: {
              problem: "self-attested-response-terminal",
              sequence: f.requested.seq,
              hash: f.requested.hash,
              witness: "urn:party:1",
            },
          }
        : { reason: "record-unavailable", fault: "urn:party:2", settled: true },
    );
  }
});

it("accepts a matching answer witnessed by an independent party", async () => {
  const f = await fixture("none", 3);
  expect(await f.forum.submit(f.claim)).toMatchObject({ ok: true });
  expect(await f.answer()).toMatchObject({ ok: true });
  expect(await f.decision()).toMatchObject({ reason: "evidence-missing" });
});

it("refuses conflicting requested and supplied receipts even with an independent witness", async () => {
  const f = await fixture("conflicting-terminal", 3);
  expect(await f.forum.submit(f.claim)).toMatchObject({ ok: true });
  expect(await f.answer()).toMatchObject({ ok: false, reason: "record-unavailable" });
  expect(await f.decision()).toMatchObject({
    fault: "unsettled",
    settled: false,
    point: { problem: "conflicting-witness-receipts", sequence: f.requested.seq },
  });
});

it.each([
  ["conflicting-anchor", "conflicting-witness-receipts", 0],
  ["reversed-anchor", "anchor-not-before-terminal", 1],
] as const)("AC-11 refuses a third witness's %s against an independently witnessed endpoint", async (attack, problem, offset) => {
  const f = await fixture(attack, 3);
  expect(await f.forum.submit(f.claim)).toMatchObject({ ok: true });
  const answer = await f.answer();
  expect(await f.decision()).toMatchObject({
    reason: "record-unavailable",
    fault: "unsettled",
    settled: false,
    point: { problem, sequence: f.requested.seq + offset },
  });
  expect(answer).toMatchObject({ ok: false, reason: "record-unavailable" });
});

it("runs the fee and off-gate-copy claims with signed forum decisions and preserves the honest gate refusal", async () => {
  for (const id of ["fee-dispute", "onward-leak"]) {
    const { profile, scenario } = loadCase(join(import.meta.dirname, ".."), id);
    const paths = await runScenario(profile, scenario);
    expect(
      paths.every((p) => !p.blocked && !p.disagrees),
      id,
    ).toBe(true);
    const events = required(required(paths[0]).trace).events;
    expect(
      events.some(
        (e) =>
          e.agent === "forum" &&
          e.caption.includes(id === "fee-dispute" ? "fee-not-agreed" : "observed-outside-gate"),
      ),
      id,
    ).toBe(true);
    if (id === "onward-leak")
      expect(
        events.filter(
          (e) =>
            e.agent === "owner-agent" && e.kind === "message-out" && e.packet?.kind === "invoke",
        ),
      ).toHaveLength(0);
  }
});

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("missing test fixture");
  return value;
}

it.each([
  "missing-terminal",
  "missing-answer-terminal",
])("requires whole-record terminal commitments (%s)", async (attack) => {
  const f = await fixture(attack);
  expect(await f.forum.submit(f.claim)).toMatchObject({ ok: false, reason: "record-unavailable" });
  expect(f.forum.requestFor("urn:case")).toBeFalsy();
});
