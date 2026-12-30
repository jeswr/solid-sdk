// AUTHORED-BY Codex GPT-6.2 Sol
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { mkdtempSync, rmSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { expect, it, vi } from "vitest";
import { digestOf } from "../src/core/canonical.js";
import { verifyCoreRecord } from "../src/engine/core-record.js";
import { signMandate } from "../src/mechanisms/mandate.js";
import { buildRecordPolicy, recordPeriods } from "../src/mechanisms/record-policy.js";
import { signPrincipalInstruction, signStatement, TYP } from "../src/mechanisms/statements.js";
import { wireDigest } from "../src/runtime/transmission.js";
import {
  FileLedger,
  keptPoint,
  MemoryLedger,
  prefixCheckpoint,
  verifyLedgerAtHead,
} from "../src/store/ledger.js";
import { decodeCompactPayload } from "../src/wire/inspect.js";
import { APPLY, ASK, statusFixture } from "./helpers/mandate-status.js";
import { controlsFixture, required } from "./helpers/runtime-controls.js";

const policy = { period: "P30D" };
const day = 86_400_000;

function decisions(ledger: MemoryLedger) {
  return ledger
    .entries()
    .map(({ record }) => record)
    .filter((row) => row.type === "gate-decision" && row.gate === "outbound-gate");
}

it("a bounded wait at the last write rechecks status and gives back the release once", async () => {
  const f = await statusFixture();
  let writes = 0;
  const sam = await f.make("sam", {
    trackHandOff: true,
    gates: {
      recordMirror: {
        maxWaitMs: 60_000,
        flush: async () => ++writes !== 2,
        recover: async () => {
          f.advance(1);
          f.places.sam = () => f.answer("sam", { withdrawn: true });
        },
      },
    },
  });
  const result = await f.propose(sam);
  expect(result).toMatchObject({ reason: "mandate-withdrawn", outbound: [] });
  expect(await sam.checkedOutbound()).toEqual([]);
  const { ledger } = f.agents.sam;
  expect(decisions(ledger)).toMatchObject([
    { outcome: "stop", reason: "mandate-withdrawn", rule: "AU-7a" },
  ]);
  const rows = ledger.entries().map(({ record }) => record);
  expect(rows.filter((r) => r.type === "record-wait")).toHaveLength(1);
  expect(rows.filter((r) => r.type === "message-release-aborted")).toHaveLength(1);
  expect(rows.filter((r) => r.type === "activity" && r.status === "started")).toEqual([]);
});

it("a stop interrupts the lookup and decides the waiting step", async () => {
  const f = await statusFixture();
  const sam = await f.make("sam");
  const instruction = await signPrincipalInstruction(f.cast.get("sam").ownerKey, {
    type: "PrincipalInstruction",
    action: "stop",
    sequence: 1,
    issuer: f.people.sam.party,
    actor: f.people.sam.actor,
    issuedAt: f.now().toISOString(),
    validUntil: new Date(f.now().getTime() + day).toISOString(),
  });
  let ready = () => {};
  const started = new Promise<void>((resolve) => {
    ready = resolve;
  });
  f.places.sam = () => {
    ready();
    return new Promise(() => {});
  };
  const sending = f.propose(sam);
  await started;
  const stopping = sam.stop(instruction);
  expect(await sending).toMatchObject({ outbound: [], reason: "stopped-by-principal" });
  await stopping;
  expect(decisions(f.agents.sam.ledger)).toMatchObject([
    { outcome: "stop", reason: "stopped-by-principal" },
  ]);
  expect(sam.principalControl().stopped).toBe(true);
  expect(
    verifyCoreRecord(f.agents.sam.ledger.entries(), f.agents.sam.ledger.head()).findings,
  ).not.toContainEqual(expect.objectContaining({ problem: "subject-placeholder" }));
}, 2000);

it("a refused repeat keeps its status rule and has one decision of its own", async () => {
  const f = await statusFixture();
  const sam = await f.make("sam");
  const bank = await f.make("bank");
  const message = required((await f.question(sam)).outbound[0]);
  await bank.receive(message.wire);
  const { ledger } = f.agents.bank;
  const before = decisions(ledger).length;
  f.places.sam = async () => undefined;
  expect(await bank.receive(message.wire)).toMatchObject({ reason: "lookup-failed", outbound: [] });
  expect(decisions(ledger).slice(before)).toMatchObject([
    { outcome: "stop", reason: "lookup-failed", rule: "AU-7a" },
  ]);
});

it("a provider retry keeps the withdrawal reason and never calls the provider", async () => {
  const f = await statusFixture();
  const sam = await f.make("sam");
  const message = required((await f.propose(sam)).outbound[0]);
  const request = {
    messageId: message.id,
    wireDigest: wireDigest(message.wire),
    binding: "test",
    externalId: "urn:test:1",
  };
  const send = vi.fn(async () => ({ outcome: "rejected" as const, detail: "unavailable" }));
  await sam.transmit(request, { send });
  f.places.sam = () => f.answer("sam", { withdrawn: true });
  expect(await sam.transmit(request, { send })).toMatchObject({
    status: "refused",
    reason: "mandate-withdrawn",
  });
  expect(send).toHaveBeenCalledOnce();
  expect(decisions(f.agents.sam.ledger).at(-1)).toMatchObject({ outcome: "stop", rule: "AU-7a" });
});

it("a resumed action cannot use a status from before the hold", async () => {
  const f = await statusFixture({ held: true });
  const sam = await f.make("sam");
  const bank = await f.make("bank", { recordPolicy: policy });
  const held = await bank.receive(required((await f.propose(sam)).outbound[0]).wire);
  const pending = required(held.pendingApproval);
  const approval = await f.cast.approval("bank", pending.actionDigest, required(held.conversation));
  f.places.sam = async () => undefined;
  const { ledger } = f.agents.bank;
  const before = decisions(ledger).length;
  const resumed = await bank.submitApproval(approval);
  expect(resumed).toMatchObject({
    disposition: "rejected",
    reason: "lookup-failed",
    outbound: [],
  });
  expect(
    decisions(ledger)
      .slice(before)
      .filter(({ outcome }) => outcome === "stop"),
  ).toMatchObject([{ reason: "lookup-failed", rule: "AU-7a" }]);
  expect(
    ledger.entries().find(({ record }) => record.type === "approval")?.record.conversation,
  ).toBe(held.conversation);
});

it("the queued message and both rows of its result name their conversation", async () => {
  const f = await statusFixture();
  const sam = await f.make("sam", { recordPolicy: policy });
  const message = required((await f.propose(sam)).outbound[0]);
  const { ledger } = f.agents.sam;
  const rows = ledger.entries().map(({ record }) => record);
  expect(rows.filter((r) => r.type === "activity" || r.type === "outcome")).toMatchObject([
    { type: "activity", status: "started", conversation: message.message.conversation },
    { type: "outcome", conclusion: "queued", conversation: message.message.conversation },
  ]);
  expect(recordPeriods(ledger.entries(), undefined).filter(({ unnamed }) => unnamed)).toEqual([]);
});

it("a verified kept point leaves a missing predecessor undecided but a missing result still fails", () => {
  const ledger = new MemoryLedger({ segmentMaxEntries: 1 });
  ledger.keepByPolicy(buildRecordPolicy(policy));
  const at = "2026-11-13T09:00:00.000Z";
  const subject = {
    messageId: "urn:message:one",
    messageDigest: "sha-256:one",
    digestBasis: "message-object",
    check: "evidence",
    reason: "evidence-complete",
    rule: "CORE-OUT-9",
    configuration: "urn:configuration:one",
  };
  ledger.append({ type: "gate-decision", ...subject, outcome: "go" }, at);
  ledger.append(
    {
      type: "activity",
      ...subject,
      id: subject.messageId,
      activityType: "message-release",
      status: "started",
    },
    at,
  );
  ledger.append(
    { type: "outcome", ...subject, activity: subject.messageId, conclusion: "queued" },
    at,
  );
  const removal = required(ledger.prepareRemoval("2027-01-13T09:00:00.000Z"));
  removal.remove();
  const rows = ledger.entries();
  expect(keptPoint(rows)?.point).toEqual(removal.through);
  const report = verifyCoreRecord(rows, ledger.head());
  expect(report.clauses["CORE-R-3"]).toBe("holds");
  expect(report.clauses["CORE-E-4"]).toBe("cannot-be-judged");
  expect(report.findings).toEqual([]);
  const head = ledger.head();
  ledger.append({ type: "gate-decision", ...subject, outcome: "go" }, at);
  expect(verifyCoreRecord(ledger.entries(), ledger.head()).findings).toContainEqual(
    expect.objectContaining({ problem: "result-missing" }),
  );
  ledger.takeBack(head);
  expect(verifyLedgerAtHead(ledger.entries(), head).ok).toBe(true);
});

it("a higher version takes over a conversation, and its withdrawal ends the next release", async () => {
  const f = await statusFixture();
  const sam = await f.make("sam");
  const bank = await f.make("bank");
  const opened = await f.propose(sam);
  const accepted = await bank.receive(required(opened.outbound[0]).wire);
  await sam.receive(required(accepted.outbound[0]).wire);
  const { ownerKey } = f.cast.get("sam");
  const old = f.mandates.sam.mandate;
  const mandate = {
    ...old,
    id: "urn:mandate:replacement",
    version: old.version + 1,
    statusPlace: "https://sam.example/new",
  };
  const jws = await signMandate(ownerKey, mandate);
  const rep = await signStatement(ownerKey, TYP.representation, {
    ...decodeCompactPayload(f.mandates.sam.rep),
    id: "urn:representation:replacement",
    operations: [APPLY.id, ASK.id],
    mandate: jws,
  });
  const replacement = await f.make("sam", { mandateJws: jws, representationJws: rep });
  expect(replacement.mandateStatus().loaded).toBe(true);
  f.places.sam = (_, place) =>
    place.endsWith("/new")
      ? f.answer("sam", { mandate: digestOf(mandate) })
      : f.answer("sam", { withdrawn: true });
  const ask = () =>
    replacement.invokeUnderAgreement({
      conversation: required(accepted.conversation),
      operation: ASK,
      input: {},
      purpose: "urn:purpose:application",
    });
  const asked = await ask();
  expect(
    (await bank.receive(required(asked.outbound[0]).wire)).outbound.map(({ kind }) => kind),
  ).toEqual(["deliver"]);
  f.places.sam = () => f.answer("sam", { mandate: digestOf(mandate), withdrawn: true });
  expect(await ask()).toMatchObject({ reason: "mandate-withdrawn", outbound: [] });
});

it("a status change after a slow final write ends the staged message with its own rule", async () => {
  const f = await statusFixture();
  let writes = 0;
  const sam = await f.make("sam", {
    trackHandOff: true,
    gates: {
      recordMirror: {
        flush: async () => {
          if (++writes === 2) f.advance(61_000);
          return true;
        },
      },
    },
  });
  const refused = await f.propose(sam);
  expect(refused).toMatchObject({ reason: "lookup-failed", outbound: [] });
  expect(Object.values(f.agents.sam.store.load().conversations)).toMatchObject([
    { phase: "refused" },
  ]);
  const { ledger } = f.agents.sam;
  expect(decisions(ledger)).toMatchObject([
    { outcome: "stop", reason: "lookup-failed", rule: "AU-7a" },
  ]);
  expect(
    ledger.entries().filter(({ record }) => record.type === "message-release-aborted"),
  ).toHaveLength(1);
  expect(await sam.checkedOutbound()).toEqual([]);
});

it("a retry after a crash asks again and keeps a refused effect's result once", async () => {
  const f = await statusFixture({
    performs: () => {},
    firstEffect: () => ({ conclusion: "uncertain", reason: "unknown" }),
  });
  const sam = await f.make("sam");
  const bank = await f.make("bank", { recordPolicy: policy });
  await bank.receive(required((await f.propose(sam)).outbound[0]).wire);
  await bank.checkpoint();
  const { ledger } = f.agents.bank;
  const before = decisions(ledger).length;
  f.places.sam = () => f.answer("sam", { withdrawn: true });
  const reopened = await f.make("bank");
  await reopened.recover();
  await reopened.recover();
  expect(f.executed).toHaveLength(1);
  expect(decisions(ledger).slice(before)).toMatchObject([
    { outcome: "stop", rule: "AU-7a", reason: "mandate-withdrawn" },
  ]);
  const results = ledger
    .entries()
    .filter(({ record }) => record.type === "outcome" && record.conclusion === "not-executed");
  expect(results).toHaveLength(1);
  expect(results[0]?.record.conversation).toBeDefined();
});

it("a file ledger settles a failed write before planning removal from a kept point", async () => {
  const directory = mkdtempSync(join(import.meta.dirname, ".kept-"));
  try {
    const f = await controlsFixture();
    const path = join(directory, "record");
    const ledger = new FileLedger(path, { segmentMaxEntries: 2 });
    const runtime = await f.make({ ledger, recordPolicy: policy });
    await f.start(runtime);
    f.advance(31 * day);
    await runtime.removeExpiredRecord();
    const point = required(keptPoint(ledger.entries()));
    const head = ledger.head();
    ledger.append({ type: "recovery" }, f.now().toISOString());
    const retry = vi.spyOn(ledger, "recoverUncommittedSuffix").mockImplementationOnce(() => {
      throw new Error("power lost");
    });
    expect(() => ledger.takeBack(head)).toThrow("power lost");
    retry.mockRestore();
    expect(ledger.prepareRemoval(f.now().toISOString())).toBeUndefined();
    const retained = new FileLedger(path);
    expect(keptPoint(retained.entries())).toEqual(point);
    expect(verifyLedgerAtHead(retained.entries(), head).ok).toBe(true);
    expect(retained.entries().some(({ record }) => record.type === "recovery")).toBe(false);
    const reopened = await f.make({ ledger: retained });
    await reopened.recover();
    expect(verifyCoreRecord(retained.entries(), retained.head()).clauses["CORE-R-3"]).toBe("holds");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

it("recovery after pruning leaves a closed conversation's deadline intact", async () => {
  const f = await controlsFixture();
  const ledger = new MemoryLedger({ segmentMaxEntries: 1 });
  const runtime = await f.make({ ledger, recordPolicy: policy });
  await f.start(runtime);
  f.advance(31 * day);
  await runtime.removeExpiredRecord();
  expect(keptPoint(ledger.entries())).toBeDefined();

  await runtime.receive(await f.signed(1));
  await runtime.closeConversation(f.message(1).conversation, "Finished.");
  const deadline = f.now().getTime() + 30 * day;
  f.advance(day);
  await runtime.receive(await f.signed(2));
  const saved = f.store.load();
  const id = f.message(2).id;
  saved.seen[id] = { ...required(saved.seen[id]), disposition: "processing" };
  f.store.save(saved);
  const reopened = await f.make({ ledger });
  await reopened.recover();
  const entries = ledger.entries();
  const closed = entries.findIndex(({ record }) => record.type === "closed-locally");
  const recovery = entries.findIndex(({ record }) => record.type === "recovery");
  expect(required(entries[recovery]).record).not.toHaveProperty("conversation");
  const periods = recordPeriods(entries, undefined, {
    checkpoint: required(prefixCheckpoint(entries)),
  });
  expect(required(periods[closed]).ends).toBe(deadline);
  expect(required(periods[recovery]).unnamed).toBeUndefined();
});

it("finds an action after a stop written on a ledger with a kept point", () => {
  const ledger = new MemoryLedger({ segmentMaxEntries: 1 });
  ledger.keepByPolicy(buildRecordPolicy(policy));
  ledger.append(
    { type: "message-in", id: "old", digest: "sha-256:old" },
    "2026-11-13T09:00:00.000Z",
  );
  ledger.append(
    { type: "message-in", id: "old2", digest: "sha-256:old2" },
    "2027-01-12T09:00:00.000Z",
  );
  required(ledger.prepareRemoval("2027-01-13T09:00:00.000Z")).remove();
  const at = "2027-01-14T09:00:00.000Z";
  const subject = {
    messageId: "urn:m",
    messageDigest: "sha-256:m",
    digestBasis: "message-object",
    check: "evidence",
    rule: "CORE-OUT-9",
    configuration: "urn:c",
  };
  ledger.append(
    {
      type: "gate-decision",
      gate: "outbound-gate",
      run: 50,
      ...subject,
      outcome: "stop",
      reason: "mandate-withdrawn",
    },
    at,
  );
  const action = ledger.append(
    {
      type: "activity",
      ...subject,
      id: "urn:m",
      activityType: "message-release",
      status: "started",
      reason: "x",
    },
    at,
  );
  ledger.append(
    { type: "outcome", ...subject, activity: "urn:m", conclusion: "queued", reason: "x" },
    at,
  );
  const report = verifyCoreRecord(ledger.entries(), ledger.head());
  expect(report.findings).toMatchObject([{ seq: action.seq, problem: "decision-missing" }]);
  expect(report.unjudged).toHaveLength(4);
});

it("undoes the offer and purpose of a proposal when the final mirror fails, and sends it later", async () => {
  const f = await statusFixture();
  let writes = 0;
  const sam = await f.make("sam", {
    gates: { recordMirror: { flush: async () => ++writes !== 2 } },
  });
  expect(await f.propose(sam)).toMatchObject({ reason: "record-unavailable", outbound: [] });
  const { domain, conversations } = f.agents.sam.store.load();
  const [conv] = Object.values(conversations);
  expect(required(conv).phase).toBe("open");
  expect(Object.keys(domain).filter((key) => key.startsWith("_offer:"))).toEqual([]);
  expect(domain[`_purpose:${required(conv).id}`]).toBeUndefined();
  expect((await f.propose(sam)).outbound).toMatchObject([{ kind: "propose" }]);
});
