// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-37)
import { BASELINE, DirectBus, digestContent, TraceRecorder } from "@jeswr/agent-reference/host";
import { expect, it } from "vitest";
import { EngineHost } from "../src/engine/host/host.js";
import { PURPOSE } from "../src/engine/host/mandate.js";
import { type EngineOpenOptions, type EngineSnapshot, sign } from "../src/engine/host/persist.js";
import {
  actorPeer,
  createWorld,
  newUrn,
  operation,
  PAGE,
  PAGE_PUBLISHER,
  productById,
  sourceClaim,
} from "../src/engine/host/world.js";
import type { EngineStorage, StoredEngine } from "../src/engine/storage.js";
import { approval } from "./helpers/host.js";

it("delivers the Roadrunner page and stops the upsell on two reloads of a legacy profile", async () => {
  let time = Date.parse("2026-11-29T10:00:00Z");
  let snapshot: EngineSnapshot | undefined;
  const load = async (): Promise<StoredEngine> => ({
    generation: snapshot?.generation ?? 0,
    principalKid: snapshot?.principal.kid,
    snapshot: structuredClone(snapshot),
    invalid: false,
    stopped: false,
    halted: false,
    interrupted: false,
    stops: [],
  });
  const storage: EngineStorage = {
    load,
    loadControl: load,
    begin: async () => {},
    commit: async (checkpoint, generation) => {
      expect(generation).toBe(snapshot?.generation ?? 0);
      const next = checkpoint as unknown as EngineSnapshot;
      const runtimes = Object.fromEntries(
        Object.entries(next.runtimes).map(([id, runtime]) => {
          const previous = snapshot?.runtimes[id];
          return [
            id,
            {
              ...runtime,
              state: runtime.state ?? previous?.state,
              entries: [...(previous?.entries ?? []), ...runtime.entries],
            },
          ];
        }),
      );
      snapshot = structuredClone({ ...next, version: 2, generation: generation + 1, runtimes });
      return snapshot.generation;
    },
    clear: async () => {
      throw new Error("Unexpected checkpoint discard");
    },
    clearOtherMode: async () => {},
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
  if (!snapshot) throw new Error("Expected an initialized checkpoint");

  // Use the original subjectless claim format and admit it at both ends before saving.
  const { principal } = snapshot;
  const world = await createWorld(
    { publicKey: principal.publicJwk, sign: (bytes, kind) => sign(principal, bytes, kind) },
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

  const runtimes = Object.fromEntries(
    await Promise.all(
      [...world.checkpoints].map(async ([id, item]) => {
        await item.runtime.checkpoint();
        const prior = snapshot?.runtimes[id];
        return [
          id,
          {
            ...prior,
            state: item.cursor.state.snapshot(),
            entries: item.cursor.ledger.entries(),
          },
        ];
      }),
    ),
  ) as EngineSnapshot["runtimes"];
  snapshot = structuredClone({ ...snapshot, runtimes });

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
