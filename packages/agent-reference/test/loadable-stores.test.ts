// AUTHORED-BY Codex GPT-6.2 Sol
import type { OdrlRule } from "@jeswr/solid-odrl";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { existsSync, readFileSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { dirname, relative, resolve } from "path";
import ts from "typescript";
import { expect, it } from "vitest";
import { DirectBus } from "../src/bindings/direct.js";
import type { JsonObject } from "../src/core/types.js";
import { MODEL_MONTHLY, PREQUAL_OP } from "../src/domains/mortgage.js";
import { PurposeBoundStore } from "../src/domains/purpose-store.js";
import { PurposeBoundStore as SharedPurposeBoundStore } from "../src/domains/purpose-store-core.js";
import { installHandler } from "../src/engine/handlers.js";
import { loadCase } from "../src/engine/load.js";
import { generateSigningKey } from "../src/mechanisms/jws.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { CONFIG_ED25519 } from "../src/profile/configurations.js";
import { PURPOSE } from "../src/profile/vocabulary.js";
import { testKey } from "../src/reference/keys.js";
import { AgentRuntime } from "../src/runtime/agent.js";
import { Cast, mandateOf, signClaim } from "../src/scenarios/common.js";
import {
  LEDGER_GENESIS,
  type LedgerEntry,
  MemoryLedger,
  verifyLedger,
} from "../src/store/ledger.js";
import { MemoryStateStore } from "../src/store/state.js";
import { BASELINE } from "../src/suites/baseline.js";
import { TraceRecorder } from "../src/trace/recorder.js";
import { TrustResolver } from "../src/trust/resolver.js";
import { carriageBytes } from "../src/wire/carriage.js";
import { descriptionUrl, paymentFixture } from "./helpers/payment.js";
import { controlsFixture, required } from "./helpers/runtime-controls.js";

const at = "2026-11-13T09:00:00.000Z";
const now = () => new Date(at);

it("finishes the mortgage-core approval and intake exchange identically after a reload", async () => {
  async function exchange(reload: boolean) {
    const { scenario, profile } = loadCase(resolve(import.meta.dirname, ".."), "mortgage-core");
    const cast = new Cast(now, {
      keys: async (name) => ({
        owner: await testKey(`loadable/${name}/owner`),
        actor: await testKey(`loadable/${name}/actor`),
      }),
    });
    const provision = async (name: string) => {
      const agent = required(scenario.parties.find((party) => party.id === name));
      const owner = required(scenario.parties.find((party) => party.id === agent.actsFor));
      const rules = required(scenario.mandates.find((mandate) => mandate.agent === name));
      return cast.add(
        { name, actor: required(agent.actor), party: owner.identity, operator: agent.operator },
        mandateOf(
          name,
          rules.autonomous as unknown as OdrlRule[],
          rules.withApproval as unknown as OdrlRule[],
        ),
        [PREQUAL_OP.id],
      );
    };
    const sam = await provision("sam-agent");
    const north = await provision("north-agent");
    cast.introduce(sam.identity.name, north.identity.name);
    const statements: Record<string, { jws: string; statement: JsonObject }> = {};
    for (const fixture of scenario.statements) {
      const issuer = required(scenario.parties.find((party) => party.id === fixture.issuer));
      const key = await testKey(`loadable/${issuer.id}`);
      const statement: JsonObject = {
        ...fixture.value,
        id: required(fixture.identifier),
        issuer: issuer.identity,
        subject: required(fixture.subject),
        claimType: fixture.kind,
        method: fixture.method,
        ...(fixture.asOf ? { asOf: fixture.asOf } : {}),
        terms: required(fixture.terms),
      };
      statements[fixture.id] = { statement, jws: await signClaim(key, statement) };
      for (const { identity } of [sam, north]) {
        cast.pinIssuer(identity.name, issuer.identity, key);
      }
    }
    const storeSpec = required(scenario.stores[0]);
    const intake = new PurposeBoundStore(storeSpec.organization, storeSpec.roles, now);
    const recorder = new TraceRecorder();
    const stores = new Map([[storeSpec.id, intake]]);
    const make = async (
      party: typeof sam,
      handler: string,
      store = new MemoryStateStore(),
      ledger = new MemoryLedger(),
    ) => {
      const name = party.identity.name;
      for (const rule of scenario.trust.sources[name] ?? []) {
        cast.rule(name, rule);
      }
      let nextId = 0;
      const trust = await TrustStore.load(cast.trust.get(name));
      const limits = scenario.mandates.find((mandate) => mandate.agent === name)?.limits;
      const options = {
        identity: party.identity,
        actorKeys: [party.actorKey],
        trust,
        mandateJws: party.mandateJws,
        representationJws: party.representationJws,
        accepted: [CONFIG_ED25519],
        handlers: [
          installHandler(required(scenario.handlerImplementations[handler]), statements, stores),
        ],
        now,
        newId: () => `urn:loadable:${name}:${++nextId}`,
        gates: {
          sink: recorder.sink(name),
          configuration: BASELINE,
          vocabulary: profile.vocabulary,
          identifiers: profile.identifiers,
          purposes: Object.fromEntries(profile.purposes.map(({ id, claims }) => [id, claims])),
          resolver: new TrustResolver({
            principal: name,
            name: (iri) =>
              scenario.parties.find((party) => party.identity === iri)?.name ?? iri ?? "",
            trust,
            root: scenario.trust.root,
          }),
          ...(limits ? { principalLimits: { id: `urn:loadable:limits:${name}`, ...limits } } : {}),
        },
        store,
        ledger,
      };
      return { options, runtime: await AgentRuntime.create(options) };
    };
    const lender = (await make(north, "lender")).runtime;
    let store = new MemoryStateStore();
    let ledger = new MemoryLedger();
    const first = await make(sam, "consumer", store, ledger);
    let consumer = first.runtime;
    expect(
      await consumer.admitStatements(Object.values(statements), {
        subject: sam.identity.party,
        task: "mortgage",
        purpose: PURPOSE.mortgageApplication,
      }),
    ).toEqual({ admitted: 2, refused: 0 });
    const proposal = scenario.script.find((step) => step.id === "apply");
    if (proposal?.type !== "start") throw new Error("Missing mortgage application fixture");
    const opened = await consumer.startNegotiation({
      peer: north.identity,
      operation: PREQUAL_OP,
      terms: required(proposal.contents),
      models: [MODEL_MONTHLY],
      discover: false,
    });
    const conversation = required(opened.conversation);
    const bus = new DirectBus().register(consumer, lender);
    bus.send(consumer, opened);
    let counter: ReturnType<typeof carriageBytes> | undefined;
    await bus.run(({ from, out }) => {
      if (from === lender && out.kind === "propose") counter = carriageBytes(out.wire);
      return undefined;
    });
    const pending = consumer.pendingApprovals();
    expect(pending, JSON.stringify(bus.trace)).toHaveLength(1);
    const head = ledger.head();
    if (reload) {
      store = MemoryStateStore.from(store.snapshot());
      ledger = MemoryLedger.from(structuredClone(ledger.entries()), { expectedHead: head });
      expect(store.load().ledgerAuditHead).toEqual(ledger.head());
      consumer = await AgentRuntime.create({ ...first.options, store, ledger });
      expect(store.load().ledgerAuditHead).toEqual(ledger.head());
    }
    expect(consumer.pendingApprovals()).toEqual(pending);
    expect(await consumer.receive(required(counter))).toMatchObject({
      disposition: "duplicate",
      outbound: [],
    });
    const release = await consumer.submitApproval(
      await cast.approval(sam.identity.name, required(pending[0]).actionDigest, conversation),
    );
    expect(release.outbound.map((message) => message.kind)).toEqual(["accept", "deliver"]);
    const remaining = new DirectBus().register(consumer, lender).send(consumer, release);
    await remaining.run();
    expect(
      remaining.trace.some((row) => row.kind === "receipt" && row.disposition === "accepted"),
    ).toBe(true);
    expect(consumer.pendingApprovals()).toEqual([]);
    const audit = await consumer.auditRecord();
    expect(audit).toMatchObject({ ok: true, entry: ledger.head() });
    expect(audit.inside).toBeGreaterThan(0);
    expect(verifyLedger(ledger.entries())).toMatchObject({ ok: true });
    const { entry: _entry, ...verdict } = audit;
    return {
      conversation: consumer.conversation(conversation)?.phase,
      replies: remaining.trace.map(({ kind, disposition, reason }) => ({
        kind,
        disposition,
        reason,
      })),
      verdict,
    };
  }
  const uninterrupted = await exchange(false);
  expect(await exchange(true)).toEqual(uninterrupted);
});

it("retains monthly spend and asks for approval once the remainder is too small", async () => {
  const f = await paymentFixture();
  for (let i = 0; i < 3; i++) await f.pay(f.rt, `purchase-${i}`);
  await f.pay(f.rt, "purchase-small", 400);
  expect(f.effects()).toBe(4);
  expect(Object.values(f.store.load().paymentTotals)).toEqual([190_000]);
  f.replaceStore(MemoryStateStore.from(f.store.snapshot()));
  f.replaceLedger(MemoryLedger.from(f.ledger.entries(), { expectedHead: f.ledger.head() }));
  const runtime = await f.make();
  const result = await f.pay(runtime, "over-remainder", 500);
  expect(result).toMatchObject({ task: { status: "pending-approval" }, effect: { attempts: 0 } });
  expect(result.pendingApproval).toMatch(/^sha-256:/);
  expect(f.effects()).toBe(4);
  expect(f.recorder.events()).toContainEqual(
    expect.objectContaining({ outcome: "ask-principal", reason: "limit-exceeded" }),
  );
});

it.each([
  "old state and newer ledger",
  "new state and truncated ledger",
])("refuses to reload %s", async (mismatch) => {
  const f = await paymentFixture();
  await f.pay(f.rt, "first");
  const oldSnapshot = f.store.snapshot();
  const oldHead = f.ledger.head();
  const oldEntries = f.ledger.entries().slice();
  await f.pay(f.rt, "second");
  expect(f.effects()).toBe(2);
  expect(f.ledger.head().seq).toBeGreaterThan(oldHead.seq);

  const useOldState = mismatch === "old state and newer ledger";
  const store = MemoryStateStore.from(useOldState ? oldSnapshot : f.store.snapshot());
  const head = useOldState ? f.ledger.head() : oldHead;
  const ledger = MemoryLedger.from(useOldState ? f.ledger.entries() : oldEntries, {
    expectedHead: head,
  });
  f.replaceStore(store);
  f.replaceLedger(ledger);
  await expect(f.make()).rejects.toThrow(/state snapshot.*ledger head/i);
  expect(store.revision).toBe(0);
  expect(ledger.head()).toEqual(head);
});

it("rejects a saved state paired with a fresh ledger", async () => {
  const f = await controlsFixture();
  const runtime = await f.make();
  await f.start(runtime);
  await expect(f.make({ ledger: new MemoryLedger() })).rejects.toThrow(
    /state snapshot.*ledger head/i,
  );
});

it("accepts a crash tail on a live ledger but refuses a truncated, forked or restored-ahead one", async () => {
  // AUTHORED-BY Claude Opus 5.5
  const f = await controlsFixture();
  await f.start(await f.make());
  const saved = f.store.load().ledgerAuditHead;
  if (!saved) throw new Error("Missing saved ledger head");
  const at = "2026-11-21T09:00:00.000Z";
  const tail = {
    type: "message-out",
    kind: "invoke",
    id: "urn:test:tail",
    conversation: "urn:test:c",
    digest: "sha-256=tail",
    at,
  } as const;
  // A crash between the ledger append and the state snapshot leaves the live ledger ahead.
  f.ledger.append(tail as never, at);
  expect(f.ledger.head().seq).toBe(saved.seq + 1);

  const entries = f.ledger.entries();
  const rebuild = (list: readonly (typeof entries)[number][]) => {
    const ledger = new MemoryLedger();
    for (const entry of list) ledger.append(entry.record as never, entry.at);
    return ledger;
  };
  const truncated = rebuild(entries.filter((e) => e.seq < saved.seq));
  await expect(f.make({ ledger: truncated })).rejects.toThrow(/state snapshot.*ledger head/i);
  const forked = rebuild(entries.filter((e) => e.seq < saved.seq));
  forked.append({ ...tail, id: "urn:test:fork" } as never, at);
  forked.append(tail as never, at);
  expect(forked.head().seq).toBeGreaterThanOrEqual(saved.seq);
  await expect(f.make({ ledger: forked })).rejects.toThrow(/state snapshot.*ledger head/i);
  // A ledger restored from a checkpoint is saved with the state, so it may not run ahead.
  const restored = MemoryLedger.from(entries, { expectedHead: f.ledger.head() });
  await expect(f.make({ ledger: restored })).rejects.toThrow(/state snapshot.*ledger head/i);
  // The live ledger with its crash tail still opens, and startup checkpoints the new head.
  await expect(f.make()).resolves.toBeDefined();
  expect(f.store.load().ledgerAuditHead).toEqual(f.ledger.head());
});

it("checkpoints startup and recognises a restored ledger through its structural marker", async () => {
  const f = await controlsFixture();
  await f.make();
  expect(f.store.load().ledgerAuditHead).toEqual(f.ledger.head());
  await f.make(); // Restart with the same in-process ledger and state.
  const structuralLedger = {
    reloaded: true,
    head: f.ledger.head.bind(f.ledger),
    takeBack: f.ledger.takeBack.bind(f.ledger),
    append: f.ledger.append.bind(f.ledger),
    entries: f.ledger.entries.bind(f.ledger),
  };
  await expect(
    f.make({
      store: new MemoryStateStore(),
      ledger: structuralLedger,
    }),
  ).rejects.toThrow(/state snapshot.*ledger head/i);
});

it.each(["head", "takeBack"])("refuses a ledger without %s (CORE-OUT-9a)", async (method) => {
  const f = await controlsFixture();
  const ledger = Object.assign(new MemoryLedger(), { [method]: undefined });
  await expect(f.make({ ledger })).rejects.toThrow("must give its head and take rows back");
});

it("refuses a reloaded state without a ledger checkpoint", async () => {
  const f = await controlsFixture();
  await expect(
    f.make({
      store: MemoryStateStore.from({ version: 1 }),
      ledger: MemoryLedger.from([], { expectedHead: LEDGER_GENESIS }),
    }),
  ).rejects.toThrow(/state snapshot.*ledger head/i);
});

it("retains a stop and refuses a later action after a reload", async () => {
  const f = await controlsFixture();
  const before = await f.make();
  expect((await f.start(before)).outbound).toHaveLength(1);
  await before.stop(await f.instruction("stop", 1));
  const after = await f.make({
    store: MemoryStateStore.from(f.store.snapshot()),
    ledger: MemoryLedger.from(f.ledger.entries(), { expectedHead: f.ledger.head() }),
  });
  expect(await f.start(after)).toMatchObject({ reason: "stopped-by-principal", outbound: [] });
});

it("retains an exhausted task step budget after a reload", async () => {
  const f = await controlsFixture();
  const options = {
    limits: { maxStepsPerTask: 1 },
    gates: { taskId: "urn:task:loadable-catalogue" },
  };
  const before = await f.make(options);
  expect((await f.start(before)).outbound).toHaveLength(1);
  const after = await f.make({
    ...options,
    store: MemoryStateStore.from(f.store.snapshot()),
    ledger: MemoryLedger.from(f.ledger.entries(), { expectedHead: f.ledger.head() }),
  });
  expect(await f.start(after)).toMatchObject({ reason: "budget-exceeded", outbound: [] });
});

it("normalises a loaded snapshot and increments the revision on every save", () => {
  const state = new MemoryStateStore();
  expect(state.revision).toBe(0);
  expect(JSON.parse(state.snapshot())).toEqual(state.load());
  const loaded = MemoryStateStore.from({ version: 1, descriptionAddresses: [descriptionUrl] });
  expect(loaded.revision).toBe(0);
  expect(JSON.parse(loaded.snapshot())).toEqual({
    ...state.load(),
    descriptionAddresses: [descriptionUrl],
  });
  const snapshot = loaded.snapshot();
  for (const revision of [1, 2]) {
    loaded.save(loaded.load());
    expect(loaded.revision).toBe(revision);
    expect(loaded.snapshot()).toBe(snapshot);
  }
  expect(() => MemoryStateStore.from({ version: 2 })).toThrow(/unsupported state version/);
});

const sample = () => {
  const ledger = new MemoryLedger();
  ledger.append({ type: "note", detail: { value: 1 } }, at);
  ledger.append({ type: "note", detail: { value: 2 } }, at);
  ledger.append({ type: "note", detail: { value: 3 } }, at);
  return ledger;
};

it.each([
  ["altered record", ([a, b, c]: LedgerEntry[]) => [a, { ...b, record: { type: "altered" } }, c]],
  ["sequence gap", ([a, , c]: LedgerEntry[]) => [a, c]],
  ["wrong prev", ([a, b, c]: LedgerEntry[]) => [a, { ...b, prev: LEDGER_GENESIS.hash }, c]],
  ["out-of-order sequence", ([a, b, c]: LedgerEntry[]) => [a, c, b]],
])("refuses a saved ledger with %s", (_name, corrupt) => {
  const ledger = sample();
  const entries = corrupt([...ledger.entries()]);
  expect(verifyLedger(entries as LedgerEntry[]).ok).toBe(false);
  expect(() =>
    MemoryLedger.from(entries as LedgerEntry[], { expectedHead: ledger.head() }),
  ).toThrow(/corrupt ledger/i);
});

it("rejects a truncated saved chain when given the persisted head", () => {
  const ledger = sample();
  const truncated = ledger.entries().slice(0, -1);
  expect(verifyLedger(truncated).ok).toBe(true);
  expect(() => MemoryLedger.from(truncated, { expectedHead: ledger.head() })).toThrow(
    /trusted head/i,
  );
});

it("requires a saved head even when called from JavaScript", () => {
  expect(() => Reflect.apply(MemoryLedger.from, MemoryLedger, [[]])).toThrow(/head/i);
});

it("loads an independent copy and returns only entries after a verified head", () => {
  const initial = sample();
  const saved = structuredClone([...initial.entries()]);
  const ledger = MemoryLedger.from(saved, { expectedHead: initial.head() });
  const first = required(saved[0]);
  const last = required(saved[2]);
  expect(ledger.entriesSince(LEDGER_GENESIS)).toEqual(saved);
  expect(ledger.entriesSince(first)).toEqual(saved.slice(1));
  expect(ledger.entriesSince(last)).toEqual([]);
  expect(() => ledger.entriesSince({ seq: first.seq, hash: last.hash })).toThrow(/head/i);
  expect(() => ledger.entriesSince({ seq: 99, hash: last.hash })).toThrow(/head/i);
  const appended = ledger.append({ type: "next" }, at);
  expect(appended).toMatchObject({ seq: 4, prev: last.hash });
  expect(appended.recordDigest).toBeUndefined();
  expect(ledger.entriesSince(last)).toEqual([appended]);
  Reflect.set(first.record.detail as object, "value", 99);
  saved.splice(1);
  expect(verifyLedger(ledger.entries()).ok).toBe(true);
});

it("retains the current range commitment mode of a mixed chain and supports empty reloads", () => {
  const legacy = sample();
  legacy.enableRangeCommitments();
  legacy.append({ type: "range" }, at);
  const loaded = MemoryLedger.from(legacy.entries(), { expectedHead: legacy.head() });
  const next = loaded.append({ type: "range" }, at);
  expect(next.recordDigest).toMatch(/^sha-256:/);
  expect(verifyLedger(loaded.entries()).ok).toBe(true);
  const empty = MemoryLedger.from([], { expectedHead: LEDGER_GENESIS, rangeCommitments: true });
  expect(empty.head()).toEqual(LEDGER_GENESIS);
  expect(empty.entriesSince(LEDGER_GENESIS)).toEqual([]);
  expect(empty.append({ type: "range" }, at).recordDigest).toMatch(/^sha-256:/);
});

it.each([
  { version: 2, items: [] },
  { version: 1, items: [], tombstones: [{ id: "urn:incomplete" }] },
])("validates a snapshot returned by a purpose store persistence backend", (snapshot) => {
  const ledger = new MemoryLedger();
  expect(
    () =>
      new SharedPurposeBoundStore("urn:organisation", [], now, undefined, {
        ledger,
        load: () => snapshot,
        save: () => {},
      }),
  ).toThrow(/purpose store.*malformed/i);
  expect(ledger.head()).toEqual(LEDGER_GENESIS);
});

it("keeps file store use, setup, fixed keys, test doubles and the runner out of the host import graph", () => {
  const src = resolve(import.meta.dirname, "../src");
  const visited = new Set<string>();
  const violations: string[] = [];
  const visitFile = (file: string) => {
    if (visited.has(file)) return;
    visited.add(file);
    const path = relative(src, file);
    if (
      ["setup.ts", "reference/keys.ts", "engine/run.ts", "engine/load.ts"].includes(path) ||
      path.startsWith("../test/doubles/")
    ) {
      violations.push(path);
    }
    const source = ts.createSourceFile(
      file,
      readFileSync(file, "utf8"),
      ts.ScriptTarget.Latest,
      true,
    );
    const visit = (node: ts.Node) => {
      if (
        ts.isIdentifier(node) &&
        ["FileLedger", "FileStateStore"].includes(node.text) &&
        !(
          ts.isClassDeclaration(node.parent) &&
          node.parent.name === node &&
          ["store/ledger.ts", "store/state.ts"].includes(path)
        )
      ) {
        violations.push(`${path}: ${node.text}`);
      }
      let specifier: ts.Expression | undefined;
      if (ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly) {
        const bindings = node.importClause?.namedBindings;
        if (
          !bindings ||
          !ts.isNamedImports(bindings) ||
          bindings.elements.some((name) => !name.isTypeOnly) ||
          node.importClause?.name
        ) {
          specifier = node.moduleSpecifier;
        }
      } else if (ts.isExportDeclaration(node) && !node.isTypeOnly) {
        specifier = node.moduleSpecifier;
      } else if (
        ts.isCallExpression(node) &&
        node.expression.kind === ts.SyntaxKind.ImportKeyword
      ) {
        specifier = node.arguments[0];
      }
      if (specifier && ts.isStringLiteral(specifier) && specifier.text.startsWith(".")) {
        const target = resolve(dirname(file), specifier.text.replace(/\.js$/, ".ts"));
        if (target.endsWith(".ts") && existsSync(target)) visitFile(target);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  };
  visitFile(resolve(src, "host.ts"));
  expect(violations).toEqual([]);
});

it("exports the runtime, stores and installer through the host entry point", async () => {
  const host = await import("../src/host.js");
  expect(host).toMatchObject({
    AgentRuntime,
    BASELINE,
    DirectBus,
    MemoryLedger,
    MemoryStateStore,
    TraceRecorder,
    TrustResolver,
    TrustStore,
    carriageBytes,
    generateSigningKey,
    installHandler,
    verifyLedger,
  });
  for (const name of [
    "loadSigningKey",
    "signMandate",
    "signApproval",
    "signPrincipalInstruction",
  ]) {
    expect(host).toHaveProperty(name, expect.any(Function));
  }
  expect(host).not.toHaveProperty("FileStateStore");
  expect(host).not.toHaveProperty("FileLedger");
});
