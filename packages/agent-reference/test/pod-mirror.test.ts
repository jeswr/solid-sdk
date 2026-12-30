// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-80j)

import { readContainerMembers } from "@jeswr/ldp-container";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import fs, { fstatSync, mkdtempSync, rmSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { syncBuiltinESMExports } from "module";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { tmpdir } from "os";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { expect, it, vi } from "vitest";
import { DEFAULT_LIMITS } from "../src/core/limits.js";
import { confinementDifferences } from "../src/engine/confinement.js";
import { gateRunProblems } from "../src/engine/gate-runs.js";
import { loadCase } from "../src/engine/load.js";
import { runScenario } from "../src/engine/run.js";
import { verifyCompact } from "../src/mechanisms/jws.js";
import { copyData } from "../src/model/copy.js";
import { testKey } from "../src/reference/keys.js";
import { PodRecordMirror } from "../src/standins/pod-mirror.js";
import { FictionalSolidStorage } from "../src/standins/storage.js";
import {
  FileLedger,
  type LedgerEntry,
  type LedgerRecord,
  MemoryLedger,
} from "../src/store/ledger.js";
import { FileStateStore, SnapshotNotSyncedError } from "../src/store/state.js";
import { recordWait } from "../src/trace/types.js";
import { controlsFixture, operation, required, sender } from "./helpers/runtime-controls.js";

it("Sam reads exact signed entries independently; changed stored copies cannot silently verify", async () => {
  const [provider, actor, principal] = await Promise.all([
    testKey("mirror-provider"),
    testKey("mirror-agent"),
    testKey("mirror-principal"),
  ]);
  const storage = new FictionalSolidStorage(
    "https://mirror-provider.example",
    "https://mirror-provider.example/#org",
    provider,
    () => "2026-11-14T00:00:00Z",
  );
  const ledger = new MemoryLedger();
  ledger.append({ type: "decision", verdict: "permitted" }, "2026-11-14T00:00:00Z");
  const mirror = new PodRecordMirror(
    storage,
    "https://operator.example/agent",
    "https://sam.example/#me",
    actor,
    principal,
    () => ledger,
  );
  await mirror.setup();
  storage.available = false;
  expect(await mirror.flush()).toBe(false);
  expect(mirror.count).toBe(0);
  storage.available = true;
  expect(await mirror.flush()).toBe(true);
  expect(mirror.count).toBe(1);
  const body = await (await mirror.principalRead(1)).text();
  const checked = await verifyCompact(body, {
    typ: "awp-pod-record-entry+jws",
    allowedAlgs: ["EdDSA"],
    limits: DEFAULT_LIMITS,
    resolve: (kid) => (kid === actor.kid ? actor : undefined),
  });
  expect(checked.outcome).toBe("valid");
  if (checked.outcome === "valid") expect(checked.payload).toEqual(ledger.entries()[0]);
  expect((await storage.client()(`${mirror.root}00000001`)).status).toBe(401);
  storage.alterAtRest(`${mirror.root}00000001`, () => "altered");
  // A fresh mirror detects a conflicting existing copy rather than overwriting it.
  const restarting = new PodRecordMirror(
    storage,
    mirror.actor,
    mirror.principal,
    actor,
    principal,
    () => ledger,
  );
  expect(await restarting.flush()).toBe(false);
  const listing = await readContainerMembers(
    storage.client(mirror.principal, principal),
    mirror.root,
    { scope: `${storage.origin}/` },
  );
  expect(listing).toHaveLength(1);
});
it("serializes simultaneous flushes so each ledger entry advances the cursor exactly once", async () => {
  const [provider, actor, principal] = await Promise.all([
    testKey("concurrent-mirror-provider"),
    testKey("concurrent-mirror-agent"),
    testKey("concurrent-mirror-principal"),
  ]);
  const storage = new FictionalSolidStorage(
    "https://concurrent-mirror.example",
    "https://concurrent-mirror.example/#provider",
    provider,
    () => "2026-11-14T00:00:00Z",
  );
  const ledger = new MemoryLedger();
  const mirror = new PodRecordMirror(
    storage,
    "https://operator.example/agent",
    "https://sam.example/#me",
    actor,
    principal,
    () => ledger,
  );
  await mirror.setup();
  ledger.append({ type: "decision" }, "2026-11-14T00:00:00Z");
  ledger.append({ type: "release" }, "2026-11-14T00:00:00Z");
  expect(await Promise.all([mirror.flush(), mirror.flush(), mirror.flush()])).toEqual([
    true,
    true,
    true,
  ]);
  expect(mirror.count).toBe(2);
  ledger.append({ type: "next-action" }, "2026-11-14T00:00:01Z");
  expect(await mirror.flush()).toBe(true);
  expect(mirror.count).toBe(3);
  const third = await mirror.principalRead(3);
  expect(third.status).toBe(200);
  const checked = await verifyCompact(await third.text(), {
    typ: "awp-pod-record-entry+jws",
    allowedAlgs: ["EdDSA"],
    limits: DEFAULT_LIMITS,
    resolve: (kid) => (kid === actor.kid ? actor : undefined),
  });
  expect(checked.outcome).toBe("valid");
  if (checked.outcome === "valid") expect(checked.payload).toEqual(ledger.entries()[2]);
});

it("rolls back the staged message before a retry and restart", async () => {
  const f = await controlsFixture();
  let fail = true;
  const gates = {
    recordMirror: {
      flush: async () => {
        if (
          fail &&
          f.ledger.entries().some(({ record }) => record.type === "message-release-intended")
        ) {
          fail = false;
          return false;
        }
        return true;
      },
    },
  };
  const options = {
    gates,
    handlers: [{ ...f.handler, onInvoke: () => ({ type: "none" as const }) }],
  };
  const runtime = await f.make(options);
  const { id: ref, conversation } = f.message(1);
  expect(await runtime.receive(await f.signed(1))).toMatchObject({ admitted: true });
  const before = required(f.store.load().conversations[conversation]);
  const send = () =>
    runtime.sendMessage(conversation, {
      kind: "deliver",
      body: { ref, operation, output: {}, basis: { kind: "invocation", invocation: ref } },
    });
  expect(await send()).toMatchObject({ reason: "record-unavailable", outbound: [] });
  expect(copyData(runtime.conversation(conversation))).toEqual(before);
  expect(f.store.load().conversations[conversation]).toEqual(before);
  expect(f.store.load().outbox).toEqual({});
  const sent = required((await send()).outbound[0]);
  const live = copyData(runtime.conversation(sent.conversation));
  expect(live?.requests?.[ref]?.delivered).toBe(true);
  runtime.close();
  const reopened = await f.make(options);
  expect(reopened.conversation(sent.conversation)).toEqual(live);
  expect(Object.keys(f.store.load().outbox)).toEqual([sent.id]);
  reopened.close();
});

it("stops appending rows when the mirror checkpoint cannot be synced", async () => {
  const f = await controlsFixture();
  const dir = mkdtempSync(join(tmpdir(), "record-mirror-checkpoint-"));
  const store = new FileStateStore(join(dir, "state"));
  const ledger = new FileLedger(join(dir, "ledger"));
  const flush = vi.fn(async () => true);
  const recover = vi.fn(async () => {});
  const runtime = await f.make({
    store,
    ledger,
    gates: { recordMirror: { flush, recover, maxWaitMs: 5000 } },
  });
  const cause = new Error("Directory sync failed");
  const fsync = fs.fsyncSync;
  let failure: unknown;
  try {
    const save = store.save.bind(store);
    using saving = vi.spyOn(store, "save").mockImplementationOnce((state) => {
      const sync = vi.spyOn(fs, "fsyncSync").mockImplementation((fd) => {
        if (fstatSync(fd).isDirectory()) throw cause;
        fsync(fd);
      });
      syncBuiltinESMExports();
      try {
        save(state);
      } catch (error) {
        failure = error;
        throw error;
      } finally {
        sync.mockRestore();
        syncBuiltinESMExports();
      }
    });
    const result = await f.start(runtime).catch((error: unknown) => error);
    const head = store.load().ledgerAuditHead;
    expect(failure).toBeInstanceOf(SnapshotNotSyncedError);
    expect.soft(result).toBe(failure);
    expect.soft(ledger.head()).toEqual(head);
    expect.soft(flush).not.toHaveBeenCalled();
    expect.soft(recover).not.toHaveBeenCalled();
    expect
      .soft(() => runtime.recordBindingEvent({ type: "observation", binding: "test" }))
      .toThrow(SnapshotNotSyncedError);
    expect.soft(ledger.head()).toEqual(head);
  } finally {
    runtime.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it.each([
  201, 412,
])("stops a running mirror flush after the first PUT returns %s", async (status) => {
  const f = await controlsFixture();
  const key = await testKey("interrupted-mirror");
  const storage = new FictionalSolidStorage(
    "https://mirror.example",
    "https://mirror.example/#provider",
    key,
    () => "2026-11-13T09:00:00Z",
  );
  const mirror = new PodRecordMirror(storage, sender.actor, sender.party, key, key, () => f.ledger);
  const runtime = await f.make({ gates: { recordMirror: { flush: mirror.flush.bind(mirror) } } });
  const failure = new SnapshotNotSyncedError(new Error("Directory sync failed"));
  const save = f.store.save.bind(f.store);
  const request = vi.fn(async () => {
    using _saving = vi.spyOn(f.store, "save").mockImplementationOnce((state) => {
      save(state);
      throw failure;
    });
    await expect(runtime.checkpoint()).rejects.toBe(failure);
    return new Response(null, { status });
  });
  using _client = vi.spyOn(storage, "client").mockReturnValue(request);
  try {
    for (const type of ["first", "second"]) runtime.recordBindingEvent({ type, binding: "test" });
    expect(await required(runtime["options"].gates?.recordMirror).flush()).toBe(false);
    expect(request).toHaveBeenCalledOnce();
    expect(request.mock.calls[0]).toEqual([
      expect.any(String),
      expect.objectContaining({ method: "PUT" }),
    ]);
  } finally {
    runtime.close();
  }
});

it.each([
  false,
  true,
])("commits the outbox and release record together when the final mirror check returns %s", async (available) => {
  const f = await controlsFixture();
  const dir = mkdtempSync(join(tmpdir(), "record-mirror-release-"));
  const statePath = join(dir, "state.nq");
  const ledgerPath = join(dir, "record.nq");
  let store = new FileStateStore(statePath);
  let ledger = new FileLedger(ledgerPath);
  const flushed: LedgerRecord[][] = [];
  const flush = vi.fn(async () => {
    flushed.push(ledger.entries().map(({ record }) => record));
    return flushed.length === 1 || available;
  });
  const gates = { recordMirror: { flush }, sink: f.trace.sink("receiver") };
  let runtime = await f.make({ store, ledger, gates });
  try {
    const outboxAtAppend: string[][] = [];
    const append = ledger.append.bind(ledger);
    vi.spyOn(ledger, "append").mockImplementation((record, ...args) => {
      if (record.type === "message-out")
        outboxAtAppend.push(runtime.undeliveredOutbound().map(({ id }) => id));
      return append(record, ...args);
    });
    const step = await f.start(runtime);
    if (available) {
      expect(step).toMatchObject({ disposition: "local", outbound: [{ id: expect.any(String) }] });
    } else {
      expect(step).toMatchObject({
        disposition: "rejected",
        reason: "record-unavailable",
        outbound: [],
      });
    }
    const ids = step.outbound.map(({ id }) => id);
    expect(flush).toHaveBeenCalledTimes(2);
    // The accountability check passes with the decision, so a write that fails leaves no pass
    // (CORE-OUT-9a).
    const passes = (records: readonly LedgerRecord[] = []) =>
      records.filter(
        (record) =>
          record.type === "gate-check" &&
          (record as { check?: string }).check === "evidence" &&
          (record as { verdict?: string }).verdict === "pass",
      ).length;
    expect(passes(flushed[1])).toBe(0);
    expect(passes(ledger.entries().map(({ record }) => record))).toBe(available ? 1 : 0);
    expect.soft(flushed[1]?.some(({ type }) => type === "message-out")).toBe(false);
    expect
      .soft(flushed[1])
      .toContainEqual(
        expect.objectContaining({ type: "message-release-intended", digest: expect.any(String) }),
      );
    // Nothing can send the message before its go and delivery are recorded.
    expect.soft(outboxAtAppend).toEqual(available ? [[]] : []);
    expect.soft(runtime.undeliveredOutbound().map(({ id }) => id)).toEqual(ids);
    expect
      .soft(
        f.trace
          .events()
          .filter(({ kind }) => kind === "message-out")
          .map(({ messageId }) => messageId),
      )
      .toEqual(ids);
    const assertSavedRelease = () => {
      const state = store.load();
      expect.soft(Object.keys(state.outbox)).toEqual(ids);
      expect
        .soft(
          ledger
            .entries()
            .flatMap(({ record }) => (record.type === "message-out" ? [record.id] : [])),
        )
        .toEqual(ids);
      expect(state.ledgerAuditHead).toEqual(ledger.head());
    };
    assertSavedRelease();
    runtime.close();
    store = new FileStateStore(statePath);
    ledger = new FileLedger(ledgerPath);
    runtime = await f.make({ store, ledger, gates });
    assertSavedRelease();
    expect(runtime.undeliveredOutbound().map(({ id }) => id)).toEqual(ids);
  } finally {
    runtime.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it.each([
  "mirror refusal",
  "ledger failure",
] as const)("leaves no in-memory release after %s", async (failure) => {
  const f = await controlsFixture();
  const flush = vi.fn(async () => failure !== "mirror refusal").mockResolvedValueOnce(true);
  const runtime = await f.make({ gates: { recordMirror: { flush } } });
  const append = f.ledger.append.bind(f.ledger);
  const ledgerFailure = new Error("Fictional ledger append failure");
  const outboxSizesAtAppend: number[] = [];
  vi.spyOn(f.ledger, "append").mockImplementation((record, ...args) => {
    if (record.type === "message-out") {
      outboxSizesAtAppend.push(runtime.undeliveredOutbound().length);
      if (failure === "ledger failure") throw ledgerFailure;
    }
    return append(record, ...args);
  });
  try {
    if (failure === "ledger failure") {
      await expect(f.start(runtime)).rejects.toBe(ledgerFailure);
      expect(outboxSizesAtAppend).toEqual([0]);
    } else {
      await expect(f.start(runtime)).resolves.toMatchObject({
        reason: "record-unavailable",
        outbound: [],
      });
      expect(outboxSizesAtAppend).toEqual([]);
    }
    expect(flush).toHaveBeenCalledTimes(2);
    expect(runtime.undeliveredOutbound()).toEqual([]);
    await runtime.checkpoint();
    expect(f.store.load().outbox).toEqual({});
    expect(f.ledger.entries().some(({ record }) => record.type === "message-out")).toBe(false);
  } finally {
    runtime.close();
  }
});

it("does not queue an invocation when the release decision append fails, even after retry and reopen", async () => {
  const f = await controlsFixture();
  const dir = mkdtempSync(join(tmpdir(), "record-mirror-decision-"));
  const statePath = join(dir, "state.nq");
  const ledgerPath = join(dir, "record.nq");
  const store = new FileStateStore(statePath);
  const ledger = new FileLedger(ledgerPath);
  const flush = vi.fn(async () => true);
  const gates = { recordMirror: { flush }, sink: f.trace.sink("receiver") };
  let runtime = await f.make({ store, ledger, gates });
  try {
    const append = ledger.append.bind(ledger);
    const ledgerFailure = new Error("Fictional release decision append failure");
    const fault = vi.spyOn(ledger, "append").mockImplementation((record, ...args) => {
      const row = record as LedgerEntry["record"];
      if (row.type === "gate-decision" && row.gate === "outbound-gate" && row.outcome === "go")
        throw ledgerFailure;
      return append(record, ...args);
    });
    await expect(f.start(runtime)).rejects.toBe(ledgerFailure);
    expect.soft(runtime.undeliveredOutbound().map(({ id }) => id)).toEqual([]);
    const flushesBeforeRetry = flush.mock.calls.length;
    fault.mockRestore();

    const retry = await f.start(runtime);
    expect(retry).toMatchObject({ disposition: "local", outbound: [{ kind: "invoke" }] });
    const ids = retry.outbound.map(({ id }) => id);
    expect.soft(runtime.undeliveredOutbound().map(({ id }) => id)).toEqual(ids);
    expect.soft(Object.keys(store.load().outbox)).toEqual(ids);
    expect(flush).toHaveBeenCalledTimes(flushesBeforeRetry + 2);

    runtime.close();
    runtime = await f.make({
      store: new FileStateStore(statePath),
      ledger: new FileLedger(ledgerPath),
      gates,
    });
    expect(runtime.undeliveredOutbound().map(({ id }) => id)).toEqual(ids);
  } finally {
    runtime.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it.each([
  "go",
  "message-out",
])("saves an invocation whose %s trace throws after the release is recorded", async (eventKind) => {
  const f = await controlsFixture();
  const flush = vi.fn(async () => true);
  const sink = f.trace.sink("receiver");
  const traceFailure = new Error("Fictional release trace failure");
  const runtime = await f.make({
    gates: {
      recordMirror: { flush },
      sink: {
        ...sink,
        emit(event, observation) {
          if (
            (eventKind === "go" && event.part === "outbound-gate" && event.outcome === "go") ||
            (eventKind === "message-out" && event.part === "transport" && event.kind === eventKind)
          )
            throw traceFailure;
          sink.emit(event, observation);
        },
      },
    },
  });
  try {
    await expect(f.start(runtime)).rejects.toBe(traceFailure);
    expect(flush).toHaveBeenCalledTimes(2);
    const messages = f.ledger.entries().filter(({ record }) => record.type === "message-out");
    expect(messages).toHaveLength(1);
    const ids = messages.map(({ record }) => record.id);
    expect.soft(runtime.undeliveredOutbound().map(({ id }) => id)).toEqual(ids);
    await runtime.checkpoint();
    expect(Object.keys(f.store.load().outbox)).toEqual(ids);
    expect(f.store.load().ledgerAuditHead).toEqual(f.ledger.head());
    expect(await runtime.auditRecord()).toMatchObject({ judged: 1, inside: 1, unjudged: 0 });
  } finally {
    runtime.close();
  }
});

it.each([
  "go",
  "message-out",
])("keeps discovery unjudged after a recovered invocation fails to append %s", async (rowType) => {
  const f = await controlsFixture();
  const flush = vi
    .fn(async () => true)
    .mockResolvedValueOnce(true)
    .mockResolvedValueOnce(false);
  const recover = vi.fn(async () => {});
  const runtime = await f.make({ gates: { recordMirror: { flush, recover, maxWaitMs: 60_000 } } });
  const append = f.ledger.append.bind(f.ledger);
  const ledgerFailure = new Error("Fictional release record append failure");
  const fault = vi.spyOn(f.ledger, "append").mockImplementation((record, ...args) => {
    const row = record as LedgerEntry["record"];
    if (
      (rowType === "go" &&
        row.type === "gate-decision" &&
        row.gate === "outbound-gate" &&
        row.outcome === "go") ||
      (rowType === "message-out" && row.type === rowType)
    ) {
      fault.mockRestore();
      throw ledgerFailure;
    }
    return append(record, ...args);
  });
  try {
    await expect(f.start(runtime)).rejects.toBe(ledgerFailure);
    expect(recover).toHaveBeenCalledTimes(1);
    // Two for the attempt that waited, one after the wait, and two for the new evaluation.
    expect(flush).toHaveBeenCalledTimes(5);
    expect(runtime.undeliveredOutbound()).toEqual([]);

    const discovery = await runtime.startInvocation({
      peer: sender,
      operation,
      input: {},
      basis: { kind: "public" },
      models: [],
      discover: true,
    });
    expect(discovery).toMatchObject({ outbound: [{ kind: "describe" }], decisions: [] });
    expect(runtime.undeliveredOutbound().map(({ id }) => id)).toEqual(
      discovery.outbound.map(({ id }) => id),
    );
    expect(await runtime.auditRecord()).toMatchObject({ judged: 0, unjudged: 1, released: [] });
  } finally {
    runtime.close();
  }
});

it("re-evaluates the mandate for an invocation released after the final mirror check recovers", async () => {
  const f = await controlsFixture();
  const flush = vi
    .fn(async () => true)
    .mockResolvedValueOnce(true)
    .mockResolvedValueOnce(false);
  const recover = vi.fn(async () => {});
  const runtime = await f.make({ gates: { recordMirror: { flush, recover, maxWaitMs: 60_000 } } });
  try {
    const step = await f.start(runtime);
    expect(step).toMatchObject({ disposition: "local", outbound: [{ kind: "invoke" }] });
    expect(flush).toHaveBeenCalledTimes(5);
    expect(recover).toHaveBeenCalledTimes(1);
    expect(await runtime.auditRecord()).toMatchObject({
      ok: true,
      judged: 1,
      inside: 1,
      unjudged: 0,
      outside: [],
      released: [{ actionDigest: step.decisions[0]?.actionDigest, verdict: "inside" }],
    });
  } finally {
    runtime.close();
  }
});

it.each([
  "fails",
  "throws",
] as const)("closes the outbound gate run when final mirror recovery %s", async (failure) => {
  const f = await controlsFixture();
  const flush = vi.fn(async () => false).mockResolvedValueOnce(true);
  const recover = vi.fn(async () => {
    if (failure === "throws") throw new Error("Fictional mirror recovery failure");
  });
  const runtime = await f.make({ gates: { recordMirror: { flush, recover, maxWaitMs: 60_000 } } });
  try {
    expect(await f.start(runtime)).toMatchObject({ reason: "record-unavailable", outbound: [] });
    expect(flush).toHaveBeenCalledTimes(failure === "throws" ? 2 : 3);
    expect(recover).toHaveBeenCalledTimes(1);
    expect(runtime.undeliveredOutbound()).toEqual([]);
    const rows = f.ledger.entries().map(({ record }) => record);
    expect(rows.filter(({ type }) => type === "message-out")).toEqual([]);
    expect(
      rows.filter(({ type, gate }) => type === "gate-decision" && gate === "outbound-gate"),
    ).toEqual([expect.objectContaining({ outcome: "stop", reason: "record-unavailable" })]);
    expect(await runtime.auditRecord()).toMatchObject({ judged: 0, unjudged: 0 });
  } finally {
    runtime.close();
  }
});

it("the real evidence gate holds on mirror failure, then releases after recovery with baseline confinement", async () => {
  const { profile, scenario } = loadCase(new URL("..", import.meta.url).pathname, "mortgage-main");
  const baseline = (await runScenario(profile, scenario))[0]?.trace;
  const paths = await runScenario(profile, scenario, {
    configuration: "accountability-pod-mirror",
  });
  const main = paths.find((path) => path.path === "main"),
    failure = paths.find((path) => path.path === "mirror-unreachable");
  expect(main?.blocked).toBeUndefined();
  if (!baseline || !main?.trace || !failure?.trace) throw new Error("The real paths must run");
  expect(confinementDifferences(baseline, main.trace, "accountability")).toEqual([]);
  expect(failure.disagrees).not.toBe(true);
  const { events } = failure.trace;
  const recovered = events.findIndex((event) =>
    event.caption.startsWith("The fictional independent storage provider returns"),
  );
  expect(recovered).toBeGreaterThan(-1);
  // CORE-OUT-9a: the wait has no verdict and no decision, and a new evaluation follows it.
  const wait = events.findIndex(recordWait);
  expect(wait).toBeGreaterThan(recovered);
  const { agent, gateRun } = required(events[wait]);
  const decisions = events.filter(
    (event) => event.agent === agent && event.part === "outbound-gate" && event.kind === "decision",
  );
  expect(decisions.map((event) => event.gateRun)).not.toContain(gateRun);
  expect(
    events.filter((event) => event.agent === agent && event.reason === "record-unavailable"),
  ).toHaveLength(1);
  expect(gateRunProblems(events)).toEqual([]);
  expect(events.slice(wait).some((event) => event.kind === "message-out")).toBe(true);
  expect(failure.trace.events.findLast((event) => event.kind === "decision")?.outcome).toBe(
    "admit",
  );
}, 300_000); // ~50 s on an idle machine; over 120 s on a loaded gate runner.
