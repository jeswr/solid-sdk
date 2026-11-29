// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-10)
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { mkdtempSync, rmSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { tmpdir } from "os";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { expect, it, vi } from "vitest";
import { digestOf } from "../src/core/canonical.js";
import { DEFAULT_LIMITS } from "../src/core/limits.js";
import { verifyCompact } from "../src/mechanisms/jws.js";
import { solidOdrlEngine } from "../src/mechanisms/policy-engine.js";
import { TYP } from "../src/mechanisms/statements.js";
import { CONFIG_ED25519 } from "../src/profile/configurations.js";
import { operationKey } from "../src/runtime/operations.js";
import { FileLedger, verifyLedger } from "../src/store/ledger.js";
import { controlsFixture, operation, required, sender } from "./helpers/runtime-controls.js";

it("signs one statement in force and updates it when a handler is installed", async () => {
  const f = await controlsFixture();
  const effect = { id: "urn:test:effect", execute: vi.fn(), reconcile: vi.fn() };
  const runtime = await f.make({ effects: [effect] });
  const initial = required(
    f.ledger.entries().find(({ record }) => record.type === "implementation-statement"),
  );
  const checked = await verifyCompact(String(initial.record.jws), {
    typ: TYP.implementation,
    allowedAlgs: ["EdDSA"],
    limits: DEFAULT_LIMITS,
    resolve: (kid) =>
      kid === f.receiver.actorKey.kid
        ? { ...f.receiver.actorKey, subject: f.receiver.identity.actor }
        : undefined,
  });
  expect(checked.outcome).toBe("valid");
  if (checked.outcome !== "valid") throw Error("Expected a verified statement");
  expect(checked.payload).toMatchObject({
    id: initial.record.id,
    issuer: f.receiver.identity.actor,
    core: { kind: "scripted" },
    tools: { operations: [operationKey(operation)], effects: [effect.id] },
    description: runtime.description(),
  });
  const initialDigest = digestOf(checked.payload);
  expect(initial.statement).toBe(initialDigest);
  expect((await f.start(runtime)).outbound).toHaveLength(1);
  const before = f.ledger.entries().length;
  const additional = { ...f.handler, description: { ...f.handler.description, version: "0.2" } };
  await runtime.installHandler(additional);
  const updated = required(f.ledger.entries()[before]);
  expect(updated.record.type).toBe("implementation-statement");
  expect(updated.record.digest).not.toBe(initialDigest);
  expect(runtime.description().operations).toContainEqual(additional.description);
  const wire = f.message(1);
  wire.body.operation = { ...operation, version: "0.2" };
  const { craftSigned } = await import("../src/scenarios/common.js");
  expect((await runtime.receive(await craftSigned(f.peer, wire))).outbound).toHaveLength(1);
  expect(f.onInvoke).toHaveBeenCalledOnce();
  expect(
    f.ledger
      .entries()
      .slice(0, before)
      .every((entry) => entry.statement === initialDigest),
  ).toBe(true);
  expect(
    f.ledger
      .entries()
      .slice(before)
      .every((entry) => entry.statement === updated.record.digest),
  ).toBe(true);
  expect(verifyLedger(f.ledger.entries()).ok).toBe(true);
});

it("stops an unlisted operation and an unlisted effect before consulting mandate rules", async () => {
  const f = await controlsFixture();
  const runtime = await f.make();
  const mandate = vi.spyOn(runtime as unknown as { mandateDecision(): void }, "mandateDecision");
  expect(
    await runtime.startInvocation({
      peer: sender,
      operation: { ...operation, version: "0.2" },
      input: {},
      basis: { kind: "public" },
      models: [],
      configuration: CONFIG_ED25519,
      discover: false,
    }),
  ).toMatchObject({ reason: "unsupported-operation", outbound: [] });
  const taskId = "urn:test:task";
  const result = await runtime.runTask({
    taskId,
    kind: "example",
    plan: {
      adapter: "urn:test:unknown-effect",
      key: "urn:test:effect",
      params: {},
      intent: {
        action: "use",
        operation: operation.id,
        target: operation.id,
        conversation: taskId,
        parameters: {},
      },
      activityType: "example",
    },
  });
  expect(result.decisions).toContainEqual(
    expect.objectContaining({ outcome: "deny", reason: "unsupported-operation" }),
  );
  expect(mandate).not.toHaveBeenCalled();
  expect(
    f.ledger
      .entries()
      .filter(
        ({ record }) =>
          record.type === "gate-decision" && record.reason === "unsupported-operation",
      ),
  ).toHaveLength(2);
  expect((await f.start(runtime)).outbound).toHaveLength(1);
});

it("reports live policy availability without rewriting the signed statement", async () => {
  const f = await controlsFixture();
  let available = true;
  const runtime = await f.make({
    policyEngine: {
      ...solidOdrlEngine,
      availability: () =>
        available ? { status: "ready" } : { status: "unavailable", reason: "fixture unavailable" },
    },
  });
  const digest = runtime.implementationStatementDigest;
  expect(runtime.description().policyModule?.status).toBe("ready");
  available = false;
  expect(runtime.description().policyModule).toMatchObject({ status: "unavailable" });
  expect(runtime.description().policyModule).not.toHaveProperty("reason");
  expect(runtime.implementationStatementDigest).toBe(digest);
});

it("keeps the operation and version boundaries distinct in tool identifiers", () => {
  const original = { id: "urn:test:tool@label", version: "0.1" };
  const other = { id: "urn:test:tool", version: "label@0.1" };
  expect(operationKey(original)).not.toBe(operationKey(other));
  expect(operationKey(other)).not.toBe(operationKey({ ...other, version: "label%400.1" }));
});

it.each([
  false,
  true,
])("reopens and extends a pre-statement file ledger (range commitments %s)", async (committed) => {
  const dir = mkdtempSync(join(tmpdir(), "awp-statement-"));
  try {
    const path = join(dir, "record");
    const old = new FileLedger(path);
    if (committed) old.enableRangeCommitments();
    const f = await controlsFixture();
    const at = f.now().toISOString();
    const oldEntry = old.append({ type: "legacy" }, at);
    const payload = committed
      ? { recordDigest: digestOf(oldEntry.record) }
      : { record: oldEntry.record };
    expect(oldEntry.hash).toBe(
      digestOf({ seq: oldEntry.seq, at, prev: oldEntry.prev, ...payload }),
    );
    const snapshot = f.store.load();
    snapshot.ledgerAuditHead = old.head();
    f.store.save(snapshot);
    const ledger = new FileLedger(path);
    expect(verifyLedger(ledger.entries()).ok).toBe(true);
    await f.make({ ledger });
    const entries = new FileLedger(path).entries();
    expect(entries[0]).toEqual(oldEntry);
    const entry = required(entries[1]);
    expect(entry).toMatchObject({ sealVersion: 2, statement: entry.record.digest });
    expect(verifyLedger(entries).ok).toBe(true);
    const reopened = new FileLedger(path);
    expect(reopened.append({ type: "host-note" }, at).statement).toBe(entry.statement);
    expect(verifyLedger(reopened.entries()).ok).toBe(true);
    expect(
      verifyLedger([oldEntry, { ...entry, statement: digestOf("other") }, ...entries.slice(2)]).ok,
    ).toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
