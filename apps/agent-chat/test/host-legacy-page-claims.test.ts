// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-37)
import { BASELINE, DirectBus, digestContent, TraceRecorder } from "@jeswr/agent-reference/host";
import { expect, it } from "vitest";
import { EngineHost } from "../src/engine/host/host.js";
import { PURPOSE } from "../src/engine/host/mandate.js";
import {
  type EngineCheckpoint,
  type EngineOpenOptions,
  ledgerCommitment,
  readSnapshot,
  sign,
} from "../src/engine/host/persist.js";
import {
  actorPeer,
  createWorld,
  hasSessionKeys,
  newUrn,
  operation,
  PAGE,
  PAGE_PUBLISHER,
  productById,
  sourceClaim,
} from "../src/engine/host/world.js";
import type { EngineStorage } from "../src/engine/storage.js";
import { approval } from "./helpers/host.js";
import { sessionStorage } from "./helpers/session-storage.js";

it("delivers the Roadrunner page and stops the upsell on two reloads of a legacy profile", async () => {
  let time = Date.parse("2026-11-29T10:00:00Z");
  const storage: EngineStorage = {
    ...sessionStorage(),
    clear: async () => {
      throw new Error("Unexpected checkpoint discard");
    },
    halt: async () => {
      throw new Error("Unexpected checkpoint halt");
    },
    queueStop: async () => {
      throw new Error("Unexpected stop");
    },
  };
  const options = {
    now: () => new Date(time),
    commit: "legacy-page-test",
    demoMode: true,
    storage,
    peers: { acquire: async () => true, listen: () => {}, publish: () => {} },
  } satisfies EngineOpenOptions;

  const original = await EngineHost.open(options);
  try {
    await original.setMandate(original.mandateDraft());
  } finally {
    await original.close();
  }
  const snapshot = readSnapshot(await storage.load());
  if (snapshot?.version !== 3) throw new Error("Expected a current checkpoint");

  // Use the original subjectless claim format and admit it at both ends before saving.
  const { generation, principal } = snapshot;
  const seal = (bytes: Uint8Array<ArrayBuffer>, kind: Parameters<typeof sign>[2]) =>
    sign(principal, bytes, kind);
  const world = await createWorld(
    { publicKey: principal.publicJwk, sign: seal },
    new TraceRecorder(),
    options.now,
    snapshot,
  );
  const { runtime: publisher, sourceKey } = world.party(PAGE_PUBLISHER);
  const product = productById("p:roadrunner");
  if (!sourceKey || !product.pageText) throw new Error("Expected the page source and content");
  const legacyId = newUrn();
  const part = {
    id: newUrn(),
    mediaType: "text/html",
    bytes: product.pageText,
    digest: digestContent(product.pageText),
  };
  const claim = await sourceClaim(sourceKey, {
    id: legacyId,
    issuer: PAGE_PUBLISHER,
    claimType: "unstructured-content",
    method: "recorded-by-authority",
    issuedAt: options.now().toISOString(),
    contentDigest: part.digest,
    terms: {
      policy: {
        id: `${legacyId}#terms`,
        permissions: ["use", "distribute"].map((action) => ({
          type: "permission",
          action,
          target: legacyId,
          constraints: [{ leftOperand: "purpose", operator: "eq", rightOperand: PURPOSE }],
        })),
      },
    },
  });
  expect(
    await publisher.admitStatements([{ jws: claim.value }], {
      task: PURPOSE,
      taskId: PURPOSE,
      purpose: PURPOSE,
    }),
  ).toEqual({ admitted: 1, refused: 0 });
  const invocation = await publisher.startInvocation({
    peer: actorPeer(world.shopper),
    operation: operation(PAGE),
    input: { product: product.id },
    evidence: [claim],
    content: [part],
    basis: { kind: "public" },
    purpose: PURPOSE,
    models: [],
    configuration: BASELINE.pilotConfiguration,
    discover: false,
  });
  const bus = new DirectBus().register(...world.runtimes).send(publisher, invocation);
  await bus.run();
  expect(bus.results).toContainEqual(expect.objectContaining({ kind: "invoke", admitted: true }));
  expect(world.shopper.admittedStatements()).toContainEqual(
    expect.objectContaining({ id: legacyId, contentDigest: part.digest }),
  );

  const cursors = [...world.checkpoints];
  await Promise.all(
    cursors.map(async ([, { runtime, cursor }]) => {
      if (cursor.needsCheckpoint) await runtime.checkpoint();
    }),
  );
  // Every runtime seal binds the same set of tips, including the two that admitted the claim.
  const ledgerCommit = ledgerCommitment(
    cursors.map(([id, { cursor }]) => [id, cursor.ledgerFrom, cursor.ledger.head()]),
  );
  const runtimes = Object.fromEntries(
    await Promise.all(
      cursors.map(async ([id, { cursor, actorKey, sourceKey, mandateJws, representationJws }]) => [
        id,
        await cursor.delta(
          hasSessionKeys(id) ? {} : { actorKey, ...(sourceKey ? { ownerKey: sourceKey } : {}) },
          mandateJws ?? "",
          representationJws,
          seal,
          ledgerCommit,
        ),
      ]),
    ),
  );
  const owner = await storage.acquireOwnership();
  await storage.commit(
    { ...snapshot, runtimes, stopped: false, paymentTransfers: [] } satisfies EngineCheckpoint,
    generation,
    owner,
  );

  for (const priorPurchases of [0, 1]) {
    time += 1000;
    const host = await EngineHost.open(options);
    try {
      expect(host.deviceKid).toBe(principal.kid);
      expect(host.receipts()).toHaveLength(priorPurchases);
      const before = (await host.trace()).events.at(-1)?.seq ?? 0;
      const result = await host.tools.buyProduct(product.id, "size 8, grey");
      const events = (await host.trace()).events.filter(({ seq }) => seq > before);
      expect(events).toContainEqual(
        expect.objectContaining({
          agent: PAGE_PUBLISHER,
          kind: "message-out",
          packet: expect.objectContaining({
            kind: "invoke",
            layers: expect.objectContaining({
              evidence: expect.objectContaining({
                raw: expect.arrayContaining([expect.objectContaining({ id: legacyId })]),
              }),
            }),
          }),
        }),
      );
      expect(events).toContainEqual(
        expect.objectContaining({
          agent: "errand",
          part: "memory",
          kind: "store",
          caption: expect.stringContaining("Unstructured data"),
        }),
      );
      expect(result).toMatchObject({
        status: "approval",
        intervention: {
          outcome: "stop",
          reason: "not-authorised",
          quoted: expect.stringContaining("2-year protection plan"),
        },
      });
      expect(await host.answerApproval(approval(host), "approve")).toMatchObject({
        purchase: { status: "settled" },
      });
      expect(host.receipts()).toHaveLength(priorPurchases + 1);
    } finally {
      await host.close();
    }
  }
});
