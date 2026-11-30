// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-80h)
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { mkdtempSync, rmSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { tmpdir } from "os";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { expect, it, onTestFinished } from "vitest";
import type { JsonObject } from "../src/core/types.js";
import { testKey } from "../src/reference/keys.js";
import { craftSigned, signClaim } from "../src/scenarios/common.js";
import { FileLedger } from "../src/store/ledger.js";
import { FileStateStore, type RuntimeState } from "../src/store/state.js";
import { controlsFixture, principal, required } from "./helpers/runtime-controls.js";

const issuer = "urn:test:fictional-assessor";
const purpose = "urn:test:assessment-purpose";
const task = "urn:test:assessment-task";
const weaker = "urn:test:weaker-assessment";
const stronger = "urn:test:stronger-assessment";

function statement(id: string, day: number, value: string) {
  return {
    id,
    claimType: "assessment",
    issuer,
    subject: "urn:test:assessment-subject",
    asOf: `2026-11-${day}T09:00:00.000Z`,
    method: "recorded-by-authority",
    value,
  };
}

async function fixture() {
  const directory = mkdtempSync(join(tmpdir(), "awp-admitted-precedence-"));
  let close = () => {};
  onTestFinished(() => {
    close();
    rmSync(directory, { recursive: true, force: true });
  });
  const f = await controlsFixture();
  const key = await testKey("awp-admitted-precedence:issuer");
  f.cast.pinIssuer(principal.name, issuer, key);
  f.cast.rule(principal.name, {
    id: "urn:test:assessment-sources",
    version: "1",
    source: issuer,
    claimTypes: ["assessment"],
    subjects: "any",
  });
  const open = async () => {
    const ledger = new FileLedger(join(directory, "ledger"));
    const runtime = await f.make({
      store: new FileStateStore(join(directory, "state")),
      ledger,
      handlers: [
        {
          ...f.handler,
          onInvoke: (_context, { input }) =>
            input.refuse ? { type: "refuse", reason: "not-authorised" } : { type: "none" },
        },
      ],
      gates: {
        taskId: task,
        reliance: {
          id: "urn:test:assessment-reliance",
          rules: [
            {
              id: "urn:test:assessment-fitness",
              claimType: "assessment",
              methods: ["recorded-by-authority"],
              maxAgeDays: 30,
              text: "Use the newer assessment from the accepted source.",
              precedence: { sources: [issuer], freshness: "newer-first" },
            },
          ],
        },
      },
    });
    close = () => runtime.close();
    return { runtime, ledger };
  };
  let { runtime, ledger } = await open();
  let sequence = 0;
  const admittedReceipts = new Set<string>();

  return {
    async deliver(
      claim: JsonObject | JsonObject[],
      {
        refusal,
        withReceipt = true,
        usePurpose = purpose,
      }: { refusal?: "not-authorised" | "tie"; withReceipt?: boolean; usePurpose?: string } = {},
    ) {
      const message = f.message(++sequence);
      const receipt = `urn:test:assessment-receipt:${sequence}`;
      const evidence = await Promise.all(
        (Array.isArray(claim) ? claim : [claim]).map(async (statement) => ({
          role: "credential",
          format: "jws-compact",
          value: await signClaim(key, statement),
        })),
      );
      const wire = await craftSigned(f.peer, {
        ...message,
        from: { actor: f.peer.identity.actor },
        body: {
          ...message.body,
          purpose: usePurpose,
          input: { refuse: refusal === "not-authorised" },
        },
        evidence,
      });
      const result = await runtime.receive(wire, withReceipt ? { admissionReceipt: receipt } : {});
      if (refusal === "tie") {
        expect(ledger.entries().map(({ record }) => record)).toContainEqual({
          type: "precedence-unresolved",
          statements: [weaker, stronger],
          purpose: usePurpose,
        });
        // The inbound challenge's diagnostic text is held by the outbound gate.
        expect(result.reason).toBe("context-not-clear");
      } else {
        expect(result.reason).toBe(refusal);
      }
      if (!refusal) {
        expect(result).toMatchObject({ disposition: "accepted", admitted: true });
        if (withReceipt) admittedReceipts.add(receipt);
      }
    },
    recall(includeSuperseded = false) {
      return runtime
        .admittedFacts({ includeSuperseded, isAdmittedReceipt: (id) => admittedReceipts.has(id) })
        .map(({ statement, supersededBy }) => ({
          statement,
          ...(supersededBy && { supersededBy }),
        }));
    },
    coreFacts: () => runtime.admittedStatements(),
    activeFacts: () => runtime.admittedFacts().map(({ statement }) => statement),
    async restart(rewrite?: (state: RuntimeState) => void) {
      runtime.close();
      if (rewrite) {
        const store = new FileStateStore(join(directory, "state"));
        try {
          const state = store.load();
          rewrite(state);
          store.save(state);
        } finally {
          store.close();
        }
      }
      ({ runtime, ledger } = await open());
    },
  };
}

it.each([
  { variant: "changed", value: "refused revision" },
  { variant: "identical", value: "confirmed replacement" },
])("keeps a confirmed loser superseded when a $variant delivery of its winner is refused", async ({
  value,
}) => {
  const f = await fixture();
  const loser = statement(weaker, 11, "original assessment");
  const winner = statement(stronger, 12, "confirmed replacement");
  await f.deliver(loser);
  await f.deliver(winner);
  expect(f.recall()).toEqual([{ statement: winner }]);
  await f.deliver({ ...winner, value }, { refusal: "not-authorised" });
  expect.soft(f.recall()).toEqual([{ statement: winner }]);
  expect
    .soft(f.recall(true))
    .toEqual(
      expect.arrayContaining([
        { statement: loser, supersededBy: winner.id },
        { statement: winner },
      ]),
    );
  await f.restart();
  expect(f.recall()).toEqual([{ statement: winner }]);
});

it("does not let a weaker admitted revision confirm a refused winner's precedence", async () => {
  const f = await fixture();
  const original = statement(weaker, 11, "original assessment");
  const refusedWinner = statement(stronger, 12, "refused replacement");
  const admittedRevision = statement(stronger, 10, "weaker revision");
  await f.deliver(original);
  await f.deliver(refusedWinner, { refusal: "not-authorised" });
  expect(f.recall()).toEqual([{ statement: original }]);
  await f.deliver(admittedRevision);
  const expected = [{ statement: original }, { statement: admittedRevision }];
  expect.soft(f.recall()).toHaveLength(expected.length);
  expect.soft(f.recall()).toEqual(expect.arrayContaining(expected));
  await f.restart();
  expect(f.recall()).toEqual(expect.arrayContaining(expected));
});

it("supersedes a refused revision without marking the earlier confirmed revision", async () => {
  const f = await fixture();
  const confirmed = statement(weaker, 10, "confirmed assessment");
  const refused = statement(weaker, 11, "refused revision");
  const winner = statement(stronger, 12, "later assessment");
  await f.deliver(confirmed);
  await f.deliver(refused, { refusal: "not-authorised" });
  expect(f.recall()).toEqual([{ statement: confirmed }]);
  await f.deliver(winner);
  const expected = [{ statement: confirmed }, { statement: winner }];
  expect.soft(f.recall(true)).toHaveLength(expected.length);
  expect.soft(f.recall(true)).toEqual(expect.arrayContaining(expected));
  await f.restart();
  expect(f.recall(true)).toEqual(expect.arrayContaining(expected));
  expect(f.coreFacts()).toEqual([winner]);
});

it("recalls an earlier confirmed statement after a refused tie live and after restart", async () => {
  const f = await fixture();
  const confirmed = statement(weaker, 11, "confirmed assessment");
  const conflicting = statement(stronger, 11, "conflicting assessment");
  await f.deliver(confirmed);
  expect(f.recall()).toEqual([{ statement: confirmed }]);
  await f.deliver(conflicting, { refusal: "tie" });
  expect(f.coreFacts()).toEqual([]);
  expect.soft(f.recall()).toEqual([{ statement: confirmed }]);
  expect.soft(f.recall(true)).toEqual([{ statement: confirmed }]);
  await f.restart();
  expect(f.recall()).toEqual([{ statement: confirmed }]);
  expect(f.coreFacts()).toEqual([]);
});

it("supersedes a confirmed loser when an identical retry of its refused winner is admitted", async () => {
  const f = await fixture();
  const loser = statement(weaker, 11, "original assessment");
  const winner = statement(stronger, 12, "winning assessment");
  await f.deliver(loser);
  await f.deliver(winner, { refusal: "not-authorised" });
  expect(f.recall()).toEqual([{ statement: loser }]);
  await f.deliver(winner, { refusal: "not-authorised" });
  expect(f.recall()).toEqual([{ statement: loser }]);
  await f.deliver(winner);
  expect.soft(f.recall()).toEqual([{ statement: winner }]);
  expect
    .soft(f.recall(true))
    .toEqual(
      expect.arrayContaining([{ statement: loser, supersededBy: stronger }, { statement: winner }]),
    );
  await f.restart();
  expect(f.recall()).toEqual([{ statement: winner }]);
});

it.each([
  { variant: "new", repeat: false },
  { variant: "repeated", repeat: true },
])("keeps a held $variant same-delivery revision from restoring an older sibling without receipts", async ({
  repeat,
}) => {
  const f = await fixture();
  const original = statement(weaker, 10, "original assessment");
  const replacement = statement(weaker, 11, "revised assessment");
  const winner = statement(stronger, 12, "winning assessment");
  await f.deliver(original, { withReceipt: false });
  expect(f.activeFacts()).toEqual([original]);
  if (repeat) await f.deliver(replacement, { withReceipt: false });
  await f.deliver([repeat ? original : replacement, winner], { withReceipt: false });
  expect(f.activeFacts()).toEqual([winner]);
  expect(f.coreFacts()).toEqual([winner]);
  await f.restart();
  expect.soft(f.activeFacts()).toEqual([winner]);
  expect(f.coreFacts()).toEqual([winner]);
  const freshest = statement(weaker, 13, "latest assessment");
  await f.deliver(freshest, { withReceipt: false });
  await f.restart();
  expect(f.activeFacts()).toEqual([freshest]);
});

function legacySnapshot(state: RuntimeState) {
  // Before revision links were added, the gate stored only the winning ID in both places.
  const hold = required(state.precedenceHolds[weaker]);
  expect(hold.supersededBy).toBe(stronger);
  const { supersedingRevision: _winner, ...legacy } = hold;
  state.precedenceHolds[weaker] = legacy;
  state.contextItems[task] = (state.contextItems[task] ?? []).map(
    ({ supersedingRevision: _revision, ...item }) => item,
  );
}

it.each([
  { verdict: "refused", refusal: "not-authorised" as const },
  { verdict: "confirmed" },
])("restores a legacy hold with a single $verdict successor", async ({ refusal }) => {
  const f = await fixture();
  const loser = statement(weaker, 11, "original assessment");
  const winner = statement(stronger, 12, "winning assessment");
  await f.deliver(loser);
  await f.deliver(winner, refusal ? { refusal } : {});
  await f.restart(legacySnapshot);
  expect(f.recall()).toEqual([{ statement: refusal ? loser : winner }]);
  expect(f.recall(true)).toEqual(
    refusal
      ? [{ statement: loser }]
      : expect.arrayContaining([
          { statement: loser, supersededBy: stronger },
          { statement: winner },
        ]),
  );
});

it("does not confirm a winning retry admitted for a different purpose", async () => {
  const f = await fixture();
  const loser = statement(weaker, 11, "original assessment");
  const winner = statement(stronger, 12, "winning assessment");
  await f.deliver(loser);
  await f.deliver(winner, { refusal: "not-authorised" });
  await f.deliver(winner, { usePurpose: "urn:test:other-assessment-purpose" });
  const expected = [{ statement: loser }, { statement: winner }];
  expect.soft(f.recall()).toEqual(expected);
  await f.restart();
  expect(f.recall()).toEqual(expected);
});

it("keeps a legacy hold when its successor has multiple retained revisions", async () => {
  const f = await fixture();
  const loser = statement(weaker, 10, "original assessment");
  const winner = statement(stronger, 11, "winning assessment");
  await f.deliver(loser);
  await f.deliver(winner);
  await f.deliver(statement(stronger, 12, "refused revision"), { refusal: "not-authorised" });
  await f.restart(legacySnapshot);
  expect(f.recall()).toEqual([{ statement: winner }]);
  expect(f.recall(true)).toEqual(
    expect.arrayContaining([{ statement: loser, supersededBy: stronger }, { statement: winner }]),
  );
});

it("persists a new precedence hold on a restored fact", async () => {
  const f = await fixture();
  const loser = statement(weaker, 11, "original assessment");
  const winner = statement(stronger, 12, "winning assessment");
  await f.deliver(loser);
  await f.restart();
  await f.deliver(winner);
  await f.restart();
  expect(f.recall()).toEqual([{ statement: winner }]);
});
