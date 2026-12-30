// AUTHORED-BY Codex GPT-6.2 Sol
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { tmpdir } from "os";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import ts from "typescript";
import { describe, expect, expectTypeOf, it, vi } from "vitest";
import { digestBytes, digestContent, digestOf } from "../src/core/canonical.js";
import type { AnyMessage, EvidenceItem } from "../src/core/types.js";
import { ruleSchema } from "../src/derive/rules.js";
import { gateRunProblems } from "../src/engine/gate-runs.js";
import type { GateContext } from "../src/gates/common.js";
import { claimSchema } from "../src/gates/inbound.js";
import { type SigningKey, signCompact } from "../src/mechanisms/jws.js";
import { signApproval } from "../src/mechanisms/mandate.js";
import { LocalDocumentResolver } from "../src/mechanisms/organizations.js";
import { unverifiedEvidenceClaim } from "../src/mechanisms/selective.js";
import { TYP } from "../src/mechanisms/statements.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { MessageNode } from "../src/model/message-nodes.js";
import { SnapshotMemo } from "../src/model/store/state.js";
import { CONFIG_ED25519, CONFIG_WEBID } from "../src/profile/configurations.js";
import { idSource, testKey } from "../src/reference/keys.js";
import { AgentRuntime, type AgentRuntimeOptions } from "../src/runtime/agent.js";
import type { HandlerContext, HandlerReply } from "../src/runtime/operations.js";
import { compactState, DEFAULT_RETENTION } from "../src/runtime/retention.js";
import { Cast, mandateOf } from "../src/scenarios/common.js";
import {
  acceptedRoot,
  CLAIM,
  later,
  PURPOSE,
  robinRoot,
  START,
  TrustWorld,
  WEB,
} from "../src/standins/trust-roots-world.js";
import {
  type EvidenceLedger,
  FileLedger,
  MemoryLedger,
  verifyLedgerAtHead,
} from "../src/store/ledger.js";
import {
  FileStateStore,
  MemoryStateStore,
  normaliseState,
  SnapshotNotSyncedError,
} from "../src/store/state.js";
import { BASELINE } from "../src/suites/baseline.js";
import { TraceRecorder } from "../src/trace/recorder.js";
import { outlineOf } from "../src/trace/types.js";
import type { Continuity } from "../src/trust/roots/continuity.js";
import { LookupNotMade } from "../src/trust/roots/dereference.js";
import { InboundRootResolver } from "../src/trust/roots/inbound.js";
import { writeMessagePacket } from "../src/wire/message-packet.js";
import { RecordedMessageRestore } from "../src/wire/recorded-message.js";
import { deferred } from "./helpers/deferred.js";
import { controlsFixture, operation, principal, required } from "./helpers/runtime-controls.js";

const delegated = { actor: WEB.bankAgent, onBehalfOf: WEB.bank };
const from = { actor: WEB.bank, onBehalfOf: WEB.bank };
const robin = { actor: WEB.robin, onBehalfOf: WEB.robin };
const direct = robinRoot({ actions: [operation.id] });

async function fixture(
  world: TrustWorld,
  legacy = false,
  identity = principal,
  web = world.web,
  maxSeenMessages?: number,
  gates: Partial<GateContext> = {},
  maxEvidenceItems?: number,
  represented = false,
) {
  if (!legacy) {
    for (const name of ["bank", "robin"] as const)
      await world.web.publish(WEB[name], [
        { key: world.key(name), for: "assertionMethod" },
        { key: world.key(name === "bank" ? "bankAgent" : "robinAgent"), for: "authentication" },
      ]);
  }
  const f = await controlsFixture();
  const fixed = new Cast(f.now, {
    ids: idSource("legacy"),
    keys: async (name) => ({
      owner: await testKey(name + " owner"),
      actor: await testKey(name + " actor"),
    }),
  });
  const receiver = legacy
    ? await fixed.add(
        identity,
        mandateOf(identity.name, [
          { id: "urn:rule:catalogue", type: "permission", action: "use", target: operation.id },
        ]),
        [operation.id],
      )
    : identity === principal
      ? f.receiver
      : await f.cast.add(identity, mandateOf(identity.name, []), [operation.id]);
  const local = await TrustStore.load((legacy ? fixed : f.cast).trust.get(identity.name));
  const { kid, publicJwk, alg } = world.key("bankAgent");
  const trust = await TrustStore.load({
    ...local.data,
    keys: [
      ...local.data.keys,
      {
        kid,
        publicJwk,
        alg,
        subject: legacy ? WEB.bankAgent : WEB.bank,
        party: WEB.bank,
        role: "actor",
      },
    ],
  });
  const onInvoke = vi.fn(
    async (_ctx: HandlerContext): Promise<HandlerReply> => ({ type: "none" as const }),
  );
  const sink = f.trace.sink("receiver");
  const make = (extra: Partial<AgentRuntimeOptions> = {}) =>
    f.make({
      limits: {
        ...(maxSeenMessages && { maxSeenMessages }),
        ...(maxEvidenceItems && { maxEvidenceItems }),
      },
      trust,
      identity,
      actorKeys: [receiver.actorKey],
      mandateJws: receiver.mandateJws,
      representationJws: receiver.representationJws,
      now: () => new Date(world.at),
      handlers: [
        {
          ...f.handler,
          onInvoke,
          ...(represented && {
            description: { ...f.handler.description, access: "represented" as const },
            requiresRepresentation: true,
          }),
        },
      ],
      ...(legacy && { newId: idSource("legacy")("receiver") }),
      ...extra,
      gates: {
        ...gates,
        sink,
        purposes: gates.purposes ?? { [PURPOSE]: [CLAIM] },
        reliance: {
          id: "urn:reliance:bank",
          rules: [
            {
              id: "urn:rule:bank",
              claimType: CLAIM,
              methods: ["observed"],
              maxAgeDays: 1,
              text: "A current registration.",
            },
          ],
        },
        ...(gates.reliance && { reliance: gates.reliance }),
        ...(!legacy && {
          trustRoots: {
            principal: identity.party,
            configuration: CONFIG_ED25519,
            settings: () => ({
              ...world.settings,
              store: { ...world.settings.store, principal: identity.party },
            }),
            dereferencer: web,
            saveContinuity: (continuity: Continuity) => world.set({ continuity }),
          },
        }),
      },
    });
  const runtime = await make();
  const message = (
    id = 1,
    sender: AnyMessage["from"] = legacy ? delegated : from,
    evidence: EvidenceItem[] = [],
  ) => {
    const base = f.message(id);
    return {
      ...base,
      to: { actor: identity.actor, party: identity.party },
      from: sender,
      createdAt: START,
      expiresAt: "2026-12-28T10:00:00.000Z",
      body: { ...base.body, purpose: PURPOSE },
      evidence,
    } as AnyMessage;
  };
  const signed = async (msg = message(), key = world.key("bankAgent")) => ({
    format: "awp-jws-compact/0.1",
    jws: await signCompact(key, TYP.message, msg),
  });
  const claim = async (
    key: SigningKey = world.key("bank"),
    issuer: string = WEB.bank,
    asOf = START,
    id = "urn:claim:registration",
  ): Promise<EvidenceItem> => ({
    role: "credential",
    format: "jws-compact",
    value: await signCompact(key, TYP.statement, {
      id,
      issuer,
      claimType: CLAIM,
      subject: WEB.bank,
      method: "observed",
      asOf,
    }),
  });
  const document = (msg: AnyMessage) => {
    const key = world.key("bankAgent");
    return writeMessagePacket(MessageNode.toNode(msg), {
      suite: "jws",
      key,
      created: START,
      verificationMethod: "urn:awp:key:" + key.kid,
    });
  };
  const events = () => f.trace.events();
  const refused = async (wire: unknown, reason: string, verdict = "fail", scopedTo?: string) => {
    const before = world.settings.continuity;
    const seen = structuredClone(runtime["state"].seen);
    const facts = runtime["gateMemory"].facts.size;
    const calls = onInvoke.mock.calls.length;
    const start = events().length;
    expect(await runtime.receive(wire)).toMatchObject({
      disposition: "rejected",
      reason,
      outbound: [],
    });
    const checks = events().slice(start);
    expect(checks).toContainEqual(
      expect.objectContaining({ verdict, reason, resolution: expect.anything() }),
    );
    expect(checks.some((e) => e.kind === "message-out" || e.kind === "store")).toBe(false);
    expect(onInvoke).toHaveBeenCalledTimes(calls);
    if (scopedTo) {
      expect(Object.keys(runtime["state"].seen)).toEqual([
        JSON.stringify([scopedTo, message().id]),
      ]);
    } else expect(runtime["state"].seen).toEqual(seen);
    expect(runtime["gateMemory"].facts.size).toBe(facts);
    expect(world.settings.continuity).toEqual(before);
    expect(runtime["state"].trustPins).toEqual([]);
  };
  return {
    runtime,
    ownerKey: receiver.ownerKey,
    message,
    signed,
    document,
    claim,
    events,
    refused,
    onInvoke,
    make,
    sink,
    store: f.store,
    ledger: f.ledger,
  };
}

describe("retained issuer answers", () => {
  const taskId = "urn:task:registration";
  const actionClaims = [{ action: operation.id, claims: [CLAIM] }];
  const until = "2026-12-28T09:00:02.000Z";
  const authority = {
    id: "urn:rule:bank-source",
    version: "1",
    source: WEB.bank,
    claimTypes: [CLAIM],
    subjects: "any" as const,
  };
  async function setup(gates: Partial<GateContext> = {}, maxEvidenceItems?: number) {
    const world = await TrustWorld.create();
    world.accept(acceptedRoot({ actions: [operation.id] }));
    const f = await fixture(
      world,
      false,
      principal,
      world.web,
      undefined,
      { taskId, ...gates },
      maxEvidenceItems,
    );
    const send = async (id: number, item?: EvidenceItem) =>
      f.runtime.receive(await f.signed(f.message(id, from, item ? [item] : [])));
    const registration = async (id: string, fields: Record<string, unknown>) => ({
      ...(await f.claim()),
      value: await signCompact(world.key("bank"), TYP.statement, {
        id,
        issuer: WEB.bank,
        claimType: CLAIM,
        subject: WEB.bank,
        method: "observed",
        asOf: START,
        ...fields,
      }),
    });
    return { ...f, world, send, registration };
  }

  it("does not save inbound cleanup after close during sender resolution", async () => {
    const f = await setup();
    const read = deferred();
    const resume = deferred();
    const begin = f.world.web.begin.bind(f.world.web);
    vi.spyOn(f.world.web, "begin").mockImplementation((sender) => {
      const lookup = begin(sender);
      return {
        ...lookup,
        async document(address) {
          read.resolve();
          await resume.promise;
          return lookup.document(address);
        },
      };
    });
    const pending = f.send(1);
    await read.promise;
    f.runtime.close();
    const revision = f.store.revision;
    resume.resolve();
    await expect(pending).rejects.toThrow("closed");
    expect(f.store.revision).toBe(revision);
    expect(f.onInvoke).not.toHaveBeenCalled();
  });

  it("saves a path end seen before close, and takes back what the evaluation wrote", async () => {
    const f = await setup();
    expect(await f.send(1, await f.claim())).toMatchObject({ admitted: true });
    const roots = required(f.runtime["inbound"].roots);
    const saved = () =>
      required(f.store.load().contextItems[taskId]?.find((i) => i.kind === "statement"));
    expect(saved().issuerPathEnded).toBeUndefined();
    const seen = deferred();
    const resume = deferred();
    const lookup = roots.issuer.bind(roots);
    f.world.pass(1);
    await f.world.says("register", "bank", { status: "withdrawn" });
    vi.spyOn(roots, "issuer").mockImplementationOnce(async (...args) => {
      const answer = await lookup(
        { ...f.world.ask("bank", { askAgain: true }), role: "issuer" },
        WEB.bank,
      );
      expect(answer.result.reason).toBe("source-not-authoritative");
      seen.resolve();
      await resume.promise;
      return lookup(...args);
    });
    const pending = f.send(2, await f.claim(undefined, undefined, undefined, "urn:claim:second"));
    await seen.promise;
    const head = f.store.load().ledgerAuditHead;
    expect(f.ledger.head()).not.toEqual(head);
    f.runtime.close();
    expect(saved().issuerPathEnded).toBe(true);
    expect(f.ledger.head()).toEqual(head);
    resume.resolve();
    await expect(pending).rejects.toThrow("runtime is closed");
    const ledger = MemoryLedger.from(f.ledger.entries(), { expectedHead: required(head) });
    const next = await f.make({ ledger });
    const fact = required(next["gateMemory"].facts.get("urn:claim:registration"));
    expect(fact.issuerPathEnded).toBe(true);
  });

  it("changes no file after close", async () => {
    const f = await setup();
    const dir = mkdtempSync(join(tmpdir(), "roots-closed-"));
    const store = new FileStateStore(join(dir, "state"));
    const ledger = new FileLedger(join(dir, "ledger"), { segmentMaxEntries: 2, maxSegments: 1 });
    try {
      const runtime = await f.make({ store, ledger });
      // Save without pruning, so that the next save would prune.
      vi.spyOn(ledger, "preparePruning").mockReturnValue(undefined);
      expect(await runtime.receive(await f.signed())).toMatchObject({ admitted: true });
      vi.restoreAllMocks();
      runtime.close();
      const names = readdirSync(dir).sort();
      const bytes = names.map((name) => readFileSync(join(dir, name)));
      await expect(runtime.markHandedOff([])).rejects.toThrow("runtime is closed");
      expect(() => runtime.recoverRecord()).toThrow("runtime is closed");
      expect(readdirSync(dir).sort()).toEqual(names);
      expect(names.map((name) => readFileSync(join(dir, name)))).toEqual(bytes);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("calls neither the host's writer nor the handler when a presentation closes the runtime", async () => {
    const f = await setup();
    const { continuity } = f.world.settings;
    const emit = f.sink.emit.bind(f.sink);
    vi.spyOn(f.sink, "emit").mockImplementation((...event) => {
      emit(...event);
      if (event[0].kind === "decision") f.runtime.close();
    });
    await expect(f.send(1)).rejects.toThrow("runtime is closed");
    expect(f.world.settings.continuity).toEqual(continuity);
    expect(f.onInvoke).not.toHaveBeenCalled();
    vi.restoreAllMocks();
    // The admission was saved, so the next owner finishes the write.
    await f.make();
    expect(f.world.settings.continuity).not.toEqual(continuity);
  });

  it("keeps the saved rows of a ledger that states nothing about how it reopens", async () => {
    const f = await setup();
    const inner = new MemoryLedger();
    const ledger: EvidenceLedger = {
      head: () => inner.head(),
      append: (...row) => inner.append(...row),
      entries: (...range) => inner.entries(...range),
      takeBack: (head) => inner.takeBack(head),
    };
    const store = new MemoryStateStore();
    const runtime = await f.make({ store, ledger });
    expect(await runtime.receive(await f.signed())).toMatchObject({ admitted: true });
    const rows = [...inner.entries()];
    expect(rows.length).toBeGreaterThan(0);
    runtime.close();
    expect(inner.entries()).toEqual(rows);
  });

  it.each([
    ["does not say how it reopens", false],
    ["can recover, but does not say that it needs a checkpoint", true],
  ])("takes back the rows after the last save when the ledger %s", async (_, recovers) => {
    const f = await setup();
    const ledger: EvidenceLedger = new MemoryLedger();
    if (recovers) ledger.recoverUncommittedSuffix = (head) => ledger.takeBack(head);
    const store = new MemoryStateStore();
    const running = deferred();
    const resume = deferred();
    f.onInvoke.mockImplementationOnce(async (ctx) => {
      ctx.record({ type: "duplicate", message: "urn:late", interrupted: false, at: START });
      running.resolve();
      await resume.promise;
      return { type: "none" };
    });
    const runtime = await f.make({ store, ledger });
    const pending = runtime.receive(await f.signed());
    await running.promise;
    const saved = required(store.load().ledgerAuditHead);
    expect(ledger.head().seq).toBeGreaterThan(saved.seq);
    runtime.close();
    expect(ledger.head()).toMatchObject({ seq: saved.seq, hash: saved.hash });
    resume.resolve();
    await expect(pending).rejects.toThrow("runtime is closed");
  });

  it("takes back the unsaved rows on opening when the last save was not synced", async () => {
    const f = await setup();
    const ledger = new MemoryLedger();
    const store = new MemoryStateStore();
    const failure = new SnapshotNotSyncedError(new Error("Directory sync failed"));
    const runtime = await f.make({ store, ledger });
    f.onInvoke.mockImplementationOnce(async (ctx) => {
      ctx.record({ type: "duplicate", message: "urn:late", interrupted: false, at: START });
      vi.spyOn(store, "save").mockImplementationOnce(() => {
        throw failure;
      });
      return { type: "none" };
    });
    await expect(runtime.receive(await f.signed())).rejects.toBe(failure);
    const saved = required(store.load().ledgerAuditHead);
    runtime.close();
    // The closed runtime cannot tell which state is the current one, so it leaves the rows.
    const late = () => ledger.entries().some(({ record }) => record.message === "urn:late");
    expect(late()).toBe(true);
    const next = await f.make({ store, ledger });
    expect(late()).toBe(false);
    expect(ledger.entries().find(({ seq }) => seq === saved.seq)?.hash).toBe(saved.hash);
    next.close();
  });

  it("takes a ledger file back to its saved head after a handler wrote more", async () => {
    const f = await setup();
    const dir = mkdtempSync(join(tmpdir(), "roots-tail-"));
    const open = () => ({
      store: new FileStateStore(join(dir, "state")),
      ledger: new FileLedger(join(dir, "ledger")),
    });
    const running = deferred();
    const resume = deferred();
    f.onInvoke.mockImplementationOnce(async (ctx) => {
      ctx.record({ type: "duplicate", message: "urn:late", interrupted: false, at: START });
      running.resolve();
      await resume.promise;
      return { type: "none" };
    });
    try {
      const first = open();
      const runtime = await f.make(first);
      const pending = runtime.receive(await f.signed());
      await running.promise;
      const saved = required(first.store.load().ledgerAuditHead);
      expect(first.ledger.head().seq).toBeGreaterThan(saved.seq);
      runtime.close();
      resume.resolve();
      await expect(pending).rejects.toThrow("runtime is closed");
      const second = open();
      const next = await f.make(second);
      await next.recover();
      const rows = second.ledger.entries();
      expect(rows.some(({ record }) => record.message === "urn:late")).toBe(false);
      expect(rows.find(({ seq }) => seq === saved.seq)?.hash).toBe(saved.hash);
      expect(verifyLedgerAtHead(rows, second.ledger.head()).ok).toBe(true);
      next.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("restarts no record store after close during a flush that fails", async () => {
    const flushing = deferred();
    const resume = deferred();
    const recover = vi.fn(async () => {});
    let held = false;
    const f = await setup({
      recordMirror: {
        maxWaitMs: 1000,
        flush: async () => {
          if (held) {
            flushing.resolve();
            await resume.promise;
            return false;
          }
          return true;
        },
        recover,
      },
    });
    f.onInvoke.mockReturnValueOnce({ type: "deliver", output: {} } as never);
    held = true;
    const pending = f.send(1);
    await flushing.promise;
    f.runtime.close();
    resume.resolve();
    await expect(pending).rejects.toThrow("runtime is closed");
    expect(recover).not.toHaveBeenCalled();
  });

  it("reports no success for a delivery that ends after close, and marks it on recovery", async () => {
    const f = await setup();
    const running = deferred();
    const resume = deferred();
    f.onInvoke.mockImplementationOnce(async () => {
      running.resolve();
      await resume.promise;
      return { type: "none" };
    });
    const pending = f.send(1);
    await running.promise;
    f.runtime.close();
    resume.resolve();
    await expect(pending).rejects.toThrow("runtime is closed");
    const { id } = f.message();
    expect(f.store.load().seen[id]?.disposition).toBe("processing");
    const next = await f.make();
    expect(await next.recover()).toMatchObject({ disposition: "local", outbound: [] });
    expect(f.store.load().seen[id]?.disposition).toBe("interrupted");
    expect(f.ledger.entries().at(-1)?.record).toMatchObject({
      type: "recovery",
      interruptedMessages: 1,
    });
    expect(f.store.load().ledgerAuditHead).toEqual(f.ledger.head());
    expect(await next.receive(await f.signed())).toMatchObject({ disposition: "duplicate" });
    expect(f.onInvoke).toHaveBeenCalledOnce();
    const head = f.ledger.head();
    await next.recover();
    expect(f.ledger.head()).toEqual(head);
  });

  it("writes nothing to the record or the state after close, from a handler that still runs", async () => {
    const f = await setup();
    const running = deferred();
    const resume = deferred();
    const written = vi.fn();
    f.onInvoke.mockImplementationOnce(async (ctx) => {
      running.resolve();
      await resume.promise;
      ctx.record({ type: "duplicate", message: "urn:late", interrupted: false, at: START });
      written();
      return { type: "none" };
    });
    const pending = f.send(1);
    await running.promise;
    const waiting = f.runtime.checkpoint();
    f.runtime.close();
    const { revision } = f.store;
    const head = f.ledger.head();
    const takeBack = vi.spyOn(f.ledger, "takeBack");
    resume.resolve();
    await expect(pending).rejects.toThrow("runtime is closed");
    // A checkpoint that waited does not look like one that was saved.
    await expect(waiting).rejects.toThrow("runtime is closed");
    expect(written).not.toHaveBeenCalled();
    expect(f.ledger.head()).toEqual(head);
    expect(takeBack).not.toHaveBeenCalled();
    expect(f.store.revision).toBe(revision);
  });

  it("still saves a checkpoint that waited at close without trust roots", async () => {
    const world = await TrustWorld.create();
    const f = await fixture(world, true);
    const running = deferred();
    const resume = deferred();
    f.onInvoke.mockImplementationOnce(async () => {
      running.resolve();
      await resume.promise;
      return { type: "none" };
    });
    const pending = f.runtime.receive(await f.signed());
    await running.promise;
    const waiting = f.runtime.checkpoint();
    f.runtime.close();
    const { revision } = f.store;
    resume.resolve();
    await pending;
    await waiting;
    expect(f.store.revision).toBeGreaterThan(revision);
    expect(f.store.load().ledgerAuditHead).toEqual(f.ledger.head());
  });

  it("refuses at admission when the required saved issuer loses authority", async () => {
    const f = await setup({ actionClaims });
    f.world.set({
      policy: {
        ...f.world.settings.policy,
        sourceAuthority: [{ ...authority, validUntil: until }],
      },
    });
    expect(await f.send(1, await f.claim())).toMatchObject({ admitted: true });
    const roots = required(f.runtime["inbound"].roots);
    const admission = roots.admission.bind(roots);
    vi.spyOn(roots, "admission").mockImplementationOnce((paths) => {
      f.world.pass(2);
      return admission(paths);
    });
    expect(await f.send(2)).toMatchObject({
      disposition: "rejected",
      reason: "source-not-authoritative",
    });
    expect(f.onInvoke).toHaveBeenCalledTimes(1);
    expect(gateRunProblems(f.events())).toEqual([]);
  });

  it("rechecks the fact that set the operation subject", async () => {
    const f = await setup({ actionClaims });
    f.world.accept(direct, acceptedRoot({ actions: [operation.id] }));
    expect(await f.send(1, await f.claim())).toMatchObject({ admitted: true });
    const roots = required(f.runtime["inbound"].roots);
    const admission = roots.admission.bind(roots);
    vi.spyOn(roots, "admission").mockImplementationOnce((paths) => {
      f.world.set({
        policy: {
          ...f.world.settings.policy,
          blockedKeys: [{ kid: f.world.key("bank").kid, from: START }],
        },
      });
      return admission(paths);
    });
    const message = f.message(2, robin);
    const wire = await f.signed(
      {
        ...message,
        body: { ...message.body, input: { items: ["urn:claim:registration"] } },
      } as AnyMessage,
      f.world.key("robinAgent"),
    );
    expect(await f.runtime.receive(wire)).toMatchObject({
      disposition: "rejected",
      reason: "prohibited",
    });
    expect(f.onInvoke).toHaveBeenCalledTimes(1);
  });

  it("does not open a hold for an optional fact with no remaining route", async () => {
    const f = await setup();
    expect(await f.send(1, await f.claim())).toMatchObject({ admitted: true });
    const fact = f.runtime.admittedFacts()[0]!;
    f.world.accept(direct);
    f.world.set({ domain: { principalDecides: true } });
    f.onInvoke.mockImplementationOnce(async (ctx) => {
      expect(ctx.admittedStatement(fact.id, fact.digest!)).toBe(false);
      return { type: "none" };
    });
    expect(
      await f.runtime.receive(await f.signed(f.message(2, robin), f.world.key("robinAgent"))),
    ).toMatchObject({ admitted: true });
    expect(f.runtime.pendingTrustRequests()).toEqual({});
    expect(gateRunProblems(f.events())).toEqual([]);
  });

  it("reopens a held predecessor when the newer registration expires", async () => {
    const f = await setup({
      actionClaims,
      reliance: {
        id: "urn:reliance:bank",
        rules: [
          {
            id: "urn:rule:bank",
            claimType: CLAIM,
            methods: ["observed"],
            maxAgeDays: 1,
            text: "A current registration.",
            precedence: { sources: [WEB.bank], freshness: "newer-first" },
          },
        ],
      },
    });
    const older = "urn:claim:older";
    expect(await f.send(1, await f.registration(older, { value: true }))).toMatchObject({
      admitted: true,
    });
    f.world.pass(1);
    expect(
      await f.send(
        2,
        await f.registration("urn:claim:newer", {
          value: false,
          asOf: f.world.at,
          validUntil: until,
        }),
      ),
    ).toMatchObject({ admitted: true });
    const held = required(f.store.load().precedenceHolds[older]);
    expect(held.supersededBy).toBe("urn:claim:newer");
    expect(held.issuerAnswer?.proof).toBe(held.compactProofDigest);
    const restarted = await f.make();
    f.world.pass(1);
    expect(await restarted.receive(await f.signed(f.message(3)))).toMatchObject({ admitted: true });
    expect(restarted.admittedFacts().map((fact) => fact.id)).toContain(older);
  });

  it("reads the second fact with one evidence slot after the first expires", async () => {
    const f = await setup({}, 1);
    expect(
      await f.send(1, await f.registration("urn:claim:first", { validUntil: until })),
    ).toMatchObject({ admitted: true });
    expect(await f.send(2, await f.claim())).toMatchObject({ admitted: true });
    const fact = f.runtime.admittedFacts().find((item) => item.id === "urn:claim:registration")!;
    f.world.pass(2);
    f.onInvoke.mockImplementationOnce(async (ctx) => {
      expect(ctx.admittedStatement(fact.id, fact.digest!)).toBe(true);
      return { type: "none" };
    });
    expect(await f.send(3)).toMatchObject({ admitted: true });
  });

  it("keeps the original subject of a subjectless registration", async () => {
    const f = await setup();
    expect(
      await f.send(1, await f.registration("urn:claim:subjectless", { subject: undefined })),
    ).toMatchObject({ admitted: true });
    const fact = f.runtime.admittedFacts()[0]!;
    f.world.set({
      policy: {
        ...f.world.settings.policy,
        sourceAuthority: [{ ...authority, subjects: [WEB.bank] }],
      },
    });
    f.onInvoke.mockImplementationOnce(async (ctx) => {
      expect(ctx.admittedStatement(fact.id, fact.digest!)).toBe(true);
      return { type: "none" };
    });
    expect(await f.send(2)).toMatchObject({ admitted: true });
  });

  it.each([
    "current",
    "expired",
    "blocked key",
    "blocked party",
  ])("uses only a current answer after restart (%s)", async (status) => {
    const f = await setup({ actionClaims });
    f.world.accept(direct, acceptedRoot({ actions: [operation.id] }));
    await f.world.says("register", "bank", { expiresAt: until });
    expect(await f.send(1, await f.claim())).toMatchObject({ admitted: true });
    const { policy } = f.world.settings;
    if (status === "expired") f.world.pass(2);
    if (status === "blocked key")
      f.world.set({
        policy: { ...policy, blockedKeys: [{ kid: f.world.key("bank").kid, from: START }] },
      });
    if (status === "blocked party")
      f.world.set({
        policy: { ...policy, ownList: [{ party: WEB.register, tasks: [], block: true }] },
      });
    const restarted = await f.make();
    const issuer = vi.spyOn(required(restarted["inbound"].roots), "issuer");
    const msg = f.message(2, robin);
    const wire = await f.signed(
      { ...msg, body: { ...msg.body, input: { subject: WEB.bank } } } as AnyMessage,
      f.world.key("robinAgent"),
    );
    const result = await restarted.receive(wire);
    expect(issuer).not.toHaveBeenCalled();
    expect(restarted.admittedStatements()).toMatchObject([{ id: "urn:claim:registration" }]);
    if (status === "current") expect(result).toMatchObject({ admitted: true });
    else {
      const reason = status === "expired" ? "evidence-missing" : "prohibited";
      expect(result).toMatchObject({ disposition: "rejected", reason });
      expect(f.onInvoke).toHaveBeenCalledTimes(1);
      expect(f.events().findLast((e) => e.outcome)?.outcome).toBe("ask-more");
    }
  });

  it("restores an optional statement without an id under its digest", async () => {
    const f = await setup();
    const item = await f.registration("unused", { id: undefined });
    const claim = unverifiedEvidenceClaim(item);
    expect(claim).not.toHaveProperty("id");
    const digest = digestOf(claim);
    expect(await f.send(1, item)).toMatchObject({ admitted: true });
    expect(f.onInvoke.mock.calls[0]?.[0].message?.evidence).toEqual([item]);
    const fact = required(f.runtime["gateMemory"].facts.get(digest));
    expect(fact.issuerAnswer).toBeDefined();
    const restarted = await f.make();
    f.onInvoke.mockImplementationOnce(async (ctx) => {
      expect(ctx.admittedStatement(digest, digest)).toBe(true);
      return { type: "none" };
    });
    expect(await restarted.receive(await f.signed(f.message(2)))).toMatchObject({ admitted: true });
    expect(restarted.admittedFacts()).toMatchObject([fact]);
    expect(f.onInvoke).toHaveBeenCalledTimes(2);
  });

  it("restores the issuer path from the file checkpoint", async () => {
    const f = await setup({ actionClaims });
    const dir = mkdtempSync(join(tmpdir(), "roots-fact-"));
    const open = () => ({
      store: new FileStateStore(join(dir, "state")),
      ledger: new FileLedger(join(dir, "ledger")),
    });
    let runtime = await f.make(open());
    try {
      expect(
        await runtime.receive(await f.signed(f.message(1, from, [await f.claim()]))),
      ).toMatchObject({ admitted: true });
      const fact = runtime.admittedFacts()[0]!;
      expect(fact.issuerAnswer?.question.subject).toBe(WEB.bank);
      runtime.close();
      runtime = await f.make(open());
      expect(runtime.admittedFacts()).toEqual([fact]);
      expect(await runtime.receive(await f.signed(f.message(2)))).toMatchObject({ admitted: true });
    } finally {
      runtime.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("ends a saved direct path when a sender lookup sees a changed document", async () => {
    const f = await setup({ actionClaims });
    f.world.accept(robinRoot({ root: WEB.bank, actions: [operation.id] }));
    expect(await f.send(1, await f.claim())).toMatchObject({ admitted: true });
    const restarted = await f.make();
    await f.world.web.publish(WEB.bank, [
      { key: f.world.key("new"), for: "assertionMethod" },
      { key: f.world.key("bankAgent"), for: "authentication" },
    ]);
    expect(await restarted.receive(await f.signed(f.message(2)))).toMatchObject({
      reason: "evidence-missing",
    });
    expect(f.onInvoke).toHaveBeenCalledTimes(1);
  });

  it("ends saved and cached paths when another fragment reveals a changed document", async () => {
    const f = await setup({ actionClaims });
    const other = "https://northbank.example/#robin";
    const sender = { actor: other, onBehalfOf: other };
    const { web } = f.world;
    f.world.accept(robinRoot({ root: WEB.bank, actions: [operation.id] }), {
      ...direct,
      root: other,
    });
    const address = "https://northbank.example/";
    const bank = required(await web.begin(WEB.bank).document(address)).body;
    await web.publish(other, [
      { key: f.world.key("robin"), for: "assertionMethod" },
      { key: f.world.key("robinAgent"), for: "authentication" },
    ]);
    const robinOnly = required(await web.begin(other).document(address))
      .body.replaceAll("#key-1", "#key-3")
      .replaceAll("#key-2", "#key-4");
    web.serve(address, bank + "\n" + robinOnly);
    expect(await f.send(1, await f.claim())).toMatchObject({ admitted: true });
    const restarted = await f.make();
    const resolver = f.world.resolver();
    const question = f.world.ask("bank", { role: "issuer" });
    expect((await resolver.resolve(question)).verdict).toBe("pass");
    web.serve(address, robinOnly);
    const lookup = f.world.ask("robin", { party: other, identifier: other });
    expect((await resolver.resolve(lookup)).verdict).toBe("pass");
    expect.soft((await resolver.resolve(question)).verdict).toBe("fail");
    const msg = f.message(2, sender);
    const wire = await f.signed(
      { ...msg, body: { ...msg.body, input: { subject: WEB.bank } } } as AnyMessage,
      f.world.key("robinAgent"),
    );
    expect(await restarted.receive(wire)).toMatchObject({ reason: "evidence-missing" });
    expect(f.onInvoke).toHaveBeenCalledTimes(1);
  });

  it("keeps a known document change across restart even if the old document returns", async () => {
    const f = await setup({ actionClaims });
    f.world.accept(robinRoot({ root: WEB.bank, actions: [operation.id] }));
    expect(await f.send(1, await f.claim())).toMatchObject({ admitted: true });
    const restarted = await f.make();
    await f.world.web.publish(WEB.bank, [
      { key: f.world.key("new"), for: "assertionMethod" },
      { key: f.world.key("bankAgent"), for: "authentication" },
    ]);
    expect(await restarted.receive(await f.signed(f.message(2)))).toMatchObject({
      reason: "evidence-missing",
    });
    await f.world.web.publish(WEB.bank, [
      { key: f.world.key("bank"), for: "assertionMethod" },
      { key: f.world.key("bankAgent"), for: "authentication" },
    ]);
    const again = await f.make();
    expect(await again.receive(await f.signed(f.message(3)))).toMatchObject({
      reason: "evidence-missing",
    });
    expect(f.onInvoke).toHaveBeenCalledTimes(1);
  });

  it("keeps a saved answer within its original purpose", async () => {
    const f = await setup({ actionClaims });
    const purpose = "urn:purpose:other";
    const purposes = [PURPOSE, purpose];
    f.world.accept(acceptedRoot({ actions: [operation.id], purposes }));
    await f.world.says("root", "register", { purposes });
    await f.world.says("register", "bank", { purposes });
    expect(await f.send(1, await f.claim())).toMatchObject({ admitted: true });
    const msg = f.message(2);
    const wire = await f.signed({ ...msg, body: { ...msg.body, purpose } } as AnyMessage);
    expect(await f.runtime.receive(wire)).toMatchObject({ reason: "evidence-missing" });
    expect(f.onInvoke).toHaveBeenCalledTimes(1);
  });

  it.each([
    { label: "withdrawal", status: "withdrawn", ends: true },
    { label: "suspension", status: "suspended", ends: true },
    { label: "another claim", status: "withdrawn", claimTypes: ["balance"], ends: false },
    { label: "another purpose", status: "withdrawn", purpose: "urn:purpose:other", ends: false },
    { label: "another party", status: "withdrawn", party: WEB.fourth, ends: false },
    { label: "later route in an outage", status: "withdrawn", later: true, ends: true },
  ] as const)("checks saved and cached paths against a register refusal ($label)", async (row) => {
    const f = await setup({ actionClaims });
    const purpose = row.purpose ?? PURPOSE;
    const party = row.party ?? WEB.bank;
    const scope = {
      actions: [operation.id],
      purposes: [PURPOSE, purpose],
      claimTypes: [CLAIM, "balance"],
    };
    const body = acceptedRoot({ ...scope, root: WEB.body });
    const national = acceptedRoot(scope);
    f.world.accept(direct, ...(row.later ? [national, body] : [body, national]));
    expect(await f.send(1, await f.claim())).toMatchObject({ admitted: true });
    const restarted = await f.make();
    const resolver = f.world.resolver();
    const question = f.world.ask("bank", { role: "issuer", subject: WEB.bank });
    expect((await resolver.resolve(question)).authority.root?.id).toBe(WEB.root);
    await f.world.web.reply(
      party,
      f.world.reply("body", "bank", {
        about: party,
        status: row.status,
        purposes: [purpose],
        claimTypes: row.claimTypes ?? [CLAIM],
      }),
    );
    const other = f.world.ask("bank", {
      party,
      identifier: party,
      purpose,
      actions: [operation.id],
      claimTypes: [],
    });
    if (row.later) f.world.web.outage(WEB.root, "down");
    expect((await resolver.resolve(other)).reason).toBe("source-not-authoritative");
    const roots = required(restarted["inbound"].roots);
    if (party === WEB.bank && purpose === PURPOSE) {
      expect(await restarted.receive(await f.signed(f.message(2)))).toMatchObject({
        reason: "source-not-authoritative",
      });
    } else {
      expect((await roots.issuer(other, party)).result.reason).toBe("source-not-authoritative");
    }
    f.world.web.outage(WEB.root, undefined);
    const cached = await resolver.resolve(question);
    expect.soft(!!cached.reused).toBe(!row.ends);
    f.world.web.present(WEB.body, party, []);
    const again = row.ends ? await f.make() : restarted;
    const msg = f.message(3, robin);
    const wire = await f.signed(
      { ...msg, body: { ...msg.body, input: { subject: WEB.bank } } } as AnyMessage,
      f.world.key("robinAgent"),
    );
    expect(await again.receive(wire)).toMatchObject(
      row.ends ? { reason: "evidence-missing" } : { admitted: true },
    );
    expect(f.onInvoke).toHaveBeenCalledTimes(row.ends ? 1 : 2);
  });

  it.each([
    ["gives its subject", { subject: WEB.bank }],
    ["names the statement", { items: ["urn:claim:registration"] }],
  ])("asks again about a saved statement when a new request %s", async (_, input) => {
    const f = await setup({ actionClaims });
    const { world } = f;
    const scope = { actions: [operation.id], claimTypes: [CLAIM] };
    world.accept(direct, acceptedRoot({ ...scope, root: WEB.body }), acceptedRoot(scope));
    world.web.present(WEB.body, WEB.bank, []);
    await world.says("root", "bank");
    expect(await f.send(1, await f.claim())).toMatchObject({ admitted: true });
    const agent = await f.make();
    const roots = required(agent["inbound"].roots);
    const question = world.ask("bank", { role: "issuer", subject: WEB.bank, askAgain: true });
    world.web.outage(WEB.body, "down");
    expect((await roots.issuer(question, WEB.bank)).result.reason).toBe("lookup-failed");
    const send = async (number: number) => {
      const msg = f.message(number, robin);
      const body = { ...msg.body, input };
      const wire = await f.signed({ ...msg, body } as AnyMessage, world.key("robinAgent"));
      return agent.receive(wire);
    };
    // Whether the statement counts isn't known, so no other one is asked for.
    expect(await send(2)).toMatchObject({ reason: "lookup-failed", outbound: [] });
    expect(f.onInvoke).toHaveBeenCalledTimes(1);
    world.web.outage(WEB.body, undefined);
    // It was judged once. The same copy gets the same answer, and a new message is judged anew.
    expect(await send(2)).toMatchObject({ disposition: "duplicate" });
    expect(f.onInvoke).toHaveBeenCalledTimes(1);
    expect(await send(3)).toMatchObject({ admitted: true });
    expect(f.onInvoke).toHaveBeenCalledTimes(2);
    expect(gateRunProblems(f.events())).toEqual([]);
  });

  async function laterPath(claimType = CLAIM, warm = true) {
    const f = await setup({
      purposes: { [PURPOSE]: [claimType] },
      reliance: {
        id: "urn:reliance:bank",
        rules: [
          {
            id: "urn:rule:bank",
            claimType,
            methods: ["observed"],
            maxAgeDays: 1,
            text: "Current.",
          },
        ],
      },
    });
    const { world } = f;
    const scope = { actions: [operation.id], claimTypes: [CLAIM, "balance"] };
    world.accept(acceptedRoot({ ...scope, root: WEB.body }), acceptedRoot(scope));
    world.web.present(WEB.body, WEB.bank, []);
    await world.says("root", "bank", { claimTypes: scope.claimTypes });
    expect(await f.send(1, await f.registration("urn:claim:one", { claimType }))).toMatchObject({
      admitted: true,
    });
    const restarted = await f.make();
    const roots = required(restarted["inbound"].roots);
    const saved = required(restarted["gateMemory"].facts.get("urn:claim:one")?.issuerAnswer);
    const { question } = saved;
    const ask = (q = question) => roots.issuer(q, WEB.bank).then(({ result }) => result);
    expect(saved.result.authority.root?.id).toBe(WEB.root);
    if (warm) expect((await ask()).authority.root?.id).toBe(WEB.root);
    const action = { ...question, actions: [operation.id], claimTypes: [] };
    const check = async (ends: boolean) => {
      expect.soft(roots.current(saved).verdict === "pass").toBe(!ends);
      const cached = await ask();
      expect.soft(!!cached.reused).toBe(!ends);
      expect(cached.verdict).toBe(ends ? "fail" : "pass");
      const fresh = await ask({ ...question, askAgain: true });
      expect(fresh.verdict).toBe(cached.verdict);
      expect(fresh.reason).toBe(cached.reason);
    };
    return { world, ask, question, action, check, roots, saved, f, restarted };
  }

  it.each([
    "withdrawn",
    "wrong media type",
    "invalid",
    "down",
  ])("checks the saved and cached path after a %s root document", async (status) => {
    const { world, ask, question, roots, saved, f, restarted } = await laterPath();
    const { web } = world;
    const address = WEB.root.split("#")[0]!;
    const { body } = required(await web.begin(WEB.sam).document(address));
    if (status === "withdrawn") web.withdrawDocument(WEB.root);
    if (status === "wrong media type") web.serve(address, body, "text/plain");
    if (status === "invalid") web.serve(address, "not a document");
    if (status === "down") web.outage(WEB.root, "down");
    const failed = await ask({ ...question, askAgain: true });
    const down = status === "down";
    expect(failed.reason).toBe(down ? "lookup-failed" : "evidence-invalid");
    expect.soft(roots.current(saved).verdict === "pass").toBe(down);
    expect.soft((await ask()).reused !== undefined).toBe(down);
    web.outage(WEB.root, undefined);
    web.serve(address, body);
    await restarted.receive(await f.signed(f.message(2)));
    const reopened = await f.make();
    const fact = required(reopened["gateMemory"].facts.get("urn:claim:one"));
    expect(!!fact.issuerPathEnded).toBe(!down);
  });

  it.each([
    "withdrawal",
    "conflict",
  ])("judges the saved path on a later %s during its outage", async (kind) => {
    const f = await setup();
    const { world } = f;
    world.accept(acceptedRoot({ actions: [operation.id] }), acceptedRoot({ root: WEB.body }));
    expect(await f.send(1, await f.claim())).toMatchObject({ admitted: true });
    const roots = required(f.runtime["inbound"].roots);
    const saved = required(
      f.runtime["gateMemory"].facts.get("urn:claim:registration")?.issuerAnswer,
    );
    world.web.outage(WEB.root, "down");
    if (kind === "withdrawal") await world.says("body", "bank", { status: "withdrawn" });
    else
      await world.web.reply(
        WEB.bank,
        world.reply("body", "bank"),
        world.reply("body", "bank", { keys: [world.key("new")] }),
      );
    const { result } = await roots.issuer({ ...saved.question, askAgain: true }, WEB.bank);
    expect
      .soft(result.reason)
      .toBe(kind === "withdrawal" ? "source-not-authoritative" : "indeterminate-policy");
    const { ended, verdict } = roots.current(saved);
    expect(verdict).toBe("indeterminate");
    expect(ended).toBe(kind === "withdrawal" ? "route-changed" : undefined);
    world.web.outage(WEB.root, undefined);
    await roots.issuer({ ...saved.question, askAgain: true }, WEB.bank);
    expect(roots.current(saved).verdict).toBe(kind === "withdrawal" ? "indeterminate" : "pass");
  });

  it("holds a later saved path on an earlier conflict and keeps the conflict during outage", async () => {
    const { world, ask, question, roots, saved } = await laterPath();
    await world.web.reply(
      WEB.bank,
      world.reply("body", "bank"),
      world.reply("body", "bank", { keys: [world.key("new")] }),
    );
    const conflict = { verdict: "indeterminate", reason: "indeterminate-policy" };
    expect(await ask({ ...question, askAgain: true })).toMatchObject(conflict);
    const held = { verdict: "indeterminate", reason: "lookup-failed", ended: undefined };
    expect.soft({ ended: undefined, ...roots.current(saved) }).toMatchObject(held);
    world.web.outage(WEB.body, "down");
    expect(await ask()).toMatchObject(conflict);
  });

  it("ends a later balance path on the second of two simultaneous withdrawals", async () => {
    const { world, ask, action, check } = await laterPath("balance");
    await world.web.reply(
      WEB.bank,
      world.reply("body", "bank", { status: "withdrawn", claimTypes: [CLAIM] }),
      world.reply("body", "bank", { status: "withdrawn", claimTypes: ["balance"] }),
    );
    expect((await ask(action)).reason).toBe("source-not-authoritative");
    await check(true);
  });

  it("keeps balance when only registration was delegated to the withdrawing register", async () => {
    const { world, ask, action, check } = await laterPath("balance");
    await world.says("body", "register", { claimTypes: [CLAIM] });
    await world.says("register", "bank", { status: "withdrawn", claimTypes: [] });
    expect((await ask(action)).reason).toBe("source-not-authoritative");
    await check(false);
  });

  it("keeps fresh, cached and saved registration after a balance-only withdrawal", async () => {
    const { world, ask, question, check } = await laterPath();
    await world.says("body", "bank", { status: "withdrawn", claimTypes: ["balance"] });
    expect((await ask({ ...question, claimTypes: ["balance"] })).reason).toBe(
      "source-not-authoritative",
    );
    await check(false);
  });

  it("ends registration for another subject when the earlier reply lists only balance", async () => {
    const { world, ask, question, check } = await laterPath();
    await world.says("body", "bank", { claimTypes: ["balance"] });
    expect((await ask({ ...question, subject: WEB.robin })).reason).toBe(
      "source-not-authoritative",
    );
    await check(true);
  });

  it("ends registration when the earlier balance reply answers an action-only lookup", async () => {
    const { world, ask, action, check } = await laterPath();
    await world.says("body", "bank", { claimTypes: ["balance"] });
    expect((await ask(action)).verdict).toBe("pass");
    await check(true);
  });

  it.each([
    "accepted",
    "missing",
  ])("keeps the later path when the earlier route is %s", async (state) => {
    const { world, ask, action, roots, saved, question } = await laterPath();
    if (state === "accepted") await world.says("body", "bank");
    else {
      await world.says("body", "register");
      world.web.outage(WEB.register, "down");
    }
    expect((await ask(action)).verdict).toBe(state === "accepted" ? "pass" : "indeterminate");
    expect(roots.current(saved)).toMatchObject(
      state === "accepted" ? { verdict: "pass" } : { reason: "lookup-failed" },
    );
    expect(roots.current(saved).ended).toBeUndefined();
    // During the outage the saved path and a new question wait for the earlier route.
    const next = await ask(question);
    if (state === "accepted") expect(next.reused).toBeDefined();
    else expect(next).toMatchObject({ verdict: "indeterminate", reason: "lookup-failed" });
  });

  it("keeps a saved path waiting for the earlier route after a restart", async () => {
    const { world, ask, question, f, restarted } = await laterPath();
    world.web.outage(WEB.body, "down");
    expect((await ask({ ...question, askAgain: true })).reason).toBe("lookup-failed");
    await restarted.receive(await f.signed(f.message(2)));
    const reopened = await f.make();
    const roots = required(reopened["inbound"].roots);
    const saved = required(reopened["gateMemory"].facts.get("urn:claim:one")?.issuerAnswer);
    expect(roots.current(saved)).toMatchObject({ reason: "lookup-failed" });
    expect(roots.current(saved).ended).toBeUndefined();
    world.web.outage(WEB.body, undefined);
    await roots.issuer({ ...question, askAgain: true }, WEB.bank);
    expect(roots.current(saved).verdict).toBe("pass");
    await reopened.receive(await f.signed(f.message(3)));
    expect(f.store.load().rootEvidence?.waiting).toBeUndefined();
  });

  it("ends a saved path on a newer signed withdrawal learned for another question", async () => {
    const f = await setup({ actionClaims });
    f.world.accept(direct, acceptedRoot({ actions: [operation.id] }));
    expect(await f.send(1, await f.claim())).toMatchObject({ admitted: true });
    const restarted = await f.make();
    f.world.pass(1);
    await f.world.says("register", "bank", { status: "withdrawn" });
    const roots = required(restarted["inbound"].roots);
    const question = { ...f.world.ask("bank"), role: "issuer" as const, subject: WEB.robin };
    expect((await roots.issuer(question, WEB.bank)).result.reason).toBe("source-not-authoritative");
    const msg = f.message(2, robin);
    const wire = await f.signed(
      { ...msg, body: { ...msg.body, input: { subject: WEB.bank } } } as AnyMessage,
      f.world.key("robinAgent"),
    );
    expect(await restarted.receive(wire)).toMatchObject({ reason: "evidence-missing" });
    expect(f.onInvoke).toHaveBeenCalledTimes(1);
  });

  it("rejects a malformed saved path on load", async () => {
    const f = await setup();
    expect(await f.send(1, await f.claim())).toMatchObject({ admitted: true });
    const state = f.store.load();
    const item = state.contextItems[taskId]!.find((i) => i.kind === "statement")!;
    Reflect.set(required(item.issuerAnswer).result, "reuseUntil", "never");
    f.store.save(state);
    expect(() => f.store.load()).toThrow("Invalid saved issuer answer");
  });

  it.each([
    false,
    0,
    "",
    null,
  ])("refuses %j as the saved list of paths that wait", async (waiting) => {
    const f = await setup();
    expect(await f.send(1, await f.claim())).toMatchObject({ admitted: true });
    const state = f.store.load();
    Reflect.set(state, "rootEvidence", { ...state.rootEvidence, waiting });
    f.store.save(state);
    expect(() => f.store.load()).toThrow();
  });

  it("drops a waiting path from the saved list when it has ended or expired", async () => {
    const { world, ask, question, f, restarted, roots, saved } = await laterPath();
    world.web.outage(WEB.body, "down");
    expect((await ask({ ...question, askAgain: true })).reason).toBe("lookup-failed");
    await restarted.receive(await f.signed(f.message(2)));
    expect(f.store.load().rootEvidence?.waiting).toHaveLength(1);
    world.web.outage(WEB.body, undefined);
    world.pass(1);
    await world.says("root", "bank", { status: "withdrawn", claimTypes: [CLAIM, "balance"] });
    expect((await ask({ ...question, askAgain: true })).verdict).toBe("fail");
    await restarted.receive(await f.signed(f.message(3)));
    const { contextItems, rootEvidence } = f.store.load();
    const fact = Object.values(contextItems)
      .flat()
      .find(({ id }) => id === "urn:claim:one");
    expect(fact?.issuerPathEnded).toBe(true);
    expect(rootEvidence?.waiting).toBeUndefined();
    expect(roots.waits(saved)).toBe(false);
  });

  it.each(["path", "proof"])("stops waiting when the %s expires", async (what) => {
    const { world, ask, question, roots, saved } = await laterPath();
    world.web.outage(WEB.body, "down");
    expect((await ask({ ...question, askAgain: true })).reason).toBe("lookup-failed");
    const kept = [{ paths: [saved], ...(what === "proof" && { until: later(world.at, 60) }) }];
    expect(roots.waiting(kept)).toHaveLength(1);
    world.pass(what === "proof" ? 60 : 86_400);
    // Another statement can still rest on the same path.
    const other = [...kept, { paths: [saved] }];
    if (what === "proof") expect(roots.waiting(other)).toHaveLength(1);
    expect(roots.waiting(kept)).toEqual([]);
    expect(roots.waits(saved)).toBe(false);
  });

  it("forgets that a path waits when nothing holds the path any more", async () => {
    const { world, ask, question, f, restarted, roots, saved } = await laterPath();
    world.web.outage(WEB.body, "down");
    expect((await ask({ ...question, askAgain: true })).reason).toBe("lookup-failed");
    await restarted.receive(await f.signed(f.message(2)));
    expect(roots.waits(saved)).toBe(true);
    const { state } = restarted as unknown as { state: { contextItems: object } };
    state.contextItems = {};
    restarted["gateMemory"].facts.clear();
    await restarted.receive(await f.signed(f.message(3)));
    expect(roots.waits(saved)).toBe(false);
  });

  it("bounds the saved path on load", async () => {
    const f = await setup();
    expect(await f.send(1, await f.claim())).toMatchObject({ admitted: true });
    const state = f.store.load();
    const item = state.contextItems[taskId]!.find((i) => i.kind === "statement")!;
    const path = required(item.issuerAnswer).result.authority.path;
    Reflect.set(required(item.issuerAnswer).result.authority, "path", Array(512).fill(path[0]));
    f.store.save(state);
    expect(() => f.store.load()).toThrow("Invalid saved issuer answer");
  });

  it.each([
    "missing",
    "altered",
    "different proof",
  ])("cannot use a saved fact with a %s answer", async (change) => {
    const f = await setup({ actionClaims });
    expect(await f.send(1, await f.claim())).toMatchObject({ admitted: true });
    const state = f.store.load();
    const item = state.contextItems[taskId]!.find((i) => i.kind === "statement")!;
    const answer = required(item.issuerAnswer);
    if (change === "missing") Reflect.deleteProperty(item, "issuerAnswer");
    else if (change === "altered") Reflect.set(answer.question, "subject", WEB.robin);
    else Reflect.set(item, "compactProofDigest", digestBytes("another proof"));
    f.store.save(state);
    const restarted = await f.make();
    expect(await restarted.receive(await f.signed(f.message(2)))).toMatchObject({
      reason: "evidence-missing",
    });
    expect(f.onInvoke).toHaveBeenCalledTimes(1);
  });
});

const validUntil = "2026-12-28T10:00:00.000Z";
const bankRoot = robinRoot({ root: WEB.bank, actions: [operation.id] });

async function representedFixture(
  world: TrustWorld,
  gates: Partial<GateContext> = {},
  limit?: number,
) {
  const f = await fixture(world, false, principal, world.web, undefined, gates, limit, true);
  const invocation = (evidence: EvidenceItem[], id = 1) => {
    const msg = f.message(id, delegated, evidence);
    return { ...msg, body: { ...msg.body, basis: { kind: "represented" } } } as AnyMessage;
  };
  const mandate = async (
    key = world.key("bank"),
    party: string = WEB.bank,
  ): Promise<EvidenceItem> => ({
    role: "representation",
    format: "jws-compact",
    value: await signCompact(key, TYP.representation, {
      type: "RepresentationStatement",
      id: "urn:representation:bank",
      party,
      actor: WEB.bankAgent,
      actorKid: world.key("bankAgent").kid,
      operations: [operation.id],
      issuedAt: START,
      validFrom: START,
      validUntil,
    }),
  });
  return { ...f, invocation, mandate };
}

async function chainFixture(world: TrustWorld, limit?: number, request = false) {
  world.accept(bankRoot, direct);
  const documents: Record<string, string> = {};
  const resolve = vi.fn(async (ref: string) => documents[ref]);
  const f = await representedFixture(
    world,
    {
      authorityChains: {
        policy: {
          roots: [{ issuer: WEB.bank, entity: WEB.bank, operations: [operation.id] }],
          maxStatusAgeSeconds: 300,
          ...(request && { actionField: "request" as const }),
          holders: "any",
          objectionRole: "director",
        },
        resolver: { resolve },
      },
    },
    limit,
  );
  const status = async (key = world.key("robin"), power = "active") => {
    documents["urn:status:robin"] = await signCompact(key, "awp-status-list+jws", {
      type: "StatusList",
      id: "urn:status:robin",
      issuer: WEB.robin,
      issuedAt: START,
      validUntil,
      entries: { power },
    });
  };
  await status();
  documents["urn:status:bank"] = await signCompact(world.key("bank"), "awp-status-list+jws", {
    type: "StatusList",
    id: "urn:status:bank",
    issuer: WEB.bank,
    issuedAt: START,
    validUntil,
    entries: { power: "active" },
  });
  const common = {
    type: "MandateLink",
    entity: WEB.bank,
    actions: request ? ["read", "inspect"] : ["invoke"],
    scope: { operations: [operation.id], purposes: [PURPOSE], subjects: [WEB.bank] },
    validFrom: START,
    validUntil,
  };
  const first = await signCompact(world.key("bank"), "awp-mandate-link+jws", {
    ...common,
    id: "urn:link:first",
    issuer: WEB.bank,
    subject: WEB.robin,
    subjectKey: world.key("robin").kid,
    mayDelegate: { depth: 1 },
    status: { ref: "urn:status:bank", id: "power" },
  });
  const second = await signCompact(world.key("robin"), "awp-mandate-link+jws", {
    ...common,
    id: "urn:link:second",
    parent: "urn:link:first",
    issuer: WEB.robin,
    subject: WEB.bankAgent,
    subjectKey: world.key("bankAgent").kid,
    status: { ref: "urn:status:robin", id: "power" },
  });
  const chain = (links = [first, second]): EvidenceItem => ({
    role: "representation",
    format: "mandate-chain+jws",
    value: JSON.stringify([links]),
  });
  const wire = await f.signed(f.invocation([chain()]));
  return { ...f, wire, documents, resolve, status, chain, first, common };
}

describe("trust roots for mandates", () => {
  it.each([
    "compact",
    "document",
  ])("admits a %s represented invocation under a party signature", async (format) => {
    const world = await TrustWorld.create();
    world.accept(bankRoot);
    const f = await representedFixture(world);
    const msg = f.invocation([await f.mandate()]);
    const wire = format === "compact" ? await f.signed(msg) : await f.document(msg);
    expect(await f.runtime.receive(wire)).toMatchObject({ admitted: true });
    expect(f.onInvoke).toHaveBeenCalledOnce();
    expect(f.onInvoke.mock.calls[0]?.[0].representation).toMatchObject({
      party: WEB.bank,
      actor: WEB.bankAgent,
      outcome: "accepted",
    });
    expect(f.events()).toContainEqual(
      expect.objectContaining({
        check: "authority",
        verdict: "pass",
        resolution: expect.objectContaining({
          identity: expect.objectContaining({
            question: { identifier: WEB.bank, role: "party", kid: world.key("bank").kid },
          }),
        }),
      }),
    );
    expect(world.settings.continuity.map((key) => key.role)).toEqual(
      expect.arrayContaining(["actor", "party"]),
    );
    expect(f.store.load().rootEvidence?.mandates?.[msg.conversation]?.issuerAnswer).toBeDefined();
  });

  it.each(["bankAgent", "robin"] as const)("rejects a mandate signed by %s", async (name) => {
    const world = await TrustWorld.create();
    world.accept(bankRoot, direct);
    const f = await representedFixture(world);
    await f.refused(
      await f.signed(f.invocation([await f.mandate(world.key(name))])),
      name === "bankAgent" ? "sender-key-mismatch" : "unknown-key",
    );
  });

  it("does not let a statement issuer key double as a mandate key", async () => {
    const world = await TrustWorld.create();
    world.accept(bankRoot);
    const f = await representedFixture(world);
    await f.refused(
      await f.signed(f.invocation([await f.mandate(), await f.claim()])),
      "sender-key-mismatch",
    );
  });

  it("never treats a public request as a represented one", async () => {
    const world = await TrustWorld.create();
    world.accept(bankRoot);
    const f = await representedFixture(world);
    expect(await f.runtime.receive(await f.signed())).toMatchObject({
      reason: "credentials-required",
    });
    expect(f.onInvoke).not.toHaveBeenCalled();
  });

  it("replays each read of a shared status reference in order", async () => {
    const world = await TrustWorld.create();
    const f = await chainFixture(world);
    const key = world.key("bank");
    const ref = "urn:list";
    const links = [];
    for (const id of ["a", "b"]) {
      links.push([
        await signCompact(key, "awp-mandate-link+jws", {
          ...f.common,
          id: `urn:link:${id}`,
          issuer: WEB.bank,
          subject: WEB.bankAgent,
          subjectKey: world.key("bankAgent").kid,
          status: { ref, id },
        }),
      ]);
      f.resolve.mockResolvedValueOnce(
        await signCompact(key, "awp-status-list+jws", {
          type: "StatusList",
          id: ref,
          issuer: WEB.bank,
          issuedAt: START,
          validUntil,
          entries: { [id]: "active" },
        }),
      );
    }
    const msg = f.invocation([{ ...f.chain(), value: JSON.stringify(links) }]);
    expect(await f.runtime.receive(await f.signed(msg))).toMatchObject({ admitted: true });
    const restarted = await f.make();
    const next = { ...f.invocation([], 2), conversation: msg.conversation };
    await restarted.receive(await f.signed(next));
    expect(
      f
        .events()
        .filter((e) => e.check === "authority")
        .at(-1),
    ).toMatchObject({
      verdict: "pass",
    });
    expect(f.resolve.mock.calls).toEqual([[ref], [ref]]);
  });

  it("verifies both links and both status answers for their own signers", async () => {
    const world = await TrustWorld.create();
    const f = await chainFixture(world);
    expect(await f.runtime.receive(f.wire)).toMatchObject({ admitted: true });
    expect(f.resolve.mock.calls).toEqual([["urn:status:bank"], ["urn:status:robin"]]);
    expect(
      world.settings.continuity.filter((key) => key.role === "party").map((k) => k.identifier),
    ).toEqual(expect.arrayContaining([WEB.bank, WEB.robin]));
    expect(new Set(world.web.requests.map((r) => r.sender))).toEqual(new Set([WEB.bankAgent]));
  });

  it.each([
    ["no route", "source-unknown"],
    ["missing key", "unknown-key"],
    ["wrong relationship", "sender-key-mismatch"],
    ["bad delegation", "evidence-invalid"],
    ["suspended", "source-not-authoritative"],
    ["withdrawn", "status-withdrawn"],
    ["blocked", "prohibited"],
    ["conflict", "indeterminate-policy"],
  ])("refuses the second signer with %s", async (failure, reason) => {
    const world = await TrustWorld.create();
    const f = await chainFixture(world);
    if (failure === "no route") world.accept(bankRoot);
    if (failure === "missing key")
      await world.web.publish(WEB.robin, [{ key: world.key("other"), for: "assertionMethod" }]);
    if (failure === "wrong relationship")
      await world.web.publish(WEB.robin, [
        { key: world.key("other"), for: "assertionMethod" },
        { key: world.key("robin"), for: "authentication" },
      ]);
    if (failure === "blocked")
      world.set({
        policy: {
          ...world.settings.policy,
          blockedKeys: [{ kid: world.key("robin").kid, from: START }],
        },
      });
    if (["bad delegation", "suspended", "withdrawn", "conflict"].includes(failure)) {
      world.accept(bankRoot, acceptedRoot({ actions: [operation.id] }));
      const reply = world.reply("root", "robin", {
        status: failure === "suspended" ? "suspended" : "authorized",
      });
      if (failure === "bad delegation") world.web.present(WEB.root, WEB.robin, ["bad"]);
      else if (failure === "withdrawn")
        await world.web.reply(WEB.robin, world.reply("root", "register", { status: "withdrawn" }));
      else if (failure === "conflict")
        await world.web.reply(WEB.robin, reply, { ...reply, keys: [world.key("other")] });
      else await world.web.reply(WEB.robin, reply);
    }
    await f.refused(f.wire, reason, failure === "conflict" ? "indeterminate" : "fail");
  });

  it("leaves an unavailable signer retryable", async () => {
    const world = await TrustWorld.create();
    const f = await chainFixture(world);
    world.web.outage(WEB.robin, "down");
    await f.refused(f.wire, "lookup-failed", "indeterminate");
    world.web.outage(WEB.robin, undefined);
    expect(await f.runtime.receive(f.wire)).toMatchObject({ admitted: true });
  });

  it.each([
    "down",
    "withdrawn",
    "wrong party",
  ])("refuses a status answer that is %s", async (failure) => {
    const world = await TrustWorld.create();
    const f = await chainFixture(world);
    if (failure === "down") Reflect.deleteProperty(f.documents, "urn:status:robin");
    if (failure === "withdrawn") await f.status(world.key("robin"), "withdrawn");
    if (failure === "wrong party") await f.status(world.key("bank"));
    await f.refused(
      f.wire,
      failure === "down"
        ? "lookup-failed"
        : failure === "withdrawn"
          ? "status-withdrawn"
          : "unknown-key",
      failure === "down" ? "indeterminate" : "fail",
    );
    if (failure === "down") {
      await f.status();
      expect(await f.runtime.receive(f.wire)).toMatchObject({ admitted: true });
    }
  });

  it.each([4, 5])("charges the second status role against a budget of %i", async (limit) => {
    const world = await TrustWorld.create();
    const f = await chainFixture(world, limit);
    await f.status(world.key("other"));
    const issuer = vi.spyOn(required(f.runtime["inbound"].roots), "issuer");
    expect(await f.runtime.receive(f.wire)).toMatchObject({
      reason: limit === 4 ? "bounds-exceeded" : "unknown-key",
    });
    expect(issuer).toHaveBeenCalledTimes(limit);
    expect(issuer.mock.calls.slice(4).map(([q]) => q.role)).toEqual(limit === 4 ? [] : ["issuer"]);
  });

  it("charges all supporting lookups against one message budget", async () => {
    const world = await TrustWorld.create();
    const f = await chainFixture(world, 2);
    const issuer = vi.spyOn(required(f.runtime["inbound"].roots), "issuer");
    expect(await f.runtime.receive(f.wire)).toMatchObject({ reason: "bounds-exceeded" });
    expect(issuer).toHaveBeenCalledTimes(2);
    expect(f.resolve).toHaveBeenCalledTimes(1);
    expect(f.onInvoke).not.toHaveBeenCalled();
  });

  it("bounds links before resolving any of them", async () => {
    const world = await TrustWorld.create();
    const f = await chainFixture(world, 1);
    expect(await f.runtime.receive(f.wire)).toMatchObject({ reason: "bounds-exceeded" });
    expect(f.resolve).not.toHaveBeenCalled();
    expect(f.onInvoke).not.toHaveBeenCalled();
  });

  it("keeps the chain length limit even when the evidence budget is larger", async () => {
    const world = await TrustWorld.create();
    const f = await chainFixture(world, 32);
    const wire = await f.signed(f.invocation([f.chain(Array(17).fill(f.first))]));
    expect(await f.runtime.receive(wire)).toMatchObject({ reason: "representation-invalid" });
    expect(world.web.requests).toEqual([]);
    expect(f.resolve).not.toHaveBeenCalled();
  });

  it("checks the first signer again when the second lookup blocks it", async () => {
    const world = await TrustWorld.create();
    const f = await chainFixture(world);
    const begin = world.web.begin.bind(world.web);
    vi.spyOn(world.web, "begin").mockImplementation((sender) => {
      const lookup = begin(sender);
      return {
        ...lookup,
        async document(address) {
          const doc = await lookup.document(address);
          if (address.startsWith("https://robin.example/"))
            world.set({
              policy: {
                ...world.settings.policy,
                blockedKeys: [{ kid: world.key("bank").kid, from: START }],
              },
            });
          return doc;
        },
      };
    });
    await f.refused(f.wire, "prohibited");
  });

  it("refuses a block on a mandate signer at the last look", async () => {
    const world = await TrustWorld.create();
    const f = await chainFixture(world);
    const roots = required(f.runtime["inbound"].roots);
    const admission = roots.admission.bind(roots);
    vi.spyOn(roots, "admission").mockImplementationOnce((paths) => {
      world.set({
        policy: {
          ...world.settings.policy,
          blockedKeys: [{ kid: world.key("robin").kid, from: START }],
        },
      });
      return admission(paths);
    });
    await f.refused(f.wire, "prohibited", "fail", WEB.bankAgent);
    expect(f.store.load().rootEvidence?.mandates).toBeUndefined();
  });

  it("keeps the owner's mandate and approval local", async () => {
    const world = await TrustWorld.create();
    const f = await representedFixture(world);
    expect(f.runtime.mandateStatus()).toMatchObject({ loaded: true });
    const approval = await signCompact(f.ownerKey, TYP.approval, {
      type: "OwnerApproval",
      id: "urn:approval:local",
      issuer: principal.party,
      actor: principal.actor,
      actionDigest: "unmatched",
      conversation: "urn:conversation:local",
      decision: "approve",
      issuedAt: START,
      validUntil,
    });
    expect(await f.runtime.preflightApproval(approval)).toEqual({
      ok: false,
      reason: "approval-denied",
    });
    expect(await f.runtime.submitApproval(approval)).toMatchObject({
      reason: "approval-denied",
      outbound: [],
    });
    expect(world.web.requests).toEqual([]);
  });

  it.each(["ordinary", "changed document"])("checks a named approver (%s)", async (mode) => {
    const world = await TrustWorld.create();
    const f = await chainFixture(world);
    const changed = mode === "changed document";
    if (changed) expect(await f.runtime.receive(f.wire)).toMatchObject({ admitted: true });
    const runtime = changed ? await f.make() : f.runtime;
    const conversation = "urn:conversation:approval";
    const intent = {
      action: "use",
      operation: operation.id,
      target: operation.id,
      recipient: WEB.bank,
      conversation,
      purpose: PURPOSE,
      parameters: {},
    };
    const actionDigest = digestOf(intent);
    runtime["state"].pending[actionDigest] = {
      actionDigest,
      intent,
      conversation,
      continuation: { type: "message" },
      createdAt: START,
      namedApproval: { people: [WEB.robin] },
    };
    vi.spyOn(
      runtime as unknown as { namedApprovalRule: () => unknown },
      "namedApprovalRule",
    ).mockReturnValue({ people: [WEB.robin], count: 1, distinctFromRequester: false });
    const answer = (key: SigningKey) =>
      signCompact(key, "awp-organisation-approval+jws", {
        type: "OrganisationApproval",
        id: "urn:approval:robin",
        signer: WEB.robin,
        actor: principal.actor,
        conversation,
        actionDigest,
        issuedAt: START,
        validUntil,
      });
    const submit = async (key: SigningKey) => runtime.submitOrganisationApproval(await answer(key));
    if (changed) {
      await world.web.publish(WEB.robin, [{ key: world.key("new"), for: "assertionMethod" }]);
      expect(await submit(world.key("robin"))).toMatchObject({ reason: "unknown-key" });
      const id = f.invocation([]).conversation;
      expect(f.store.load().rootEvidence?.mandates?.[id]?.ended).toBe(true);
      const restarted = await f.make();
      const next = { ...f.invocation([], 2), conversation: id };
      expect(await restarted.receive(await f.signed(next))).toMatchObject({
        reason: "representation-invalid",
      });
      return;
    }
    expect(await submit(world.key("bank"))).toMatchObject({ reason: "unknown-key" });
    expect(await submit(world.key("robin"))).toMatchObject({
      reason: "unsupported-configuration",
      detail: expect.stringContaining("outbound"),
      outbound: [],
    });
    expect(world.web.requests.some((r) => r.at === "https://robin.example/")).toBe(true);
    expect(runtime["state"].usedApprovals).toEqual({});
    expect(runtime["state"].organisationApprovals).toEqual({});
  });

  it.each([
    "active",
    "down",
    "withdrawn",
    "wrong party",
    "party key",
    "unpublished party key",
    "exact age",
    "active at exact age",
    "expired at exact age",
    "budget",
  ])("checks a statement status of %s", async (failure) => {
    const world = await TrustWorld.create();
    world.accept(bankRoot, robinRoot({ root: WEB.body, actions: [operation.id] }));
    const documents: Record<string, string> = {};
    const f = await fixture(
      world,
      false,
      principal,
      world.web,
      undefined,
      {
        organizations: {
          policy: {
            registrar: WEB.body,
            requiredRoles: {},
            maxStatusAgeSeconds: 300,
            statusClaims: [CLAIM],
          },
          resolver: { resolve: async (id) => documents[id] },
        },
      },
      failure === "budget" ? 3 : undefined,
    );
    const issuer = vi.spyOn(required(f.runtime["inbound"].roots), "issuer");
    documents[WEB.bank] = await signCompact(world.key("body"), "awp-organization-identifier+jws", {
      type: "OrganizationIdentifier",
      id: WEB.bank,
      issuer: WEB.body,
      subject: WEB.bank,
      validFrom: START,
      validUntil,
      keys: [
        { kid: world.key("bank").kid, role: "issuer", subject: WEB.bank },
        { kid: world.key("new").kid, role: "party", subject: WEB.bank },
        { kid: world.key("bankAgent").kid, role: "actor", subject: WEB.bank },
      ],
    });
    if (failure === "party key")
      await world.web.publish(WEB.bank, [
        { key: world.key("bank"), for: "assertionMethod" },
        { key: world.key("new"), for: "assertionMethod" },
        { key: world.key("bankAgent"), for: "authentication" },
      ]);
    if (failure.endsWith("exact age")) world.pass(300);
    const ref = "urn:status:statement";
    if (failure !== "down")
      documents[ref] = await signCompact(
        world.key(
          failure === "wrong party" ? "robin" : failure.endsWith("party key") ? "new" : "bank",
        ),
        "awp-status-list+jws",
        {
          type: "StatusList",
          id: ref,
          issuer: WEB.bank,
          issuedAt: START,
          validUntil: failure === "expired at exact age" ? world.at : validUntil,
          entries: {
            claim:
              failure.startsWith("active") || failure === "wrong party" ? "active" : "withdrawn",
          },
        },
      );
    const item = await f.claim();
    const value = await signCompact(world.key("bank"), TYP.statement, {
      ...unverifiedEvidenceClaim(item),
      status: { ref, id: "claim" },
    });
    const wire = await f.signed(f.message(1, from, [{ ...item, value }]));
    if (failure === "unpublished party key") {
      await f.refused(wire, "unknown-key");
      expect(
        issuer.mock.calls.filter(([q]) => q.kid === world.key("new").kid).map(([q]) => q.role),
      ).toEqual(["party"]);
      return;
    }
    if (failure === "budget") {
      expect(await f.runtime.receive(wire)).toMatchObject({ reason: "bounds-exceeded" });
      expect(issuer).toHaveBeenCalledTimes(3);
      return;
    }
    if (failure.startsWith("active")) {
      expect(await f.runtime.receive(wire)).toMatchObject({ admitted: true });
      const saved = required(
        f.store.load().contextItems[f.message().conversation]?.find((item) => item.issuerAnswer),
      );
      expect(saved.issuerAnswer?.support?.length).toBeGreaterThan(0);
      if (failure === "active at exact age") {
        expect(
          f.runtime["inbound"].assessFactUse(saved, { purpose: PURPOSE, at: world.at }).usable,
        ).toBe(true);
        world.pass(1);
      } else world.pass(301);
      const restarted = await f.make();
      expect(
        restarted["inbound"].assessFactUse(saved, { purpose: PURPOSE, at: world.at }).usable,
      ).toBe(false);
    } else
      await f.refused(
        wire,
        failure === "down" || failure === "expired at exact age"
          ? "lookup-failed"
          : failure === "wrong party"
            ? "unknown-key"
            : "status-withdrawn",
        failure === "down" || failure === "expired at exact age" ? "indeterminate" : "fail",
      );
  });

  it("restores the mandate path from a file checkpoint", async () => {
    const world = await TrustWorld.create();
    const f = await chainFixture(world);
    const dir = mkdtempSync(join(tmpdir(), "roots-mandate-"));
    const open = () => ({
      store: new FileStateStore(join(dir, "state")),
      ledger: new FileLedger(join(dir, "ledger")),
    });
    let runtime = await f.make(open());
    try {
      expect(await runtime.receive(f.wire)).toMatchObject({ admitted: true });
      runtime.close();
      world.accept(bankRoot);
      runtime = await f.make(open());
      const next = { ...f.invocation([], 2), conversation: f.invocation([]).conversation };
      expect(await runtime.receive(await f.signed(next))).toMatchObject({
        reason: "lookup-failed",
      });
      expect(f.resolve).toHaveBeenCalledTimes(2);
    } finally {
      runtime.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  function removeChainDocuments(state: ReturnType<MemoryStateStore["load"]>, id: string) {
    const mandates = required(state.rootEvidence?.mandates);
    const { chain, binding: _binding, ...old } = required(mandates[id]);
    expect(chain?.documents).toHaveLength(2);
    mandates[id] = { ...old, binding: digestOf(old) };
  }

  it("keeps the conversation but drops a saved chain without documents on restart", async () => {
    const world = await TrustWorld.create();
    const f = await chainFixture(world, undefined, true);
    const invoke = (id: number, request: string) => {
      const msg = f.invocation(id === 1 ? [f.chain()] : [], id);
      return f.signed({
        ...msg,
        conversation: f.invocation([]).conversation,
        body: { ...msg.body, input: { subject: WEB.bank, request } },
      } as AnyMessage);
    };
    expect(await f.runtime.receive(await invoke(1, "read"))).toMatchObject({ admitted: true });
    const state = f.store.load();
    const id = f.invocation([]).conversation;
    removeChainDocuments(state, id);
    f.store.save(state);
    const restored = f.store.load();
    expect(restored.conversations[id]).toEqual(state.conversations[id]);
    expect.soft(restored.rootEvidence?.mandates?.[id]).toBeUndefined();
    const plain = await representedFixture(world);
    const restarted = await plain.make({ store: f.store, ledger: f.ledger });
    expect(await restarted.receive(await invoke(2, "write"))).toMatchObject({
      reason: "representation-missing",
    });
  });

  it.each([true, false])("opens a documentless RDF chain with trustRoots=%s", async (enabled) => {
    const world = await TrustWorld.create();
    const f = await chainFixture(world);
    const dir = mkdtempSync(join(tmpdir(), "roots-old-chain-"));
    const path = join(dir, "state");
    const open = () => ({
      store: new FileStateStore(path),
      ledger: new FileLedger(join(dir, "ledger")),
    });
    let files = open();
    try {
      const runtime = await f.make(files);
      expect(await runtime.receive(f.wire)).toMatchObject({ admitted: true });
      const state = files.store.load();
      runtime.close();
      const id = f.invocation([]).conversation;
      removeChainDocuments(state, id);
      // Encode the old snapshot directly, before the current store migrates it.
      writeFileSync(path, new SnapshotMemo().write(state));
      files = open();
      const make = enabled ? f.make : (await fixture(world, true)).make;
      const restarted = await make(files);
      const restored = files.store.load();
      expect(restored.conversations[id]).toEqual(state.conversations[id]);
      expect(restored.rootEvidence?.mandates?.[id]).toBeUndefined();
      if (enabled) {
        const next = { ...f.invocation([], 2), conversation: id };
        expect(await restarted.receive(await f.signed(next))).toMatchObject({
          reason: "representation-missing",
        });
      }
      restarted.close();
    } finally {
      files.store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects a malformed retained mandate on load", async () => {
    const world = await TrustWorld.create();
    const f = await chainFixture(world);
    expect(await f.runtime.receive(f.wire)).toMatchObject({ admitted: true });
    const saved = f.store.load();
    const mandate = required(saved.rootEvidence?.mandates?.[f.invocation([]).conversation]);
    Reflect.set(mandate.issuerAnswer!, "retained", {});
    expect(() => normaliseState(saved)).toThrow("Invalid saved mandate");
  });

  it("checkpoints an ended path when a lookup throws after observing a change", async () => {
    const world = await TrustWorld.create();
    const f = await chainFixture(world);
    expect(await f.runtime.receive(f.wire)).toMatchObject({ admitted: true });
    const restarted = await f.make();
    const roots = required(restarted["inbound"].roots);
    const lookup = roots.issuer.bind(roots);
    await world.web.publish(WEB.robin, [{ key: world.key("new"), for: "assertionMethod" }]);
    vi.spyOn(roots, "issuer").mockImplementationOnce(async (...args) => {
      await lookup(...args);
      throw new Error("lookup interrupted");
    });
    const wire = await f.signed(f.invocation([await f.claim(world.key("robin"), WEB.robin)], 2));
    const before = f.store.load();
    const entries = structuredClone(f.ledger.entries());
    await expect(restarted.receive(wire)).rejects.toThrow("lookup interrupted");
    const saved = f.store.load();
    expect(saved.rootEvidence?.mandates?.[f.invocation([]).conversation]?.ended).toBe(true);
    expect(Object.values(saved.senderWindows ?? {}).flat()).toHaveLength(2);
    expect.soft(saved.ledgerAuditHead).toEqual(before.ledgerAuditHead);
    expect.soft(f.ledger.head()).toEqual(before.ledgerAuditHead);
    expect.soft(f.ledger.entries()).toEqual(entries);
    expect.soft(gateRunProblems(f.events())).toEqual([]);
    await restarted.receive(wire);
    expect(gateRunProblems(f.events())).toEqual([]);
  });

  it("retries after a failed checkpoint on a file ledger already taken back", async () => {
    const world = await TrustWorld.create();
    const f = await chainFixture(world);
    const dir = mkdtempSync(join(tmpdir(), "roots-take-back-"));
    const store = new FileStateStore(join(dir, "state"));
    const ledger = new FileLedger(join(dir, "ledger"));
    const runtime = await f.make({ store, ledger });
    try {
      const roots = required(runtime["inbound"].roots);
      const lookup = roots.issuer.bind(roots);
      vi.spyOn(roots, "issuer").mockImplementationOnce(async (...args) => {
        await lookup(...args);
        throw new Error("lookup interrupted");
      });
      const save = vi.spyOn(store, "save").mockImplementationOnce(() => {
        throw new Error("lost checkpoint");
      });
      const before = f.events().length;
      await expect(runtime.receive(f.wire)).rejects.toThrow("lost checkpoint");
      expect(save).toHaveBeenCalledOnce();
      expect(ledger.head()).toEqual(store.load().ledgerAuditHead);
      expect(ledger.hasIncompleteTail).toBe(false);
      expect(f.events().length).toBe(before);
      expect(await runtime.receive(f.wire)).toMatchObject({ admitted: true });
      expect(gateRunProblems(f.events())).toEqual([]);
    } finally {
      runtime.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("takes back the run if the final authority check throws", async () => {
    const world = await TrustWorld.create();
    const f = await chainFixture(world);
    const roots = required(f.runtime["inbound"].roots);
    const admission = vi.spyOn(roots, "admission");
    const head = f.ledger.head();
    const before = f.events().length;
    for (let i = 0; i < 5; i++) {
      admission.mockImplementationOnce(() => {
        throw new Error("last check interrupted");
      });
      await expect(f.runtime.receive(f.wire)).rejects.toThrow("last check interrupted");
      expect(f.store.load().ledgerAuditHead).toEqual(head);
      expect(f.ledger.head()).toEqual(head);
    }
    expect.soft(f.events().length).toBe(before);
    const restarted = await f.make();
    expect(await restarted.receive(f.wire)).toMatchObject({ admitted: true });
    expect(f.events().find((e) => e.kind === "decision")?.gateRun).toBe(head.seq + 1);
    expect(gateRunProblems(f.events())).toEqual([]);
  });

  it("ends a saved mandate when an earlier register denies its second signer", async () => {
    const world = await TrustWorld.create();
    const f = await chainFixture(world);
    const scope = { actions: [operation.id], claimTypes: [CLAIM, "balance"] };
    world.accept(bankRoot, acceptedRoot({ ...scope, root: WEB.body }), acceptedRoot(scope));
    await world.web.reply(WEB.robin, world.reply("root", "robin"));
    expect(await f.runtime.receive(f.wire)).toMatchObject({ admitted: true });
    const restarted = await f.make();
    const roots = required(restarted["inbound"].roots);
    const saved = required(
      restarted["state"].rootEvidence?.mandates?.[f.invocation([]).conversation],
    );
    const path = required(saved.support.find(({ question }) => question.party === WEB.robin));
    expect(path.result.authority.root?.id).toBe(WEB.root);
    await world.web.reply(WEB.robin, world.reply("body", "robin", { status: "withdrawn" }));
    const other = { ...path.question, actions: [], claimTypes: [CLAIM] };
    expect((await roots.issuer(other, WEB.robin)).result.reason).toBe("source-not-authoritative");
    expect(roots.ended(path)).toBe(true);
    const next = { ...f.invocation([], 2), conversation: f.invocation([]).conversation };
    expect(await restarted.receive(await f.signed(next))).toMatchObject({
      reason: "lookup-failed",
    });
    expect(f.store.load().rootEvidence?.mandates?.[next.conversation]?.ended).toBe(true);
  });

  it("asks again about a saved mandate that waits for an earlier register", async () => {
    const world = await TrustWorld.create();
    const f = await chainFixture(world);
    const scope = { actions: [operation.id], claimTypes: [CLAIM, "balance"] };
    world.accept(bankRoot, acceptedRoot({ ...scope, root: WEB.body }), acceptedRoot(scope));
    await world.web.reply(WEB.robin, world.reply("root", "robin"));
    expect(await f.runtime.receive(f.wire)).toMatchObject({ admitted: true });
    const { conversation } = f.invocation([]);
    const roots = required(f.runtime["inbound"].roots);
    const saved = required(f.runtime["state"].rootEvidence?.mandates?.[conversation]);
    const path = required(saved.support.find(({ question }) => question.party === WEB.robin));
    world.web.outage(WEB.body, "down");
    await roots.issuer({ ...path.question, askAgain: true }, WEB.robin);
    expect(roots.current(path)).toMatchObject({ reason: "lookup-failed" });
    const send = async (runtime: typeof f.runtime, sequence: number) =>
      runtime.receive(await f.signed({ ...f.invocation([], sequence), conversation }));
    expect(await send(f.runtime, 2)).toMatchObject({ reason: "lookup-failed" });
    const restarted = await f.make();
    expect(await send(restarted, 3)).toMatchObject({ reason: "lookup-failed" });
    world.web.outage(WEB.body, undefined);
    // The mandate holds again. Only the conversation has no place for a second request.
    expect(await send(restarted, 4)).toMatchObject({ reason: "protocol-violation" });
    const state = f.store.load().rootEvidence;
    expect(state?.waiting).toBeUndefined();
    expect(state?.mandates?.[conversation]?.ended).toBeUndefined();
  });

  it("lets a message go on when the earlier register accepts, and gives its denial otherwise", async () => {
    const world = await TrustWorld.create();
    const f = await chainFixture(world);
    const scope = { actions: [operation.id], claimTypes: [CLAIM, "balance"] };
    world.accept(bankRoot, acceptedRoot({ ...scope, root: WEB.body }), acceptedRoot(scope));
    await world.web.reply(WEB.robin, world.reply("root", "robin"));
    expect(await f.runtime.receive(f.wire)).toMatchObject({ admitted: true });
    const { conversation } = f.invocation([]);
    const roots = required(f.runtime["inbound"].roots);
    const saved = required(f.runtime["state"].rootEvidence?.mandates?.[conversation]);
    const path = required(saved.support.find(({ question }) => question.party === WEB.robin));
    world.web.outage(WEB.body, "down");
    await roots.issuer({ ...path.question, askAgain: true }, WEB.robin);
    world.web.outage(WEB.body, undefined);
    const send = async (sequence: number) =>
      f.runtime.receive(await f.signed({ ...f.invocation([], sequence), conversation }));
    const reply = (more = {}) => world.web.reply(WEB.robin, world.reply("body", "robin", more));
    await reply();
    // Only the conversation has no place for a second request.
    expect(await send(2)).toMatchObject({ reason: "protocol-violation" });
    expect(roots.current(path)).toMatchObject({ reason: "lookup-failed" });
    expect(f.store.load().rootEvidence?.waiting).toBeDefined();
    await reply({ status: "suspended" });
    expect(await send(3)).toMatchObject({ reason: "source-not-authoritative" });
  });

  it("refuses another message after a saved mandate signer is blocked", async () => {
    const world = await TrustWorld.create();
    const f = await chainFixture(world);
    expect(await f.runtime.receive(f.wire)).toMatchObject({ admitted: true });
    const restarted = await f.make();
    world.set({
      policy: {
        ...world.settings.policy,
        blockedKeys: [{ kid: world.key("robin").kid, from: START }],
      },
    });
    const next = { ...f.invocation([], 2), conversation: f.invocation([]).conversation };
    expect(await restarted.receive(await f.signed(next))).toMatchObject({ reason: "prohibited" });
    expect(f.resolve).toHaveBeenCalledTimes(2);
  });

  it("compacts the saved mandate with its closed conversation", async () => {
    const world = await TrustWorld.create();
    const f = await chainFixture(world);
    expect(await f.runtime.receive(f.wire)).toMatchObject({ admitted: true });
    const state = f.store.load();
    const id = f.invocation([]).conversation;
    state.conversations[id] = { ...state.conversations[id]!, phase: "completed" };
    state.seen = {};
    compactState(
      state,
      START,
      { ...DEFAULT_RETENTION, maxClosedConversations: 0 },
      {
        trackHandOff: false,
        maxClockSkewMs: 0,
      },
    );
    expect(state.conversations[id]).toBeUndefined();
    expect(state.rootEvidence?.mandates?.[id]).toBeUndefined();
  });

  it.each([
    "subject",
    "request",
    "permitted request",
  ])("checks the saved chain against the current %s", async (field) => {
    const world = await TrustWorld.create();
    const f = await chainFixture(world, undefined, true);
    const invoke = (id: number, input: Record<string, string>) => {
      const msg = f.invocation(id === 1 ? [f.chain()] : [], id);
      return f.signed({
        ...msg,
        conversation: f.invocation([]).conversation,
        body: { ...msg.body, input },
      } as AnyMessage);
    };
    const input = { subject: WEB.bank, request: "read" };
    expect(await f.runtime.receive(await invoke(1, input))).toMatchObject({ admitted: true });
    const saved = required(f.store.load().rootEvidence?.mandates?.[f.invocation([]).conversation]);
    expect(saved.chain).toMatchObject({ subject: WEB.bank, action: "read" });
    const restarted = await f.make();
    const changed =
      field === "subject"
        ? { subject: WEB.robin }
        : { request: field === "request" ? "write" : "inspect" };
    await restarted.receive(await invoke(2, { ...input, ...changed }));
    expect(
      f
        .events()
        .filter((e) => e.check === "authority")
        .at(-1),
    ).toMatchObject(
      field === "permitted request"
        ? { verdict: "pass" }
        : { verdict: "fail", reason: "representation-out-of-scope" },
    );
    expect(f.resolve).toHaveBeenCalledTimes(2);
  });

  it("uses a saved mandate before the conversation protocol checks the next message", async () => {
    const world = await TrustWorld.create();
    const f = await chainFixture(world);
    expect(await f.runtime.receive(f.wire)).toMatchObject({ admitted: true });
    const restarted = await f.make();
    const before = world.web.requests.length;
    const next = { ...f.invocation([], 2), conversation: f.invocation([]).conversation };
    expect(await restarted.receive(await f.signed(next))).toMatchObject({
      reason: "protocol-violation",
    });
    expect(f.events().filter((e) => e.check === "authority")).toHaveLength(2);
    expect(
      f
        .events()
        .filter((e) => e.check === "authority")
        .at(-1)?.verdict,
    ).toBe("pass");
    expect(
      world.web.requests.slice(before).some((r) => r.at.startsWith("https://robin.example/")),
    ).toBe(false);
    expect(f.resolve).toHaveBeenCalledTimes(2);
    expect(f.onInvoke).toHaveBeenCalledOnce();
  });

  it("rechecks the saved second signer after restart without fetching it", async () => {
    const world = await TrustWorld.create();
    const f = await chainFixture(world);
    expect(await f.runtime.receive(f.wire)).toMatchObject({ admitted: true });
    world.accept(bankRoot);
    const restarted = await f.make();
    const before = world.web.requests.length;
    const next = { ...f.invocation([], 2), conversation: f.invocation([]).conversation };
    expect(await restarted.receive(await f.signed(next))).toMatchObject({
      disposition: "rejected",
      reason: "lookup-failed",
      outbound: [],
    });
    expect(
      world.web.requests.slice(before).some((r) => r.at.startsWith("https://robin.example/")),
    ).toBe(false);
    expect(f.resolve).toHaveBeenCalledTimes(2);
    expect(f.onInvoke).toHaveBeenCalledOnce();
  });
});

describe("inbound trust roots", () => {
  it("refuses a signed claim to speak for a bank before lookup", async () => {
    const world = await TrustWorld.create();
    world.accept(acceptedRoot({ actions: [operation.id] }));
    const f = await fixture(world);
    expect(await f.runtime.receive(await f.signed(f.message(1, delegated)))).toMatchObject({
      reason: "unsupported-configuration",
      disposition: "rejected",
      outbound: [],
    });
    expect(world.web.requests).toEqual([]);
    expect(f.onInvoke).not.toHaveBeenCalled();
  });

  it.each([
    "compact",
    "document",
  ])("resolves a %s sender and issuer before admission", async (format) => {
    const world = await TrustWorld.create();
    world.accept(acceptedRoot({ actions: [operation.id] }));
    const f = await fixture(world);
    const msg = f.message(1, from, [await f.claim()]);
    const key = world.key("bankAgent");
    const wire = format === "compact" ? await f.signed(msg) : await f.document(msg);
    expect(await f.runtime.receive(wire)).toMatchObject({
      disposition: "accepted",
      admitted: true,
    });
    expect(f.onInvoke).toHaveBeenCalledOnce();
    const checks = f.events().filter((e) => e.resolution);
    expect(checks).toContainEqual(
      expect.objectContaining({
        check: "integrity",
        verdict: "pass",
        resolution: expect.objectContaining({
          identity: expect.objectContaining({
            question: { identifier: WEB.bank, role: "actor", kid: key.kid },
            method: expect.objectContaining({ kid: key.kid, alg: "EdDSA" }),
          }),
          authority: expect.objectContaining({
            question: expect.objectContaining({
              party: WEB.bank,
              purpose: PURPOSE,
              claimTypes: [CLAIM],
              actions: [operation.id],
            }),
          }),
          checkedAt: START,
          reuseUntil: expect.any(String),
        }),
      }),
    );
    expect(checks).toContainEqual(
      expect.objectContaining({
        check: "source",
        verdict: "pass",
        resolution: expect.objectContaining({
          identity: expect.objectContaining({
            question: { identifier: WEB.bank, role: "issuer", kid: world.key("bank").kid },
          }),
        }),
      }),
    );
    expect(world.settings.continuity.map((k) => k.role)).toEqual(
      expect.arrayContaining(["actor", "issuer"]),
    );
    expect(world.web.requests.filter((r) => r.at === "https://northbank.example/")).toHaveLength(1);
  });

  it.each([
    ["no route", "source-unknown"],
    ["missing key", "unknown-key"],
    ["wrong relationship", "sender-key-mismatch"],
    ["bad delegation", "evidence-invalid"],
    ["suspended", "source-not-authoritative"],
    ["withdrawn", "status-withdrawn"],
    ["blocked", "prohibited"],
    ["conflict", "indeterminate-policy"],
  ])("refuses %s even with an old pin", async (failure, reason) => {
    const world = await TrustWorld.create();
    world.accept(acceptedRoot({ actions: [operation.id] }));
    const f = await fixture(world);
    if (failure === "no route") world.accept();
    if (failure === "missing key")
      await world.web.publish(WEB.bank, [{ key: world.key("bank"), for: "assertionMethod" }]);
    if (failure === "wrong relationship")
      await world.web.publish(WEB.bank, [{ key: world.key("bankAgent"), for: "assertionMethod" }]);
    if (failure === "bad delegation") world.web.present(WEB.root, WEB.bank, ["bad"]);
    if (failure === "suspended") await world.says("register", "bank", { status: "suspended" });
    if (failure === "withdrawn") await world.says("root", "register", { status: "withdrawn" });
    if (failure === "blocked")
      world.set({
        policy: {
          ...world.settings.policy,
          blockedKeys: [{ kid: world.key("bankAgent").kid, from: START }],
        },
      });
    if (failure === "conflict")
      await world.web.reply(
        WEB.bank,
        world.reply("register", "bank"),
        world.reply("register", "bank", { keys: [world.key("other")] }),
      );
    await f.refused(await f.signed(), reason, failure === "conflict" ? "indeterminate" : "fail");
  });

  it("treats an outage as a first delivery on retry", async () => {
    const world = await TrustWorld.create();
    world.accept(direct);
    const f = await fixture(world);
    const wire = await f.signed(f.message(1, robin), world.key("robinAgent"));
    world.web.outage(WEB.robin, "down");
    await f.refused(wire, "lookup-failed", "indeterminate");
    world.web.outage(WEB.robin, undefined);
    expect(await f.runtime.receive(wire)).toMatchObject({
      disposition: "accepted",
      admitted: true,
    });
    expect(f.onInvoke).toHaveBeenCalledOnce();
  });

  it.each([
    WEB.robin,
    WEB.sam,
  ])("checks a continuity update for %s before admission", async (identifier) => {
    const world = await TrustWorld.create();
    world.accept(direct, acceptedRoot({ actions: [operation.id] }));
    const f = await fixture(world);
    const received = await f.signed(
      f.message(1, robin, [await f.claim()]),
      world.key("robinAgent"),
    );
    const record = [
      { ...world.key("new"), identifier, role: "actor" as const, lastVerified: START },
    ];
    const begin = world.web.begin.bind(world.web);
    vi.spyOn(world.web, "begin").mockImplementation((sender) => {
      const lookup = begin(sender);
      return {
        ...lookup,
        async replies(issuer, party) {
          if (party === WEB.bank) world.set({ continuity: record });
          return lookup.replies(issuer, party);
        },
      };
    });
    if (identifier === WEB.robin) {
      expect(await f.runtime.receive(received)).toMatchObject({
        disposition: "rejected",
        reason: "lookup-failed",
        outbound: [],
      });
      expect(f.events()).toContainEqual(
        expect.objectContaining({ verdict: "indeterminate", reason: "lookup-failed" }),
      );
      expect(f.runtime.admittedFacts()).toEqual([]);
      expect(f.store.load().rootEvidence?.pendingContinuity).toBeUndefined();
      expect(world.settings.continuity).toEqual(record);
      expect(f.onInvoke).not.toHaveBeenCalled();
    } else {
      expect(await f.runtime.receive(received)).toMatchObject({ admitted: true });
      expect(f.onInvoke).toHaveBeenCalledOnce();
      expect(world.settings.continuity).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ identifier, kid: record[0]?.kid }),
          expect.objectContaining({ identifier: WEB.robin, kid: world.key("robinAgent").kid }),
        ]),
      );
    }
  });

  it.each([
    false,
    true,
  ])("checks a changed key before asking the principal (%s)", async (principalDecides) => {
    const world = await TrustWorld.create();
    world.accept(direct);
    world.set({ domain: { principalDecides } });
    const f = await fixture(world);
    const old = world.key("robinAgent");
    const next = world.key("new");
    expect(await f.runtime.receive(await f.signed(f.message(1, robin), old))).toMatchObject({
      admitted: true,
    });
    const record = world.settings.continuity;
    world.pass(1);
    await world.web.publish(WEB.robin, [
      { key: world.key("robin"), for: "assertionMethod" },
      { key: next, for: "authentication" },
    ]);
    const wire = await f.signed(f.message(2, robin), next);
    if (!principalDecides) await f.refused(wire, "source-unknown");
    else {
      expect(await f.runtime.receive(wire)).toMatchObject({
        disposition: "pending-approval",
        reason: "source-unknown",
        outbound: [],
      });
      const question = f.events().find((e) => e.kind === "ask-principal")?.chat?.text;
      expect(question).toContain(old.kid);
      expect(question).toContain(next.kid);
      expect(question).toContain(START);
      expect(Object.keys(f.runtime.pendingTrustRequests())).toHaveLength(1);
    }
    expect(world.settings.continuity).toEqual(record);
    expect(f.onInvoke).toHaveBeenCalledOnce();
  });

  it("keeps sender and issuer keys separate in both directions", async () => {
    const world = await TrustWorld.create();
    world.accept(acceptedRoot({ actions: [operation.id] }));
    const f = await fixture(world);
    await f.refused(await f.signed(f.message(), world.key("bank")), "sender-key-mismatch");
    await f.refused(
      await f.signed(f.message(2, from, [await f.claim(world.key("bankAgent"))])),
      "unknown-key",
    );
  });

  it("honours a block made during the lookup", async () => {
    const world = await TrustWorld.create();
    world.accept(direct);
    const f = await fixture(world);
    const begin = world.web.begin.bind(world.web);
    vi.spyOn(world.web, "begin").mockImplementation((sender) => {
      const lookup = begin(sender);
      return {
        ...lookup,
        async document(address) {
          const doc = await lookup.document(address);
          world.set({
            policy: {
              ...world.settings.policy,
              blockedKeys: [{ kid: world.key("robinAgent").kid, from: START }],
            },
          });
          return doc;
        },
      };
    });
    await f.refused(await f.signed(f.message(1, robin), world.key("robinAgent")), "prohibited");
  });

  it("ignores a key and address supplied by the message and bounds requests before lookup", async () => {
    const world = await TrustWorld.create();
    world.accept(direct);
    const f = await fixture(world);
    const key = world.key("other");
    const msg = f.message(1, robin);
    await f.refused(
      await f.signed(
        {
          ...msg,
          body: { ...msg.body, input: { jwk: key.publicJwk, jku: WEB.bank } },
        } as AnyMessage,
        key,
      ),
      "unknown-key",
    );
    expect(world.web.requests.map((r) => r.at)).toEqual([
      "https://robin.example/",
      "https://robin.example/",
    ]);
    world.web.requests.length = 0;
    expect(
      await f.runtime.receive(
        await f.signed({ ...msg, evidence: Array(100).fill(await f.claim()) }, key),
      ),
    ).toMatchObject({ reason: "bounds-exceeded" });
    expect(
      await f.runtime.receive(await f.signed({ ...msg, configuration: CONFIG_WEBID }, key)),
    ).toMatchObject({ reason: "unsupported-configuration" });
    expect(world.web.requests).toEqual([]);
  });

  it("isolates two principals using the same dereferencer", async () => {
    const world = await TrustWorld.create();
    world.accept(direct);
    const f = await fixture(world);
    const other = await TrustWorld.create();
    other.accept();
    const identity = { name: "other", actor: "urn:agent:other", party: "urn:party:other" };
    const g = await fixture(other, false, identity, world.web);
    const wire = await f.signed(f.message(1, robin), world.key("robinAgent"));
    expect(await f.runtime.receive(wire)).toMatchObject({ admitted: true });
    await g.refused(await g.signed(g.message(1, robin), world.key("robinAgent")), "source-unknown");
    expect(other.settings.continuity).toEqual([]);
  });

  it("requires an independently verified proof before holding an unknown sender", async () => {
    const world = await TrustWorld.create();
    world.accept();
    world.set({ domain: { principalDecides: true } });
    const f = await fixture(world);
    const wire = await f.signed();
    await f.refused({ ...wire, jws: wire.jws.replace(/\.[^.]+$/, ".bad") }, "bad-signature");
    expect(f.runtime.pendingTrustRequests()).toEqual({});
    expect(await f.runtime.receive(wire)).toMatchObject({
      disposition: "pending-approval",
      reason: "source-unknown",
    });
    const [id] = Object.keys(f.runtime.pendingTrustRequests());
    expect(await f.runtime.submitTrustDecision(required(id), "unverified")).toMatchObject({
      reason: "unsupported-configuration",
    });
    expect(world.settings.continuity).toEqual([]);
  });

  it("checks the sender again if an issuer lookup changes policy", async () => {
    const world = await TrustWorld.create();
    world.accept(direct, acceptedRoot({ actions: [operation.id] }));
    const f = await fixture(world);
    const begin = world.web.begin.bind(world.web);
    vi.spyOn(world.web, "begin").mockImplementation((sender) => {
      if (world.web.requests.length > 0)
        world.set({
          policy: {
            ...world.settings.policy,
            blockedKeys: [{ kid: world.key("robinAgent").kid, from: START }],
          },
        });
      return begin(sender);
    });
    await f.refused(
      await f.signed(f.message(1, robin, [await f.claim()]), world.key("robinAgent")),
      "prohibited",
      "fail",
      WEB.robin,
    );
  });

  it("does not save even the sender when an issuer is unreachable", async () => {
    const world = await TrustWorld.create();
    world.accept(direct, acceptedRoot({ actions: [operation.id] }));
    const f = await fixture(world);
    world.web.outage(WEB.register, "down");
    const wire = await f.signed(f.message(1, robin, [await f.claim()]), world.key("robinAgent"));
    await f.refused(wire, "lookup-failed", "indeterminate");
    world.web.outage(WEB.register, undefined);
    expect(await f.runtime.receive(wire)).toMatchObject({ admitted: true });
  });

  it("refuses an outbound request without a purpose", async () => {
    const world = await TrustWorld.create();
    const f = await fixture(world);
    expect(
      await f.runtime.startInvocation({
        peer: { actor: WEB.bankAgent, party: WEB.bank },
        operation,
        input: {},
        basis: { kind: "public" },
        models: [],
        configuration: CONFIG_ED25519,
        discover: false,
      }),
    ).toMatchObject({ disposition: "rejected", reason: "unsupported-configuration", outbound: [] });
  });

  it("lets the handler check the admitted proof and its exact authority", async () => {
    const world = await TrustWorld.create();
    world.accept(acceptedRoot({ actions: [operation.id] }));
    const f = await fixture(world);
    const item = await f.claim();
    f.onInvoke.mockImplementationOnce(async (ctx) => {
      const options = { typ: TYP.statement, role: "issuer" as const, schema: claimSchema };
      expect((await ctx.verify(item.value, options)).verification.outcome).toBe("valid");
      await expect(ctx.verify(item.value, { ...options, role: "actor" })).rejects.toMatchObject({
        reason: "unsupported-configuration",
      });
      const query = { source: WEB.bank, claimType: CLAIM, subject: WEB.bank };
      expect(ctx.assessSource(query).outcome).toBe("accepted");
      expect(ctx.assessSource({ ...query, subject: WEB.robin }).outcome).toBe("not-accepted");
      return { type: "none" };
    });
    const wire = await f.signed(f.message(1, from, [item]));
    expect(await f.runtime.receive(wire)).toMatchObject({ admitted: true });
    const context = required(f.onInvoke.mock.calls[0])[0];
    // Outside the receive, the proof no longer has a live resolver.
    await expect(
      context.verify(item.value, { typ: TYP.statement, role: "issuer", schema: claimSchema }),
    ).rejects.toMatchObject({ reason: "unsupported-configuration" });
  });

  it("does not admit a batch with a second untrusted issuer", async () => {
    const world = await TrustWorld.create();
    world.accept(acceptedRoot({ actions: [operation.id] }));
    const f = await fixture(world);
    const first = await f.claim();
    const second = await f.claim(world.key("robin"), WEB.robin);
    await f.refused(await f.signed(f.message(1, from, [first, second])), "source-unknown");
  });

  it("requires the operation and each claim kind to be inside the sender scope", async () => {
    const world = await TrustWorld.create();
    world.accept(acceptedRoot({ actions: [operation.id], claimTypes: [] }));
    const f = await fixture(world);
    await f.refused(await f.signed(f.message(1, from, [await f.claim()])), "source-unknown");
    world.accept(acceptedRoot());
    await f.refused(await f.signed(), "source-unknown");
  });

  it("does not accept a sender's key for a direct issuer even when both uses are listed", async () => {
    const world = await TrustWorld.create();
    world.accept(direct);
    const f = await fixture(world);
    const key = world.key("robin");
    await world.web.publish(WEB.robin, [
      { key, for: "authentication" },
      { key, for: "assertionMethod" },
    ]);
    const sender = { actor: WEB.robin, onBehalfOf: WEB.robin };
    await f.refused(
      await f.signed(f.message(1, sender, [await f.claim(key, WEB.robin)]), key),
      "sender-key-mismatch",
    );
  });

  it.each([
    "before",
    "after",
  ])("retries continuity when the host throws %s writing", async (when) => {
    const world = await TrustWorld.create();
    world.accept(direct);
    world.set({ domain: { principalDecides: true } });
    const f = await fixture(world);
    const old = world.key("robinAgent");
    const next = world.key("new");
    const save = world.set.bind(world);
    const writes = vi.spyOn(world, "set").mockImplementationOnce((update) => {
      expect.soft(f.events().at(-1)).toMatchObject({ kind: "decision", outcome: "admit" });
      if (when === "after") save(update);
      throw new Error("continuity unavailable");
    });
    await expect(f.runtime.receive(await f.signed(f.message(1, robin), old))).rejects.toThrow(
      "continuity unavailable",
    );
    expect(gateRunProblems(f.events())).toEqual([]);
    expect(f.store.load().seen[f.message().id]?.disposition).toBe("processing");
    expect(f.store.load().rootEvidence?.pendingContinuity).toEqual([
      expect.objectContaining({ role: "actor", kid: old.kid }),
    ]);
    expect(f.onInvoke).not.toHaveBeenCalled();
    expect(world.settings.continuity).toHaveLength(when === "after" ? 1 : 0);
    await world.web.publish(WEB.robin, [
      { key: world.key("robin"), for: "assertionMethod" },
      { key: next, for: "authentication" },
    ]);
    const changed = await f.signed(f.message(2, robin), next);
    const head = f.ledger.head();
    const dir = mkdtempSync(join(tmpdir(), "roots-continuity-"));
    try {
      const store = new FileStateStore(join(dir, "state"));
      store.save(f.store.load());
      expect(store.load()).toEqual(f.store.load());
      f.store.save(store.load());
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    writes.mockImplementationOnce(() => {
      throw new Error("still unavailable");
    });
    await expect(f.runtime.receive(changed)).rejects.toThrow("still unavailable");
    expect(f.ledger.head()).toEqual(head);
    writes.mockImplementationOnce(() => {
      throw new Error("still unavailable");
    });
    await expect(f.make()).rejects.toThrow("still unavailable");
    const restarted = await f.make();
    expect(writes).toHaveBeenCalledTimes(4);
    expect(writes.mock.calls[3]).toEqual(writes.mock.calls[0]);
    expect(f.store.load().rootEvidence?.pendingContinuity).toBeUndefined();
    expect(world.settings.continuity).toHaveLength(1);
    expect(await restarted.receive(changed)).toMatchObject({
      disposition: "pending-approval",
      reason: "source-unknown",
    });
    expect(f.onInvoke).not.toHaveBeenCalled();
  });

  it("commits continuity and facts before dispatch even when the reply is refused", async () => {
    const world = await TrustWorld.create();
    world.accept(direct, acceptedRoot({ actions: [operation.id] }));
    world.set({ domain: { principalDecides: true } });
    const f = await fixture(world);
    const old = world.key("robinAgent");
    f.onInvoke.mockImplementationOnce(async () => {
      expect(world.settings.continuity).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ role: "actor", kid: old.kid }),
          expect.objectContaining({ role: "issuer", kid: world.key("bank").kid }),
        ]),
      );
      expect(f.runtime["gateMemory"].facts.size).toBe(1);
      expect(Object.values(f.store.load().contextItems).flat()).toContainEqual(
        expect.objectContaining({ kind: "statement", id: "urn:claim:registration" }),
      );
      world.accept(acceptedRoot({ actions: [operation.id] }));
      return { type: "deliver", output: {} };
    });
    const wire = await f.signed(f.message(1, robin, [await f.claim()]), old);
    expect(await f.runtime.receive(wire)).toMatchObject({
      admitted: true,
      reason: "source-unknown",
    });
    world.accept(direct, acceptedRoot({ actions: [operation.id] }));
    const next = world.key("new");
    await world.web.publish(WEB.robin, [
      { key: world.key("robin"), for: "assertionMethod" },
      { key: next, for: "authentication" },
    ]);
    expect(await f.runtime.receive(await f.signed(f.message(2, robin), next))).toMatchObject({
      disposition: "pending-approval",
      reason: "source-unknown",
    });
    expect(f.onInvoke).toHaveBeenCalledOnce();
  });

  it("closes the held delivery retry in its own run on a late veto", async () => {
    const world = await TrustWorld.create();
    world.accept();
    world.set({ domain: { principalDecides: true } });
    const f = await fixture(world);
    const wire = await f.signed();
    expect(await f.runtime.receive(wire)).toMatchObject({ disposition: "pending-approval" });
    const start = f.events().length;
    const head = f.ledger.entries().length;
    world.accept(acceptedRoot({ actions: [operation.id] }));
    const roots = required(f.runtime["inbound"].roots);
    const admission = roots.admission.bind(roots);
    vi.spyOn(roots, "admission").mockImplementationOnce((paths) => {
      world.set({
        policy: {
          ...world.settings.policy,
          blockedKeys: [{ kid: world.key("bankAgent").kid, from: START }],
        },
      });
      return admission(paths);
    });
    expect(await f.runtime.receive(wire)).toMatchObject({ reason: "prohibited" });
    expect(gateRunProblems(f.events())).toEqual([]);
    for (const events of [
      f.events().slice(start),
      f.ledger
        .entries()
        .slice(head)
        .map((e) => e.record),
    ]) {
      const checks = events.filter((e) => e.check);
      expect(checks.at(-1)?.check).toBe("fitness");
      expect(events.filter((e) => e.gateRun !== undefined && e.outcome)).toMatchObject([
        {
          gateRun: checks[0]?.gateRun,
          outcome: "refuse",
          reason: "prohibited",
          resolution: expect.objectContaining({ answer: "prohibited" }),
        },
      ]);
      expect(checks.every((e) => e.gateRun === checks[0]?.gateRun)).toBe(true);
    }
  });

  it("expires idle conversations in the admission checkpoint", async () => {
    const world = await TrustWorld.create();
    world.accept(acceptedRoot({ actions: [operation.id] }));
    const f = await fixture(world);
    const runtime = await f.make({ limits: { maxOpenConversations: 1, conversationTtlMs: 1000 } });
    expect(await runtime.receive(await f.signed())).toMatchObject({ admitted: true });
    world.pass(2);
    const wire = await f.signed(f.message(2));
    vi.spyOn(f.store, "save").mockImplementationOnce(() => {
      throw new Error("lost checkpoint");
    });
    await expect(runtime.receive(wire)).rejects.toThrow("lost checkpoint");
    expect(runtime.conversation(f.message().conversation)?.phase).toBe("invoked");
    expect(f.store.load().conversations[f.message().conversation]?.phase).toBe("invoked");
    expect(await runtime.receive(wire)).toMatchObject({ admitted: true });
    expect(f.store.load().conversations[f.message().conversation]).toMatchObject({
      phase: "expired",
      closedReason: "ttl",
    });
    expect(f.store.load().conversations[f.message(2).conversation]?.phase).toBe("invoked");
  });

  it.each([
    "sender",
    "issuer",
    "register",
    "root",
    "expiry",
    "store",
    "policy",
  ])("discards staged facts on a late %s change", async (change) => {
    const world = await TrustWorld.create();
    world.accept(direct, acceptedRoot({ actions: [operation.id] }));
    const f = await fixture(world);
    const roots = required(f.runtime["inbound"].roots);
    const admission = roots.admission.bind(roots);
    vi.spyOn(roots, "admission").mockImplementationOnce((paths) => {
      if (change === "expiry") world.pass(86400);
      else if (change === "store") world.accept();
      else if (change === "register")
        world.set({
          policy: {
            ...world.settings.policy,
            ownList: [{ party: WEB.register, tasks: [], block: true }],
          },
        });
      else if (change === "policy")
        world.set({
          policy: { ...world.settings.policy, ownList: [{ party: WEB.bank, tasks: [] }] },
        });
      else
        world.set({
          policy: {
            ...world.settings.policy,
            blockedKeys: [
              {
                kid: world.key(
                  change === "sender" ? "robinAgent" : change === "root" ? "root" : "bank",
                ).kid,
                from: START,
              },
            ],
          },
        });
      return admission(paths);
    });
    const wire = await f.signed(f.message(1, robin, [await f.claim()]), world.key("robinAgent"));
    const blocked = ["issuer", "sender", "root", "register"].includes(change);
    expect(await f.runtime.receive(wire)).toMatchObject({
      disposition: "rejected",
      reason: blocked ? "prohibited" : "lookup-failed",
      outbound: [],
    });
    expect(f.events().some((e) => e.outcome === "admit" || e.kind === "store")).toBe(false);
    expect(f.runtime["gateMemory"].facts.size).toBe(0);
    expect(f.runtime["gateMemory"].contexts).toEqual({});
    expect(f.onInvoke).not.toHaveBeenCalled();
    expect(world.settings.continuity).toEqual([]);
    const state = f.store.load();
    expect(state.conversations).toEqual({});
    expect(state.domain["_purpose:" + f.message().conversation]).toBeUndefined();
    expect(state.recordMessages).toEqual({});
    // CORE-IN-2a: the message was evaluated, so other content under its id is a conflict.
    expect(Object.keys(state.seen)).toEqual([JSON.stringify([WEB.robin, f.message().id])]);
    expect(f.ledger.entries().some((e) => e.record.type === "message-in")).toBe(false);
    for (const events of [f.events(), f.ledger.entries().map((e) => e.record)]) {
      const checks = events.filter((e) => e.check);
      expect(checks.filter((e) => e.check === "integrity")).toHaveLength(1);
      expect(events.filter((e) => e.gateRun !== undefined && e.outcome)).toMatchObject([
        {
          gateRun: checks[0]?.gateRun,
          outcome: "refuse",
          reason: blocked ? "prohibited" : "lookup-failed",
          resolution: expect.anything(),
        },
      ]);
      expect(checks.every((e) => e.gateRun === checks[0]?.gateRun)).toBe(true);
    }
    if (change === "sender") {
      expect(await f.runtime.receive(await f.signed())).toMatchObject({ admitted: true });
    }
  });

  it.each([
    ["admit", undefined],
    ["hold", "source-unknown"],
    ["issuer hold", "source-unknown"],
    ["ask-more", "evidence-missing"],
    ["issuer refusal", "source-unknown"],
    ["excluded issuer", "source-not-authoritative"],
    ["issuer outage", "lookup-failed"],
    ["sender outage", "lookup-failed"],
    ["bad carriage", "malformed"],
    ["replay", undefined],
    ["unsupported sender", "unsupported-configuration"],
    ["reject after integrity", "unsupported-configuration"],
    ["reject after dispatch", "unsupported-configuration"],
    ["late veto", "prohibited"],
    ["late outage", "lookup-failed"],
    ["rate limit", "bounds-exceeded"],
  ] as const)("checkpoints %s before a later failed admission", async (outcome, reason) => {
    const world = await TrustWorld.create();
    const root = acceptedRoot({ actions: [operation.id] });
    world.accept(...(outcome === "hold" ? [] : [root]));
    world.set({ domain: { principalDecides: outcome === "hold" || outcome === "issuer hold" } });
    const f = await fixture(world, false, principal, world.web, undefined, {
      ...(outcome === "ask-more" && { actionClaims: [{ action: operation.id, claims: [CLAIM] }] }),
      ...(outcome === "excluded issuer" && { claimSources: { [CLAIM]: [] } }),
    });
    const runtime =
      outcome === "rate limit"
        ? await f.make({ limits: { maxMessagesPerSenderWindow: 1 } })
        : f.runtime;
    let msg = f.message();
    if (outcome === "issuer hold")
      msg = f.message(1, from, [await f.claim(world.key("robin"), WEB.robin)]);
    if (outcome === "issuer refusal")
      msg = f.message(1, from, [await f.claim(), await f.claim(world.key("robin"), WEB.robin)]);
    if (outcome === "excluded issuer" || outcome === "issuer outage")
      msg = f.message(1, from, [await f.claim()]);
    if (outcome === "issuer outage") world.web.outage(WEB.register, "down");
    if (outcome === "sender outage") world.web.outage(WEB.bank, "down");
    if (outcome === "unsupported sender") msg = f.message(1, delegated);
    if (outcome === "reject after integrity")
      msg = {
        ...msg,
        body: { ...msg.body, operation: { ...operation, version: "0.2" } },
      } as AnyMessage;
    if (outcome === "reject after dispatch") {
      f.onInvoke.mockImplementationOnce(async (ctx) => {
        ctx.record({ type: "handler-note" });
        await ctx.verify("unknown", { typ: TYP.statement, role: "issuer", schema: claimSchema });
        return { type: "none" };
      });
    }
    const policy = world.settings.policy;
    if (outcome === "late veto" || outcome === "late outage") {
      const roots = required(runtime["inbound"].roots);
      const admission = roots.admission.bind(roots);
      vi.spyOn(roots, "admission").mockImplementationOnce((paths) => {
        if (outcome === "late outage") world.accept();
        else
          world.set({
            policy: { ...policy, blockedKeys: [{ kid: world.key("bankAgent").kid, from: START }] },
          });
        return admission(paths);
      });
    }
    if (outcome === "rate limit" || outcome === "replay") {
      expect(await runtime.receive(await f.signed())).toMatchObject({ admitted: true });
      if (outcome === "rate limit") msg = f.message(2);
    }
    const result = await runtime.receive(
      outcome === "bad carriage" ? { bytes: "bad", mediaType: "text/plain" } : await f.signed(msg),
    );
    expect(result.reason).toBe(reason);
    expect(result.disposition).toBe(
      outcome === "replay"
        ? "duplicate"
        : outcome === "admit"
          ? "accepted"
          : outcome === "hold" || outcome === "issuer hold"
            ? "pending-approval"
            : "rejected",
    );
    const saved = f.store.load();
    if (outcome === "issuer refusal" || outcome === "issuer outage" || outcome === "sender outage")
      expect(saved.seen).toEqual({});
    const entries = structuredClone(f.ledger.entries());
    expect(gateRunProblems(f.events())).toEqual([]);
    const decisions = entries.filter(({ record }) => record.type === "gate-decision");
    for (const { record } of entries) {
      if (record.type === "gate-check")
        expect(decisions.some((d) => d.record.gateRun === record.gateRun)).toBe(true);
    }
    expect(saved.ledgerAuditHead).toEqual(f.ledger.head());
    expect(saved.senderWindows).toEqual(runtime["state"].senderWindows);
    expect(Object.values(saved.senderWindows ?? {}).flat()).toHaveLength(
      outcome === "bad carriage" ? 0 : outcome === "replay" ? 2 : 1,
    );
    if (outcome === "rate limit")
      expect(entries.at(-1)?.record).toMatchObject({ type: "rejection", count: 1 });
    world.accept(root);
    world.set({ policy });
    world.web.outage(WEB.bank, undefined);
    world.web.outage(WEB.register, undefined);
    world.pass(1);
    const append = f.ledger.append.bind(f.ledger);
    const save = vi.spyOn(f.store, "save");
    vi.spyOn(f.ledger, "append").mockImplementation((row, at, statement) => {
      if (row.type === "gate-decision" && "outcome" in row && row.outcome === "admit")
        throw new Error("decision unavailable");
      return append(row, at, statement);
    });
    const later = f.message(3, from, outcome === "ask-more" ? [await f.claim()] : []);
    if (outcome === "rate limit") world.pass(3600);
    await expect(runtime.receive(await f.signed(later))).rejects.toThrow("decision unavailable");
    expect(gateRunProblems(f.events())).toEqual([]);
    expect(save).not.toHaveBeenCalled();
    expect(f.ledger.entries()).toEqual(entries);
    expect(f.store.load()).toEqual(saved);
    expect(runtime["state"].senderWindows).toEqual(saved.senderWindows);
  });

  it.each([
    "admit",
    "ask-principal",
  ])("publishes nothing if the %s decision cannot be written", async (outcome) => {
    const world = await TrustWorld.create();
    world.accept(...(outcome === "admit" ? [acceptedRoot({ actions: [operation.id] })] : []));
    world.set({ domain: { principalDecides: true } });
    const f = await fixture(world);
    const append = f.ledger.append.bind(f.ledger);
    const before = structuredClone(f.runtime["state"]);
    const identifiers = structuredClone(f.runtime["gateMemory"].identifiers);
    const empty = () => {
      const state = f.runtime["state"];
      expect(state).toEqual(before);
      expect(state.conversations).toEqual({});
      expect(state.recordMessages).toEqual({});
      expect(state.seen).toEqual({});
      expect(state.trustHolds).toEqual({});
      expect(state.strongestConfigurations).toEqual(f.store.load().strongestConfigurations);
      expect(state.domain["_purpose:" + f.message().conversation]).toBeUndefined();
      expect(f.runtime["gateMemory"].facts.size).toBe(0);
      expect(f.runtime["gateMemory"].identifiers).toEqual(identifiers);
      expect(f.runtime["retainedMessageViews"].size).toBe(0);
      expect(f.runtime["inbound"]["credentialBytes"].size).toBe(0);
      expect(world.settings.continuity).toEqual([]);
    };
    vi.spyOn(f.ledger, "append").mockImplementation((row, at, statement) => {
      if (row.type === "gate-decision" && "outcome" in row && row.outcome === outcome) {
        empty();
        throw new Error("decision unavailable");
      }
      return append(row, at, statement);
    });
    const wire = await f.document(f.message(1, from, [await f.claim()]));
    await expect(f.runtime.receive(wire, { admissionReceipt: "urn:receipt:1" })).rejects.toThrow(
      "decision unavailable",
    );
    empty();
    expect(f.onInvoke).not.toHaveBeenCalled();
    expect(f.events().some((e) => e.kind === "store" || e.outcome === outcome)).toBe(false);
  });

  it.each([
    "memory",
    "file",
  ])("keeps handler work and its record after a failed %s save", async (kind) => {
    const world = await TrustWorld.create();
    world.accept(acceptedRoot({ actions: [operation.id] }));
    const f = await fixture(world);
    const dir = mkdtempSync(join(tmpdir(), "roots-dispatch-"));
    const open = () => ({
      store: new FileStateStore(join(dir, "state")),
      ledger: new FileLedger(join(dir, "ledger")),
    });
    const files = kind === "file" ? open() : { store: f.store, ledger: f.ledger };
    const runtime = await f.make(files);
    const key = `${operation.id}@${operation.version}:done`;
    const notes = (ledger: MemoryLedger | FileLedger) =>
      ledger.entries().filter((e) => e.record.type === "handler-note");
    try {
      f.onInvoke.mockImplementationOnce(async (ctx) => {
        expect(files.store.load().seen[f.message().id]?.disposition).toBe("processing");
        ctx.setState("done", true);
        ctx.record({ type: "handler-note" });
        vi.spyOn(files.store, "save").mockImplementationOnce(() => {
          throw new Error("lost dispatch checkpoint");
        });
        return { type: "none" };
      });
      await expect(runtime.receive(await f.signed())).rejects.toThrow("lost dispatch checkpoint");
      expect(runtime["state"].domain[key]).toMatchObject({ value: true });
      expect(files.store.load().domain[key]).toBeUndefined();
      expect(notes(files.ledger)).toHaveLength(1);
      expect(await runtime.receive({ bytes: "bad", mediaType: "text/plain" })).toMatchObject({
        reason: "malformed",
      });
      expect(files.store.load().domain[key]).toMatchObject({ value: true });
      expect(files.store.load().ledgerAuditHead).toEqual(files.ledger.head());
      expect(notes(files.ledger)).toHaveLength(1);
      if (kind === "file") {
        runtime.close();
        const reopened = open();
        const restarted = await f.make(reopened);
        try {
          restarted.recoverRecord();
          expect(restarted["state"].domain[key]).toMatchObject({ value: true });
          expect(notes(reopened.ledger)).toHaveLength(1);
          expect(reopened.store.load().ledgerAuditHead).toEqual(reopened.ledger.head());
        } finally {
          restarted.close();
        }
      }
    } finally {
      runtime.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("publishes a rate refusal only after its checkpoint and never reuses its run", async () => {
    const world = await TrustWorld.create();
    world.accept(acceptedRoot({ actions: [operation.id] }));
    const f = await fixture(world);
    const limits = { maxMessagesPerSenderWindow: 1 };
    const runtime = await f.make({ limits });
    expect(await runtime.receive(await f.signed())).toMatchObject({ admitted: true });
    const before = f.events().length;
    const wire = await f.signed(f.message(2));
    const run = required(f.events().findLast((e) => e.kind === "decision")?.gateRun);
    const head = f.ledger.head();
    const save = vi.spyOn(f.store, "save");
    for (let attempt = run; attempt <= head.seq; attempt++) {
      save.mockImplementationOnce(() => {
        throw new Error("lost checkpoint");
      });
      await expect(runtime.receive(wire)).rejects.toThrow("lost checkpoint");
      expect(f.ledger.head()).toEqual(head);
    }
    expect.soft(f.events().slice(before)).toEqual([]);
    expect(await runtime.receive(wire)).toMatchObject({ reason: "bounds-exceeded" });
    expect.soft(f.events().at(-1)?.gateRun).toBe(run + 1);
    const reopened = await f.make({ limits });
    expect(await reopened.receive(wire)).toMatchObject({ reason: "bounds-exceeded" });
    expect(gateRunProblems(f.events())).toEqual([]);
    const events = f.events().slice(before);
    expect(events.filter((e) => e.kind === "decision")).toHaveLength(2);
  });

  it("recovers a decision without a checkpoint and releases the file lock on close", async () => {
    const dir = mkdtempSync(join(tmpdir(), "roots-recovery-"));
    const world = await TrustWorld.create();
    world.accept(acceptedRoot({ actions: [operation.id] }));
    const f = await fixture(world);
    const open = () => {
      const store = new FileStateStore(join(dir, "state"));
      const ledger = new FileLedger(join(dir, "ledger"));
      return { store, ledger };
    };
    try {
      const files = open();
      const runtime = await f.make(files);
      const head = files.ledger.head();
      const save = vi.spyOn(files.store, "save").mockImplementationOnce(() => {
        throw new Error("lost checkpoint");
      });
      const wire = await f.document(f.message(1, from, [await f.claim()]));
      const before = f.events().length;
      await expect(runtime.receive(wire)).rejects.toThrow("lost checkpoint");
      expect.soft(f.events().length).toBe(before);
      expect(gateRunProblems(f.events())).toEqual([]);
      expect(save).toHaveBeenCalledOnce();
      expect(files.ledger.entries().some((e) => e.record.outcome === "admit")).toBe(true);
      expect(files.store.load().ledgerAuditHead).toEqual(head);
      expect(f.onInvoke).not.toHaveBeenCalled();
      expect(world.settings.continuity).toEqual([]);
      expect(runtime["state"].conversations).toEqual({});
      expect(runtime["inbound"]["credentialBytes"].size).toBe(0);
      runtime.close();
      const reopened = open();
      const restarted = await f.make(reopened);
      restarted.recoverRecord();
      expect(reopened.ledger.head()).toEqual(head);
      expect(await restarted.receive(wire)).toMatchObject({ admitted: true });
      expect(f.onInvoke).toHaveBeenCalledOnce();
      restarted.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("commits unstructured content with the invocation before dispatch", async () => {
    const world = await TrustWorld.create();
    world.accept(acceptedRoot({ actions: [operation.id] }));
    const f = await fixture(world);
    const bytes = "The catalogue opens on Tuesday.";
    const part = {
      id: "urn:part:one",
      digest: digestContent(bytes),
      mediaType: "text/plain",
      bytes,
    };
    f.onInvoke.mockImplementationOnce(async () => {
      expect(f.store.load().contextItems[f.message().conversation]).toContainEqual(
        expect.objectContaining({ kind: "content", digest: part.digest, accepted: false }),
      );
      return { type: "none" };
    });
    expect(
      await f.runtime.receive(await f.signed({ ...f.message(), content: [part] })),
    ).toMatchObject({ admitted: true });
    expect(f.onInvoke).toHaveBeenCalledOnce();
    const events = f.events();
    const lastCheck = events.findLastIndex((e) => e.kind === "check");
    expect(lastCheck).toBeGreaterThanOrEqual(0);
    expect(events.slice(lastCheck + 1, lastCheck + 3)).toMatchObject([
      { part: "memory", kind: "store" },
      { kind: "decision", outcome: "admit" },
    ]);
    expect(f.ledger.entries().filter((e) => e.record.type === "unstructured-content")).toHaveLength(
      1,
    );
  });

  it("keeps fit statements and their credentials on ask-more without admitting the request", async () => {
    const world = await TrustWorld.create();
    world.accept(acceptedRoot({ actions: [operation.id] }));
    const f = await fixture(world, false, principal, world.web, undefined, {
      taskId: "urn:task:registration",
      actionClaims: [{ action: operation.id, claims: [CLAIM] }],
    });
    const fit = await f.claim();
    const stale = await f.claim(
      world.key("bank"),
      WEB.bank,
      "2026-12-01T09:00:00.000Z",
      "urn:claim:stale",
    );
    const wire = await f.document(f.message(1, from, [fit, stale]));
    vi.spyOn(f.store, "save").mockImplementationOnce(() => {
      throw new Error("lost checkpoint");
    });
    await expect(f.runtime.receive(wire)).rejects.toThrow("lost checkpoint");
    expect(f.runtime["gateMemory"].facts.size).toBe(0);
    expect(f.runtime["inbound"]["credentialBytes"].size).toBe(0);
    expect(world.settings.continuity).toEqual([]);
    expect(await f.runtime.receive(wire)).toMatchObject({
      disposition: "rejected",
      reason: "stale-data",
    });
    expect(f.events().findLast((e) => e.outcome)?.outcome).toBe("ask-more");
    expect([...f.runtime["gateMemory"].facts.keys()]).toEqual(["urn:claim:registration"]);
    expect([...f.runtime["inbound"]["credentialBytes"].keys()]).toEqual([digestBytes(fit.value)]);
    const state = f.store.load();
    expect(Object.values(state.contextItems).flat()).toContainEqual(
      expect.objectContaining({ kind: "statement", id: "urn:claim:registration" }),
    );
    expect(state.recordMessages).toEqual({});
    expect(state.conversations).toEqual({});
    expect(state.domain["_purpose:" + f.message().conversation]).toBeUndefined();
    expect(f.runtime["retainedMessageViews"].size).toBe(0);
    expect(state.knownIdentifiers[f.message().conversation] ?? []).not.toContain(f.message().id);
    expect(f.onInvoke).not.toHaveBeenCalled();
    expect(state.rootEvidence?.credentials).toEqual({ [digestBytes(fit.value)]: fit.value });
    expect(state.rootEvidence?.pendingContinuity).toEqual(world.settings.continuity);
    const admitted = f.runtime.admittedStatements();
    expect(admitted).toMatchObject([{ id: "urn:claim:registration", issuer: WEB.bank }]);
    const restarted = await f.make();
    expect(restarted.admittedStatements()).toEqual(admitted);
    expect(restarted.admittedFacts()).toEqual(f.runtime.admittedFacts());
    expect([...restarted["inbound"]["credentialBytes"].keys()]).toEqual([digestBytes(fit.value)]);
    expect(f.store.load().rootEvidence?.pendingContinuity).toBeUndefined();
    expect(world.settings.continuity).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ role: "actor", kid: world.key("bankAgent").kid }),
        expect.objectContaining({ role: "issuer", kid: world.key("bank").kid }),
      ]),
    );
  });

  it("remembers the issuer's key and not the sender's when a yes ends in ask-more", async () => {
    const world = await TrustWorld.create();
    world.accept(acceptedRoot({ actions: [operation.id] }));
    const old = world.key("other");
    world.set({
      domain: { principalDecides: true },
      continuity: [
        {
          identifier: WEB.bank,
          role: "actor",
          kid: old.kid,
          alg: old.alg,
          publicJwk: old.publicJwk,
          lastVerified: START,
        },
      ],
    });
    const f = await fixture(world, false, principal, world.web, undefined, {
      actionClaims: [{ action: operation.id, claims: [CLAIM] }],
    });
    const stale = await f.claim(
      world.key("bank"),
      WEB.bank,
      "2026-12-01T09:00:00.000Z",
      "urn:claim:stale",
    );
    await f.runtime.receive(await f.signed(f.message(1, from, [await f.claim(), stale])));
    const [id, hold] = required(Object.entries(f.runtime.pendingTrustRequests())[0]);
    const yes = await signApproval(f.ownerKey, {
      type: "OwnerApproval",
      id: "urn:approval:changed",
      issuer: principal.party,
      actor: principal.actor,
      conversation: hold.message.conversation,
      actionDigest: hold.digest,
      decision: "approve",
      issuedAt: START,
      validUntil: later(START, 300),
    });
    expect(await f.runtime.submitTrustDecision(id, yes)).toMatchObject({ reason: "stale-data" });
    expect(f.events().findLast((e) => e.outcome)?.outcome).toBe("ask-more");
    const known = world.settings.continuity.map(({ role, kid }) => [role, kid]);
    expect(known).toContainEqual(["issuer", world.key("bank").kid]);
    expect(known.filter(([role]) => role === "actor")).toEqual([["actor", old.kid]]);
    expect(f.store.load()).toMatchObject({ trustHolds: {}, usedApprovals: {} });
    const rows = f.ledger.entries().map(({ record }) => record);
    const reason = rows.findLast(({ type }) => type === "gate-decision")?.reason;
    expect(rows.filter(({ type }) => type === "approval-refused")).toMatchObject([{ reason }]);
    expect(gateRunProblems(f.events())).toEqual([]);
  });

  it("closes an ask-more evaluation on a late veto without keeping the fit claim", async () => {
    const world = await TrustWorld.create();
    world.accept(acceptedRoot({ actions: [operation.id] }));
    const f = await fixture(world, false, principal, world.web, undefined, {
      taskId: "urn:task:registration",
      actionClaims: [{ action: operation.id, claims: [CLAIM] }],
    });
    const fit = await f.claim();
    const stale = await f.claim(
      world.key("bank"),
      WEB.bank,
      "2026-12-01T09:00:00.000Z",
      "urn:claim:stale",
    );
    const roots = required(f.runtime["inbound"].roots);
    const admission = roots.admission.bind(roots);
    vi.spyOn(roots, "admission").mockImplementationOnce((paths) => {
      world.set({
        policy: {
          ...world.settings.policy,
          blockedKeys: [{ kid: world.key("bankAgent").kid, from: START }],
        },
      });
      return admission(paths);
    });
    expect(
      await f.runtime.receive(await f.document(f.message(1, from, [fit, stale]))),
    ).toMatchObject({
      disposition: "rejected",
      reason: "prohibited",
    });
    expect(gateRunProblems(f.events())).toEqual([]);
    for (const events of [f.events(), f.ledger.entries().map((e) => e.record)]) {
      const checks = events.filter((e) => e.check);
      expect(checks.at(-1)).toMatchObject({ check: "fitness", reason: "stale-data" });
      expect(events.filter((e) => e.gateRun !== undefined && e.outcome)).toMatchObject([
        {
          gateRun: checks[0]?.gateRun,
          outcome: "refuse",
          reason: "prohibited",
          resolution: expect.objectContaining({ answer: "prohibited" }),
        },
      ]);
      expect(checks.every((e) => e.gateRun === checks[0]?.gateRun)).toBe(true);
    }
    expect(f.runtime.admittedStatements()).toEqual([]);
    expect(f.store.load().rootEvidence).toBeUndefined();
    expect(f.onInvoke).not.toHaveBeenCalled();
  });

  it("checks the issuer at each handler read of a restored rule input", async () => {
    const world = await TrustWorld.create();
    world.accept(acceptedRoot({ actions: [operation.id] }));
    const rule = ruleSchema.parse({
      id: "urn:rule:registered",
      template: "all-of",
      inputsFrom: [WEB.bank],
      params: { inputs: [CLAIM] },
      output: "registered",
    });
    const f = await fixture(world, false, principal, world.web, undefined, {
      taskId: "urn:task:registration",
      rules: [rule],
    });
    const item = {
      ...(await f.claim()),
      value: await signCompact(world.key("bank"), TYP.statement, {
        id: "urn:claim:registration",
        issuer: WEB.bank,
        claimType: CLAIM,
        subject: WEB.bank,
        method: "observed",
        asOf: START,
        value: true,
      }),
    };
    expect(await f.runtime.receive(await f.signed(f.message(1, from, [item])))).toMatchObject({
      admitted: true,
    });
    const restarted = await f.make();
    const fact = restarted.admittedFacts()[0]!;
    f.onInvoke.mockImplementation(async (ctx) => {
      expect(ctx.evaluateRule?.(rule.id, WEB.bank, PURPOSE)).toMatchObject({
        ok: true,
        statement: { value: true },
      });
      expect(ctx.admittedStatement(fact.id, fact.digest!)).toBe(true);
      expect(ctx.evaluateRule?.(rule.id, WEB.bank, "urn:purpose:other")).toMatchObject({
        ok: false,
      });
      world.set({
        policy: {
          ...world.settings.policy,
          blockedKeys: [{ kid: world.key("bank").kid, from: START }],
        },
      });
      expect(ctx.evaluateRule?.(rule.id, WEB.bank, PURPOSE)).toMatchObject({ ok: false });
      expect(ctx.admittedStatement(fact.id, fact.digest!)).toBe(false);
      return { type: "none" };
    });
    expect(await restarted.receive(await f.signed(f.message(2)))).toMatchObject({ admitted: true });
    expect(restarted.admittedFacts()).toEqual([fact]);
    f.onInvoke.mockImplementationOnce(async (ctx) => {
      expect(ctx.evaluateRule?.(rule.id, WEB.bank, PURPOSE)).toMatchObject({ ok: false });
      return { type: "none" };
    });
    expect(await restarted.receive(await f.signed(f.message(3)))).toMatchObject({ admitted: true });
    expect(f.onInvoke).toHaveBeenCalledTimes(3);
  });

  it("refuses to rely on a restored fact without a current issuer path", async () => {
    const world = await TrustWorld.create();
    world.accept(acceptedRoot({ actions: [operation.id] }));
    const f = await fixture(world, false, principal, world.web, undefined, {
      taskId: "urn:task:registration",
      actionClaims: [{ action: operation.id, claims: [CLAIM] }],
    });
    const item = await f.claim();
    expect(await f.runtime.receive(await f.signed(f.message(1, from, [item])))).toMatchObject({
      admitted: true,
    });
    const restarted = await f.make();
    expect(restarted.admittedStatements()).toMatchObject([{ id: "urn:claim:registration" }]);
    expect(await restarted.receive(await f.signed(f.message(2)))).toMatchObject({ admitted: true });
    world.set({
      policy: {
        ...world.settings.policy,
        blockedKeys: [{ kid: world.key("bank").kid, from: START }],
      },
    });
    expect(await restarted.receive(await f.signed(f.message(3)))).toMatchObject({
      disposition: "rejected",
      reason: "prohibited",
    });
    expect(f.onInvoke).toHaveBeenCalledTimes(2);
    expect(await restarted.receive(await f.signed(f.message(4, from, [item])))).toMatchObject({
      disposition: "rejected",
      reason: "prohibited",
    });
    expect(f.onInvoke).toHaveBeenCalledTimes(2);
  });

  it("publishes only the admitted credential in a mixed document", async () => {
    const world = await TrustWorld.create();
    world.accept(acceptedRoot({ actions: [operation.id] }));
    const f = await fixture(world);
    const fit = await f.claim();
    const stale = await f.claim(
      world.key("bank"),
      WEB.bank,
      "2026-12-01T09:00:00.000Z",
      "urn:claim:stale",
    );
    const wire = await f.document(f.message(1, from, [fit, stale]));
    f.onInvoke.mockImplementationOnce(async (ctx) => {
      await expect(
        ctx.verify(stale.value, { typ: TYP.statement, role: "issuer", schema: claimSchema }),
      ).rejects.toMatchObject({ reason: "unsupported-configuration" });
      return { type: "none" };
    });
    expect(await f.runtime.receive(wire, { admissionReceipt: "urn:receipt:1" })).toMatchObject({
      admitted: true,
    });
    expect(f.onInvoke).toHaveBeenCalledOnce();
    expect(
      f.runtime["gateMemory"].facts.get("urn:claim:registration")?.admittingDelivery?.receipt,
    ).toBe("urn:receipt:1");
    expect(f.runtime["gateMemory"].facts.has("urn:claim:stale")).toBe(false);
    expect([...f.runtime["inbound"]["credentialBytes"].keys()]).toEqual([digestBytes(fit.value)]);
    expect(f.store.load().recordMessages[f.message().id]).toMatchObject({
      admittedCredentials: [digestBytes(fit.value)],
    });
    expect(f.store.load().recordMessages[f.message().id]?.credentialsAdmitted).not.toBe(true);
    expect(f.store.load().duties.incoming.map((d) => d.item)).toEqual(["urn:claim:registration"]);
  });

  it.each(["allowlist", "block"])("applies the issuer %s before any question", async (rule) => {
    const world = await TrustWorld.create();
    world.accept(direct);
    world.set({
      domain: { principalDecides: true },
      policy: {
        ...world.settings.policy,
        ownList: rule === "block" ? [{ party: WEB.body, tasks: [], block: true }] : [],
      },
    });
    const f = await fixture(world, false, principal, world.web, undefined, {
      claimSources: { [CLAIM]: [WEB.bank] },
    });
    const wire = await f.signed(
      f.message(1, robin, [await f.claim(world.key("body"), WEB.body)]),
      world.key("robinAgent"),
    );
    expect(await f.runtime.receive(wire)).toMatchObject({
      reason: rule === "block" ? "prohibited" : "source-not-authoritative",
    });
    expect(f.runtime.pendingTrustRequests()).toEqual({});
    expect(f.events().some((e) => e.kind === "ask-principal")).toBe(false);
  });

  it.each(["lookup", "verification"])("rechecks an issuer blocked at %s", async (when) => {
    const world = await TrustWorld.create();
    world.accept(acceptedRoot({ actions: [operation.id] }));
    const f = await fixture(world);
    const item = await f.claim();
    const isProof = (row: Record<string, unknown>) =>
      row.type === "verification" && row.protectedObject === digestBytes(item.value);
    const block = () =>
      world.set({
        policy: {
          ...world.settings.policy,
          blockedKeys: [{ kid: world.key("bank").kid, from: START }],
        },
      });
    if (when === "lookup") {
      const issuer = InboundRootResolver.prototype.issuer;
      vi.spyOn(InboundRootResolver.prototype, "issuer").mockImplementationOnce(async function (
        this: InboundRootResolver,
        ...args
      ) {
        const answer = await issuer.apply(this, args);
        block();
        return answer;
      });
    } else {
      const append = f.ledger.append.bind(f.ledger);
      vi.spyOn(f.ledger, "append").mockImplementation((row, at, statement) => {
        const entry = append(row, at, statement);
        if (isProof(row)) block();
        return entry;
      });
    }
    expect(await f.runtime.receive(await f.signed(f.message(1, from, [item])))).toMatchObject({
      reason: "prohibited",
    });
    expect(Object.keys(f.store.load().seen)).toEqual([JSON.stringify([WEB.bank, f.message().id])]);
    expect(f.store.load().conversations).toEqual({});
    expect(f.ledger.entries().some((e) => isProof(e.record))).toBe(when === "verification");
    expect(
      f
        .events()
        .some(
          (e) =>
            e.check === "source" &&
            e.verdict === "pass" &&
            e.resolution?.identity?.question?.role === "issuer",
        ),
    ).toBe(false);
  });

  it.each([
    "open",
    "outside scope",
    "named",
    "blocked",
    "excluded",
  ])("tries a missing claim with a %s source", async (rule) => {
    const world = await TrustWorld.create();
    world.accept(
      acceptedRoot({
        actions: [operation.id],
        ...(rule === "outside scope" && { claimTypes: [] }),
      }),
    );
    if (rule === "blocked")
      world.set({
        policy: {
          ...world.settings.policy,
          ownList: [{ party: WEB.body, tasks: [], block: true }],
        },
      });
    const f = await fixture(world, false, principal, world.web, undefined, {
      actionClaims: [{ action: operation.id, claims: [CLAIM] }],
      ...(rule !== "open" &&
        rule !== "outside scope" && {
          claimSources: { [CLAIM]: rule === "excluded" ? [] : [WEB.body] },
        }),
    });
    expect(await f.runtime.receive(await f.signed())).toMatchObject({ reason: "evidence-missing" });
    expect(f.events().findLast((e) => e.check === "fitness")?.verdict).toBe(
      rule === "open" || rule === "named" ? "ask-more" : "fail",
    );
    expect(f.store.load().conversations).toEqual({});
    expect(f.onInvoke).not.toHaveBeenCalled();
  });

  it.each([
    [WEB.bank, false, "fail"],
    [WEB.robin, false, "ask-more"],
    [WEB.root, true, "fail"],
  ] as const)("tests the issuer route for %s with requiresRegister=%s", async (issuer, requiresRegister, verdict) => {
    const world = await TrustWorld.create();
    world.set({ domain: { requiresRegister } });
    // The register covers Bank but cannot answer for itself. Its direct route is disabled.
    if (requiresRegister)
      world.accept(acceptedRoot({ actions: [operation.id] }), robinRoot({ root: WEB.root }));
    else world.accept(direct);
    const f = await fixture(world, false, principal, world.web, undefined, {
      actionClaims: [{ action: operation.id, claims: [CLAIM] }],
      claimSources: { [CLAIM]: [issuer] },
    });
    const wire = requiresRegister
      ? await f.signed()
      : await f.signed(f.message(1, robin), world.key("robinAgent"));
    expect(await f.runtime.receive(wire)).toMatchObject({ reason: "evidence-missing" });
    expect(f.events().findLast((e) => e.check === "fitness")).toMatchObject({
      verdict,
      reason: "evidence-missing",
    });
    expect(f.events().findLast((e) => e.outcome)?.outcome).toBe(
      verdict === "fail" ? "refuse" : "ask-more",
    );
    expect(f.onInvoke).not.toHaveBeenCalled();
  });

  it.each([
    "another party",
    "a register requirement",
  ])("refuses an impossible replacement under %s", async (rule) => {
    const world = await TrustWorld.create();
    const requiresRegister = rule === "a register requirement";
    world.set({ domain: { requiresRegister } });
    world.accept(
      acceptedRoot({ actions: [operation.id], claimTypes: [] }),
      requiresRegister ? robinRoot({ root: WEB.bank, actions: [operation.id] }) : direct,
    );
    const f = await fixture(world, false, principal, world.web, undefined, {
      actionClaims: [{ action: operation.id, claims: [CLAIM] }],
    });
    expect(await f.runtime.receive(await f.signed())).toMatchObject({
      reason: "evidence-missing",
    });
    expect(f.events().findLast((e) => e.check === "fitness")).toMatchObject({
      verdict: "fail",
      reason: "evidence-missing",
    });
    expect(f.events().findLast((e) => e.outcome)?.outcome).toBe("refuse");
    expect(f.onInvoke).not.toHaveBeenCalled();
  });

  it("lets a later issuer refusal take precedence over an earlier question", async () => {
    const world = await TrustWorld.create();
    world.accept(direct);
    world.set({ domain: { principalDecides: true } });
    const f = await fixture(world, false, principal, world.web, undefined, {
      claimSources: { [CLAIM]: [WEB.body] },
    });
    const wire = await f.signed(
      f.message(1, robin, [await f.claim(world.key("body"), WEB.body), await f.claim()]),
      world.key("robinAgent"),
    );
    expect(await f.runtime.receive(wire)).toMatchObject({ reason: "source-not-authoritative" });
    expect(f.runtime.pendingTrustRequests()).toEqual({});
  });

  it.each([
    "remembered",
    "evicted",
  ])("refuses a step down from a %s floor before parking an approval", async (floor) => {
    const world = await TrustWorld.create();
    world.accept(acceptedRoot({ actions: [operation.id] }));
    const f = await fixture(world);
    const cast = new Cast(() => new Date(START));
    const receiver = await cast.add(
      principal,
      mandateOf(
        "step-down",
        [],
        [
          {
            type: "permission",
            action: "use",
            target: "urn:awp:operation:accept-weaker-configuration",
          },
        ],
      ),
      [operation.id],
    );
    const store = new MemoryStateStore();
    const options = {
      store,
      ledger: new MemoryLedger(),
      actorKeys: [receiver.actorKey],
      trust: await TrustStore.load(cast.trust.get(principal.name)),
      mandateJws: receiver.mandateJws,
      representationJws: receiver.representationJws,
    };
    await f.make(options);
    store.save({
      ...store.load(),
      ...(floor === "remembered"
        ? {
            strongestConfigurations: {
              [WEB.bank]: { configuration: CONFIG_WEBID, lastSeenAt: START },
            },
          }
        : {
            configurationEvictions: [
              { party: WEB.bank, configuration: CONFIG_WEBID, lastSeenAt: START, at: START },
            ],
          }),
    });
    const runtime = await f.make(options);
    expect(await runtime.receive(await f.signed())).toMatchObject({
      disposition: "rejected",
      reason: "unsupported-configuration",
    });
    expect(store.load().configurationHolds ?? {}).toEqual({});
    expect(store.load().pending).toEqual({});
    expect(f.events().some((e) => e.kind === "ask-principal")).toBe(false);
  });

  it("classifies every public runtime method and refuses unsupported calls before any work", async () => {
    const { runtime } = await fixture(await TrustWorld.create());
    type Method = {
      [K in keyof AgentRuntime]: AgentRuntime[K] extends (...args: never[]) => unknown ? K : never;
    }[keyof AgentRuntime];
    const moved = [
      "receive",
      "runTask",
      "transmit",
      "transmissions",
      "checkTransmission",
      "markHandedOff",
      "recover",
      "sendMessage",
      "sendReceipt",
      "startNegotiation",
      "startInvocation",
      "pendingTrustRequests",
      "principalControl",
      "stop",
      "resume",
      "submitTrustDecision",
      "mandateStatus",
      "activeMandateDigest",
      "recordHead",
      "publicKeys",
      "close",
      "conversation",
      "conversations",
      "pendingApprovals",
      "pendingIncomingNamedApprovals",
      "admittedStatements",
      "admittedFacts",
      "effectStates",
      "agreements",
      "tasks",
      "checkpoint",
      "recoverRecord",
      "recordStatementAt",
      "legacyApprovalsForRecord",
      "jointMethodOrder",
      "jointInputFailure",
      "jointCompleteness",
      "acceptedJointPolicy",
      "emailDescriptionAddress",
      "policyModule",
      "approvalPrompt",
      "assertHostAgreementSupport",
      "agreementsHoldingRecord",
      "workHoldingRecord",
      "mayRepeatReply",
      "agreementMessages",
      "answeredMessage",
      "holdsForAgreementUnder",
      "messageProgress",
      "owedCommitments",
      "waitingAnswers",
    ] as const;
    const unsupported = [
      "reloadMandate",
      "revokeMandate",
      "description",
      "installHandler",
      "reportPrice",
      "paymentApprovalBinding",
      "heldPaymentAgreement",
      "admitSettlementMessage",
      "receivedPaymentOrder",
      "approveNamedApproval",
      "pendingNamedApprovalRequests",
      "domainState",
      "readProtectedTerm",
      "recordObservation",
      "recordBindingEvent",
      "commitBindingEvent",
      "selfCheck",
      "outboundVerifier",
      "outboxMessages",
      "endpointsFor",
      "isPinnedActor",
      "showMandate",
      "instruct",
      "sendEmail",
      "receiveEmail",
      "admitStatements",
      "storeInEvidencePod",
      "readByReference",
      "withdrawAccess",
      "issueDerivationRequest",
      "protocolStatement",
      "signJointInputAttestation",
      "verifyInputAttestations",
      "queueInputAttestations",
      "newJointSession",
      "acceptJointSession",
      "fixJointSession",
      "jointResult",
      "derivationStopped",
      "derivationRelease",
      "proveDerived",
      "derive",
      "assess",
      "readReference",
      "structuredRequest",
      "readContent",
      "recordReading",
      "agreementProof",
      "witnessRecordHead",
      "exportRecord",
      "recordReleaseProofs",
      "auditRecord",
      "checkRecord",
      "retryChallenge",
      "invokeUnderAgreement",
      "withdrawOffer",
      "triggerDuties",
      "auditDuties",
      "dischargeDuties",
      "notificationDuties",
      "dischargeNotifications",
      "reconcile",
      "undeliveredOutbound",
      "disclosureHold",
      "compact",
      "submitOrganisationApproval",
      "preflightApproval",
      "refuseApproval",
      "submitApproval",
      "mintIdentifier",
      "submitMandateWithdrawal",
      "recordClaimClosed",
      "closeConversation",
      "recordAgreementEnded",
      "holdWitnessReceipt",
      "concludeEffectUncertain",
      "removeExpiredRecord",
      "checkedOutbound",
      "releaseAgreementMessages",
      "releaseAnswers",
    ] as const;
    expect(runtime.conversations()).toEqual([]);
    expect(runtime.pendingApprovals()).toEqual([]);
    expect(runtime.admittedFacts()).toEqual([]);
    expect(runtime.implementationStatementDigest).toBeTruthy();
    expect(runtime.hasRecordMirror).toBe(false);
    const methods = [...moved, ...unsupported] satisfies Method[];
    expectTypeOf<Method>().toEqualTypeOf<(typeof methods)[number]>();
    expect(new Set(methods).size).toBe(methods.length);
    const file = new URL("../src/runtime/agent.ts", import.meta.url);
    const source = ts.createSourceFile(
      file.pathname,
      readFileSync(file, "utf8"),
      ts.ScriptTarget.Latest,
    );
    const agent = required(
      source.statements.filter(ts.isClassDeclaration).find((c) => c.name?.text === "AgentRuntime"),
    );
    const publicMethods = agent.members
      .filter(ts.isMethodDeclaration)
      .filter(
        (method) =>
          !method.modifiers?.some(
            (m) =>
              m.kind === ts.SyntaxKind.PrivateKeyword || m.kind === ts.SyntaxKind.StaticKeyword,
          ) && !ts.isPrivateIdentifier(method.name),
      );
    expect(publicMethods.map((m) => m.name.getText(source)).sort()).toEqual([...methods].sort());
    for (const name of methods) expect(typeof AgentRuntime.prototype[name]).toBe("function");
    for (const name of unsupported) {
      const call = async () => {
        try {
          return await Reflect.apply(runtime[name], runtime, []);
        } catch (error) {
          return error;
        }
      };
      expect(await call(), name).toMatchObject({ reason: "unsupported-configuration" });
    }
  });

  it("answers a host that asks what holds the record, what waits or whether a reply may repeat", async () => {
    const f = await fixture(await TrustWorld.create());
    const runtime = await f.make({
      store: new MemoryStateStore(),
      ledger: new MemoryLedger(),
      recordPolicy: { period: "P30D" },
    });
    expect(runtime.agreementsHoldingRecord()).toEqual([]);
    expect(runtime.workHoldingRecord()).toEqual([]);
    expect(runtime.mayRepeatReply(f.message().id)).toBe(false);
    // The gate adapter asks these after each step.
    expect(runtime.holdsForAgreement).toBe(false);
    expect(runtime.holdsForAgreementUnder(CONFIG_WEBID)).toBe(false);
    expect(runtime.agreementMessages()).toEqual([]);
    expect(runtime.owedCommitments()).toEqual([]);
    expect(runtime.waitingAnswers()).toEqual([]);
    expect(runtime.answeredMessage(f.message().id)).toBeUndefined();
    expect(runtime.messageProgress(f.message().id)).toEqual({ state: "absent" });
  });

  it.each([
    ["mandate status answers", "another form of authority"],
    ["signed-offer-acceptance 0.2", "signed-offer-acceptance 0.2"],
    ["usage-control 0.2", "usage-control 0.2"],
  ])("creates no agent with trust roots and %s, and writes nothing", async (which, message) => {
    const layer = which === "usage-control 0.2" ? "usage-control" : "commitments";
    const world = await TrustWorld.create();
    const gates: Partial<GateContext> = {};
    const f = await fixture(world, false, principal, world.web, undefined, gates);
    Object.assign(
      gates,
      which === "mandate status answers"
        ? { mandateStatusAnswers: { resolver: new LocalDocumentResolver({}) } }
        : { configurations: { [CONFIG_ED25519]: { ...BASELINE, versions: { [layer]: "0.2" } } } },
    );
    const store = new MemoryStateStore();
    const ledger = new MemoryLedger();
    const { revision } = store;
    await expect(f.make({ store, ledger })).rejects.toThrow(message);
    expect(store.revision).toBe(revision);
    expect(ledger.head()).toEqual(new MemoryLedger().head());
  });

  it("refuses direct ingress, agreement invocation and saved outbound access", async () => {
    const world = await TrustWorld.create();
    const f = await fixture(world);
    const refused = { reason: "unsupported-configuration" };
    await expect(
      f.runtime.receiveEmail({ from: "a@example.org", text: "hello", purpose: PURPOSE }),
    ).resolves.toMatchObject({ ok: false, ...refused });
    await expect(
      f.runtime.admitStatements([{ jws: (await f.claim()).value }], {
        task: "urn:task:one",
        purpose: PURPOSE,
      }),
    ).resolves.toMatchObject({ admitted: 0, refused: 1, ...refused });
    expect(
      await f.runtime.invokeUnderAgreement({ conversation: "urn:conv:one", operation, input: {} }),
    ).toMatchObject(refused);
    expect(() => f.runtime.outboxMessages("urn:conv:one")).toThrow("unsupported-configuration");
    expect(world.web.requests).toEqual([]);
  });

  it("leaves saved outbound material alone on restart", async () => {
    const world = await TrustWorld.create();
    const f = await fixture(world);
    const saved = f.store.load();
    saved.knownIdentifiers["urn:old"] = ["urn:old"];
    const wire = await f.signed();
    saved.recordMessages["urn:old"] = {
      direction: "out",
      conversation: "urn:old",
      digest: "old",
      jws: wire.jws,
      recordedAt: START,
    };
    saved.outbox["urn:old"] = {
      id: "urn:old",
      conversation: "urn:old",
      wire,
    } as (typeof saved.outbox)[string];
    f.store.save(saved);
    const restore = new RecordedMessageRestore();
    const read = vi.spyOn(restore, "read");
    const inspect = vi.spyOn(restore, "inspectOutgoing");
    const runtime = await AgentRuntime.create(f.runtime["options"], restore);
    expect(read).not.toHaveBeenCalled();
    expect(inspect).not.toHaveBeenCalled();
    expect(runtime["retainedMessageViews"].size).toBe(0);
    expect(f.store.load().knownIdentifiers).toEqual(saved.knownIdentifiers);
    expect(f.store.load().outbox).toEqual(saved.outbox);
    expect(f.store.load().recordMessages).toEqual(saved.recordMessages);
    expect(() => runtime.outboxMessages("urn:old")).toThrow("unsupported-configuration");
  });

  it("charges distinct issuer lookups to the envelope sender", async () => {
    const world = await TrustWorld.create();
    world.accept(direct, acceptedRoot({ actions: [operation.id] }), robinRoot({ root: WEB.body }));
    const f = await fixture(world);
    const begin = world.web.begin.bind(world.web);
    vi.spyOn(world.web, "begin").mockImplementation((sender) => {
      const lookup = begin(sender);
      return {
        ...lookup,
        async document(address) {
          if (world.web.requests.filter((r) => r.sender === sender).length >= 6)
            throw new LookupNotMade("limited");
          return lookup.document(address);
        },
      };
    });
    const items = [await f.claim(), await f.claim(world.key("body"), WEB.body)];
    await f.refused(
      await f.signed(f.message(1, robin, items), world.key("robinAgent")),
      "lookup-failed",
      "indeterminate",
    );
    expect(new Set(world.web.requests.map((r) => r.sender))).toEqual(new Set([WEB.robin]));
    expect(world.web.requests.some((r) => r.about === WEB.bank)).toBe(true);
  });

  it.each(["unknown", "changed"])("holds a separate question about a %s issuer", async (kind) => {
    const world = await TrustWorld.create();
    world.accept(direct, ...(kind === "changed" ? [robinRoot({ root: WEB.body })] : []));
    world.set({ domain: { principalDecides: true } });
    const f = await fixture(world);
    const old = world.key("body");
    const next = world.key("new");
    const send = async (id: number, key: SigningKey) =>
      f.runtime.receive(
        await f.signed(
          f.message(id, robin, [await f.claim(key, WEB.body)]),
          world.key("robinAgent"),
        ),
      );
    if (kind === "changed") {
      expect(await send(1, old)).toMatchObject({ admitted: true });
      await world.web.publish(WEB.body, [{ key: next, for: "assertionMethod" }]);
    }
    const before = world.settings.continuity;
    expect(await send(2, next)).toMatchObject({
      disposition: "pending-approval",
      reason: "source-unknown",
      outbound: [],
    });
    const prompt = f.events().find((e) => e.kind === "ask-principal")?.chat?.text;
    expect(prompt).toContain(WEB.body);
    expect(prompt).toContain("urn:claim:registration");
    expect(prompt).toContain(CLAIM);
    if (kind === "changed") {
      expect(prompt).toContain(old.kid);
      expect(prompt).toContain(next.kid);
      expect(prompt).toContain(START);
    }
    const [id] = Object.keys(f.runtime.pendingTrustRequests());
    expect(await f.runtime.submitTrustDecision(required(id), "unverified")).toMatchObject({
      reason: "unsupported-configuration",
    });
    expect(world.settings.continuity).toEqual(before);
    expect(f.onInvoke).toHaveBeenCalledTimes(kind === "changed" ? 1 : 0);
    const hold = required(f.runtime.pendingTrustRequests()[required(id)]);
    expect(hold.question).toBe(prompt);
    expect(hold.resolution).toMatchObject({ verdict: "ask-principal", reason: "source-unknown" });
    expect(JSON.stringify(hold.resolution)).not.toContain("publicJwk");
    expect((await f.make()).pendingTrustRequests()[required(id)]).toEqual(hold);
  });

  it("rejects a first-contact method expiring during lookup before proof verification", async () => {
    const world = await TrustWorld.create();
    world.accept();
    world.set({ domain: { principalDecides: true } });
    const f = await fixture(world);
    await world.web.publish(WEB.bank, [
      { key: world.key("bankAgent"), for: "authentication", expiresAt: "2026-12-28T09:00:01.000Z" },
    ]);
    const begin = world.web.begin.bind(world.web);
    vi.spyOn(world.web, "begin").mockImplementation((sender) => {
      const lookup = begin(sender);
      return {
        ...lookup,
        async document(address) {
          const doc = await lookup.document(address);
          world.pass(1);
          return doc;
        },
      };
    });
    await f.refused(await f.signed(), "unknown-key");
    expect(f.events().some((e) => e.check === "integrity" && e.verdict === "pass")).toBe(false);
    expect(f.runtime.pendingTrustRequests()).toEqual({});
  });

  it("counts only live entries in a full replay table", async () => {
    const world = await TrustWorld.create();
    world.accept(direct);
    const f = await fixture(world, false, principal, world.web, 1);
    const send = async (id: number) =>
      f.runtime.receive(
        await f.signed(
          {
            ...f.message(id, robin),
            createdAt: world.at,
            expiresAt: new Date(Date.parse(world.at) + 3600000).toISOString(),
          },
          world.key("robinAgent"),
        ),
      );
    expect(await send(1)).toMatchObject({ admitted: true });
    expect(await send(2)).toMatchObject({ reason: "capacity" });
    world.pass(7200);
    expect(await send(3)).toMatchObject({ admitted: true });
    expect(Object.keys(f.store.load().seen)).toEqual([f.message(3).id]);
  });

  it("retains the redacted resolution and exact prompt across restart", async () => {
    const world = await TrustWorld.create();
    world.accept();
    world.set({ domain: { principalDecides: true } });
    const f = await fixture(world);
    await f.runtime.receive(await f.signed());
    const resolution = f
      .events()
      .find((e) => e.check === "source" && e.verdict === "ask-principal")?.resolution;
    const question = f.events().find((e) => e.kind === "ask-principal")?.chat?.text;
    expect(resolution).toBeDefined();
    expect(question).toBeDefined();
    expect(JSON.stringify(resolution)).not.toContain("publicJwk");
    expect(f.ledger.entries().map((e) => e.record)).toContainEqual(
      expect.objectContaining({ type: "gate-check", verdict: "ask-principal", resolution }),
    );
    const restarted = await f.make();
    expect(Object.values(restarted.pendingTrustRequests())).toEqual([
      expect.objectContaining({ resolution, question }),
    ]);
    expect(restarted.pendingTrustRequests()).toEqual(f.runtime.pendingTrustRequests());
    world.accept(acceptedRoot({ actions: [operation.id] }));
    expect(await restarted.receive(await f.signed())).toMatchObject({ admitted: true });
    expect(restarted.pendingTrustRequests()).toEqual({});
    expect(f.ledger.entries().map((e) => e.record)).toContainEqual(
      expect.objectContaining({
        type: "gate-decision",
        outcome: "ask-principal",
        question,
        principal: principal.party,
      }),
    );
  });

  it("keeps the legacy outline when a roots gate runs in the same process", async () => {
    const world = await TrustWorld.create();
    const fixtureLegacy = await fixture(world, true);
    const options = fixtureLegacy.runtime["options"];
    const wire = await fixtureLegacy.signed();
    const legacy = async () => {
      const trace = new TraceRecorder();
      const store = new MemoryStateStore();
      const ledger = new MemoryLedger();
      const runtime = await AgentRuntime.create({
        ...options,
        store,
        ledger,
        gates: { ...options.gates, sink: trace.sink("receiver") },
      });
      expect(await runtime.receive(wire)).toMatchObject({ admitted: true });
      const events = trace.events();
      const checks = ledger.entries().filter((e) => e.record.type === "gate-check");
      expect(checks.every((e) => !("resolution" in e.record))).toBe(true);
      return JSON.stringify({
        outline: outlineOf({ events }),
        resolutions: events.map((e) => e.resolution),
        ledger: ledger.entries(),
        state: store.snapshot(),
      });
    };
    const before = await legacy();
    const baseline = readFileSync(
      new URL("./fixtures/trust-roots-legacy.json", import.meta.url),
      "utf8",
    );
    expect(before).toBe(JSON.stringify(JSON.parse(baseline).recording));
    expect(world.web.requests).toEqual([]);
    const f = await fixture(world);
    await f.refused(await f.signed(), "source-unknown");
    expect(await legacy()).toBe(before);
  });
});
