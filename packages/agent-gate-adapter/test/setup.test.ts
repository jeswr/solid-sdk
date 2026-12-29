// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-80j)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80a)
// AUTHORED-BY Codex GPT-6 (Review round 7)
/** biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers. */

import {
  applicationTermsFor,
  ConsumerMortgageHandler,
  MODEL_MONTHLY,
  PREQUAL_OP,
} from "@jeswr/agent-reference/domains/mortgage";
import { signMandate } from "@jeswr/agent-reference/mechanisms/mandate";
import { TrustStore } from "@jeswr/agent-reference/mechanisms/trust";
import { CONFIG_ED25519 } from "@jeswr/agent-reference/profile/configurations";
import { testKey } from "@jeswr/agent-reference/reference/keys";
import { AgentRuntime } from "@jeswr/agent-reference/runtime/agent";
import { provisionAgent } from "@jeswr/agent-reference/setup";
import { FileLedger, MemoryLedger } from "@jeswr/agent-reference/store/ledger";
import { FileStateStore, MemoryStateStore } from "@jeswr/agent-reference/store/state";
import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { expect, test } from "vitest";
import { Adapter, trackCheckpoint } from "../src/adapter.js";
import { loadGateKey } from "../src/approvals.js";
import { loadPrincipalKey } from "../src/approve.js";
import { adapterCli } from "../src/cli.js";
import {
  denyAll,
  gateKeyPath,
  init,
  installMandate,
  ledgerFile,
  ledgerStatus,
  pin,
  requireSeparatePrincipal,
  stateFile,
  storedGate,
} from "../src/setup.js";

test.each([
  true,
  false,
])("uses the public mirror flag at adapter startup when configured is %s", async (configured) => {
  const root = mkdtempSync(join(tmpdir(), "adapter-mirror-"));
  const actor = "https://applicant.example/#gate";
  const party = "https://applicant.example/#principal";
  const ledger = new MemoryLedger();
  const { store, checkpoint } = trackCheckpoint(new MemoryStateStore());
  const runtime = await AgentRuntime.create({
    identity: { actor, party },
    accepted: [CONFIG_ED25519],
    trust: await TrustStore.load({ version: 1, owner: party, keys: [], sourceAuthority: [] }),
    handlers: [],
    ledger,
    store,
    ...(configured ? { gates: { recordMirror: { flush: async () => true } } } : {}),
  });
  try {
    const requestKey = await testKey("adapter startup request key");
    const reads: PropertyKey[] = [];
    const exposed = new Proxy(runtime, {
      get(target, property) {
        reads.push(property);
        const value = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const create = () =>
      new Adapter({
        runtime: exposed,
        stateDir: root,
        approvals: join(root, "approvals"),
        prompts: new Map(),
        operations: new Map(),
        carry: async () => [],
        requestKey,
        ledger,
        checkpoint,
      });
    if (configured) {
      expect(() => create()).toThrow(/record mirror/);
      for (const directory of ["proposals", "admissions", "presented", "answers"])
        expect(existsSync(join(root, directory))).toBe(false);
      expect(reads).toEqual(["assertHostAgreementSupport", "hasRecordMirror"]);
    } else {
      expect(create()).toBeInstanceOf(Adapter);
      // Startup also reconciles the ledger tail with the saved head (recoverRecord).
      expect(reads).toEqual([
        "assertHostAgreementSupport",
        "hasRecordMirror",
        "recoverRecord",
        "pendingApprovals",
      ]);
    }
    expect(runtime).toHaveProperty("hasRecordMirror", configured);
  } finally {
    runtime.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("provisions separate key files, checks both pin thumbprints and verifies the saved ledger", async () => {
  const root = mkdtempSync(join(tmpdir(), "adapter-setup-"));
  const directory = join(root, "gate");
  const ownerDir = join(root, "owner");
  const actor = "https://applicant.example/#gate";
  const owner = "https://applicant.example/#principal";
  let checkpoint: { state: Buffer; head: { seq: number; hash: string } } | undefined;
  try {
    await expect(init(directory, join(directory, "nested"), actor, owner)).rejects.toThrow(
      /outside/,
    );
    expect(existsSync(directory)).toBe(false);
    await init(directory, ownerDir, actor, owner);
    expect(() => requireSeparatePrincipal(directory)).toThrow(/separate/);
    const stored = await storedGate(directory);
    expect(stored.ownerCustody).toBe("separate");
    expect(existsSync(join(directory, "keys", "owner.private.jwk.json"))).toBe(false);
    const keyPath = join(ownerDir, "gate", "owner.private.jwk.json");
    expect(statSync(keyPath).mode & 0o777).toBe(0o600);
    // The principal's pinned copy of the gate key verifies the gate's approval requests.
    expect(await loadGateKey(gateKeyPath(ownerDir, "gate"))).toEqual({
      kid: stored.actorKey.kid,
      alg: stored.actorKey.alg,
      publicJwk: stored.actorKey.publicJwk,
    });
    const principal = await loadPrincipalKey(keyPath);

    const now = () => new Date("2026-10-19T08:00:00Z");
    const peer = await provisionAgent({
      identity: {
        name: "lender",
        actor: "https://lender.example/#gate",
        party: "https://lender.example/#org",
      },
      now: now(),
      mandate: denyAll,
      representationOperations: [PREQUAL_OP.id],
    });
    const card = { ...peer.card, endpoints: ["https://lender.example/a2a"] };
    const cardPath = join(root, "card.json");
    writeFileSync(cardPath, JSON.stringify(card));
    await expect(pin(directory, cardPath, "wrong", card.actorKey.kid)).rejects.toThrow(
      /thumbprints/,
    );
    const args = [
      "--dir",
      directory,
      "pin",
      cardPath,
      "--party-thumbprint",
      card.partyKey.kid,
      "--actor-thumbprint",
      card.actorKey.kid,
    ];
    await expect(adapterCli(args)).rejects.toThrow(/--default-lifetime-days/);
    await expect(adapterCli([...args, "--default-lifetime-days", "0"])).rejects.toThrow(
      /positive whole number/,
    );
    await pin(directory, cardPath, card.partyKey.kid, card.actorKey.kid, {
      now,
      defaultLifetimeDays: 365,
    });
    const pinned = await storedGate(directory);
    const trust = await TrustStore.load(pinned.trust);
    expect(trust.data.keys.at(-1)?.validUntil).toBe("2027-10-19T08:00:00.000Z");
    expect(trust.actorEndpoints(card.actor)).toEqual(card.endpoints);

    const mandate = denyAll({
      actor,
      owner,
      validFrom: new Date(Date.now() - 60_000).toISOString(),
      validUntil: new Date(Date.now() + 60_000).toISOString(),
    });
    const mandatePath = join(root, "mandate.jws");
    writeFileSync(mandatePath, await signMandate(peer.ownerKey, mandate));
    await expect(installMandate(directory, mandatePath)).rejects.toThrow(/verification/);
    const signed = await signMandate(principal, mandate);
    writeFileSync(mandatePath, signed);
    await installMandate(directory, mandatePath);
    expect((await storedGate(directory)).mandateJws).toBe(signed);

    const store = new FileStateStore(stateFile(directory));
    const runtime = await AgentRuntime.create({
      identity: pinned.identity,
      actorKeys: [pinned.actorKey],
      accepted: pinned.identity.accepted,
      trust,
      mandateJws: signed,
      handlers: [
        new ConsumerMortgageHandler([], {
          requireProhibited: [],
          maxRetentionDays: 90,
          allowedOnward: [],
        }),
      ],
      store,
      ledger: new FileLedger(ledgerFile(directory)),
    });
    try {
      const blocked = await runtime.startNegotiation({
        operation: PREQUAL_OP,
        peer: { actor: card.actor, party: card.party },
        models: [MODEL_MONTHLY],
        terms: applicationTermsFor(owner, 450000, 380000),
        configuration: CONFIG_ED25519,
        discover: false,
      });
      expect(blocked.outbound).toEqual([]);
      expect(blocked.decisions).toContainEqual(expect.objectContaining({ outcome: "deny" }));
      const head = runtime.recordHead();
      expect(ledgerStatus(directory)).toEqual({
        ok: true,
        head,
        ledgerHead: head,
        ledger: expect.objectContaining({ ok: true }),
      });
      checkpoint = { state: readFileSync(stateFile(directory)), head };
      // A second recorded refusal, whose state save is rolled back below like a crash would.
      await runtime.startNegotiation({
        operation: PREQUAL_OP,
        peer: { actor: card.actor, party: card.party },
        models: [MODEL_MONTHLY],
        terms: applicationTermsFor(owner, 450000, 380000),
        configuration: CONFIG_ED25519,
        discover: false,
      });
      expect(runtime.recordHead().seq).toBeGreaterThan(head.seq);
    } finally {
      runtime.close();
    }
    const saved = checkpoint;
    if (!saved) throw new Error("Missing checkpoint");
    writeFileSync(stateFile(directory), saved.state);
    const tail = ledgerStatus(directory);
    expect(tail).toMatchObject({
      ok: false,
      head: saved.head,
      ledger: { ok: true },
      uncommitted: { fromSeq: saved.head.seq + 1, recoverable: true },
    });
    expect(tail.ledgerHead.seq).toBeGreaterThan(saved.head.seq);
    expect(tail.uncommitted?.toSeq).toBe(tail.ledgerHead.seq);
    expect(tail.uncommitted?.rows).toBe(tail.ledgerHead.seq - saved.head.seq);
    // The engine agrees: it reloads at the saved checkpoint and does not count the tail.
    const reloaded = await AgentRuntime.create({
      identity: pinned.identity,
      actorKeys: [pinned.actorKey],
      accepted: pinned.identity.accepted,
      trust,
      mandateJws: signed,
      handlers: [],
      store: new FileStateStore(stateFile(directory)),
      ledger: new FileLedger(ledgerFile(directory)),
    });
    try {
      expect(reloaded.recordHead()).toEqual(saved.head);
    } finally {
      reloaded.close();
    }
    // A row past the checkpoint stored physically before it: the engine refuses that prefix.
    const original = readFileSync(ledgerFile(directory), "utf8");
    const blocks: string[] = [];
    let block = "";
    for (const line of original.split(/(?<=\n)/)) {
      block += line;
      if (line.includes("<https://w3id.org/jeswr/awp#entryHash>")) {
        blocks.push(block);
        block = "";
      }
    }
    const at = new FileLedger(ledgerFile(directory))
      .entries()
      .findIndex(({ seq }) => seq === saved.head.seq);
    const [moved] = blocks.splice(at + 1, 1);
    blocks.splice(at, 0, moved ?? "");
    writeFileSync(ledgerFile(directory), blocks.join("") + block);
    expect(ledgerStatus(directory)).toMatchObject({
      ok: false,
      ledger: { ok: false },
      uncommitted: { recoverable: false },
    });
    writeFileSync(ledgerFile(directory), original);
    expect(ledgerStatus(directory)).toMatchObject({ uncommitted: { recoverable: true } });
    // Without any saved checkpoint every row is uncommitted and the engine cannot resume.
    rmSync(stateFile(directory));
    expect(ledgerStatus(directory)).toMatchObject({
      ok: false,
      head: { seq: 0 },
      ledger: { ok: true },
      uncommitted: { fromSeq: 1, recoverable: false },
    });
    appendFileSync(ledgerFile(directory), "not a record\n");
    expect(() => ledgerStatus(directory)).toThrow();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("refuses to verify a damaged append after the saved ledger head", () => {
  const directory = mkdtempSync(join(tmpdir(), "adapter-ledger-status-"));
  const path = ledgerFile(directory);
  const store = new FileStateStore(stateFile(directory));
  try {
    const ledger = new FileLedger(path);
    const at = "2026-11-13T09:00:00.000Z";
    ledger.append({ type: "fictional-checkpoint" }, at);
    const head = ledger.head();
    store.save({ ...store.load(), ledgerAuditHead: head });
    ledger.append({ type: "fictional-append" }, at);
    expect(ledgerStatus(directory)).toMatchObject({
      head,
      ledgerHead: ledger.head(),
      ledger: { ok: true },
      observedLedger: { ok: true },
    });

    const complete = readFileSync(path, "utf8");
    const damaged = complete.replace(/#entryHash>(?=[^\n]*\n$)/, "#entryHashDamaged>");
    expect(damaged).not.toBe(complete);
    writeFileSync(path, damaged);
    expect(() => ledgerStatus(directory)).toThrow(/record block/i);
    expect(readFileSync(path, "utf8")).toBe(damaged);

    const torn = complete.slice(0, complete.lastIndexOf("\n", complete.length - 2) + 1);
    writeFileSync(path, torn);
    expect(new FileLedger(path, { allowIncompleteTail: true }).hasIncompleteTail).toBe(true);
    expect(() => ledgerStatus(directory)).toThrow(/incomplete record block/i);
    expect(readFileSync(path, "utf8")).toBe(torn);
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
