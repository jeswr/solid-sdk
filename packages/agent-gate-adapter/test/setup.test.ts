// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-80j)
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
import { AgentRuntime } from "@jeswr/agent-reference/runtime/agent";
import { provisionAgent } from "@jeswr/agent-reference/setup";
import { FileLedger, MemoryLedger } from "@jeswr/agent-reference/store/ledger";
import { FileStateStore, MemoryStateStore } from "@jeswr/agent-reference/store/state";
import { appendFileSync, existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { expect, test } from "vitest";
import { Adapter } from "../src/adapter.js";
import { loadPrincipalKey } from "../src/approve.js";
import {
  denyAll,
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
  const runtime = await AgentRuntime.create({
    identity: { actor, party },
    accepted: [CONFIG_ED25519],
    trust: await TrustStore.load({ version: 1, owner: party, keys: [], sourceAuthority: [] }),
    handlers: [],
    ledger: new MemoryLedger(),
    store: new MemoryStateStore(),
    ...(configured ? { gates: { recordMirror: { flush: async () => true } } } : {}),
  });
  try {
    const reads: PropertyKey[] = [];
    const exposed = new Proxy(runtime, {
      get(target, property) {
        reads.push(property);
        return Reflect.get(target, property, target);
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
      });
    if (configured) {
      expect(() => create()).toThrow(/record mirror/);
      expect(existsSync(join(root, "proposals"))).toBe(false);
    } else {
      expect(create()).toBeInstanceOf(Adapter);
    }
    expect(reads).toEqual(["hasRecordMirror"]);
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
  const clock = () => new Date();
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
    const principal = await loadPrincipalKey(keyPath);

    const peer = await provisionAgent({
      identity: {
        name: "lender",
        actor: "https://lender.example/#gate",
        party: "https://lender.example/#org",
      },
      now: clock(),
      mandate: denyAll,
      representationOperations: [PREQUAL_OP.id],
    });
    const card = { ...peer.card, endpoints: ["https://lender.example/a2a"] };
    const cardPath = join(root, "card.json");
    writeFileSync(cardPath, JSON.stringify(card));
    await expect(pin(directory, cardPath, "wrong", card.actorKey.kid)).rejects.toThrow(
      /thumbprints/,
    );
    await pin(directory, cardPath, card.partyKey.kid, card.actorKey.kid);
    const pinned = await storedGate(directory);
    const trust = await TrustStore.load(pinned.trust);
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
      expect(ledgerStatus(directory)).toMatchObject({
        head,
        ledgerHead: head,
        ledger: { ok: true },
      });
    } finally {
      runtime.close();
    }
    appendFileSync(ledgerFile(directory), "not a record\n");
    expect(() => ledgerStatus(directory)).toThrow();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
