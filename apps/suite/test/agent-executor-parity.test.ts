// AUTHORED-BY Claude Opus 5.5
/**
 * Parity between the approvals screen and the real executor. The e2e specs drive a daemon double;
 * here the Suite's own signer writes approvals and controls to the demo pod, and the real
 * `createExecutor` (with its in-memory testing stores and a fake send binding) decides on them.
 * Approvals reach the executor only through agent-mandate's `verifyApproval` against the
 * executor's own terms, as the daemon's verified approval store does.
 */
import { createRequire } from "node:module";
import { verifyApproval } from "@jeswr/agent-mandate/approval";
import { recordToTurtle } from "@jeswr/agent-model";
import { createWebIdKeyResolver } from "@jeswr/solid-vc";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createExecutor } from "../../../packages/agent-executor/src/index";
import type { ApprovalStore, ControlStore } from "../../../packages/agent-executor/src/types";
import { harness, NOW, seal } from "../../../packages/agent-executor/test/helpers";
import { createAgentClient } from "../src/apps/agent/lib/client";
import { setupApprovalKey } from "../src/apps/agent/lib/keys";
import { loadedRecords, readControl, readProposals } from "../src/apps/agent/lib/readers";
import { createAgentSigner } from "../src/apps/agent/lib/sign";
import { createAgentVerifier } from "../src/apps/agent/lib/verify";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";

const { IDBFactory } = createRequire(
  new URL("../../../packages/solid-offline/package.json", import.meta.url),
)("fake-indexeddb") as { IDBFactory: new () => IDBFactory };
const at = () => new Date(NOW);
const signedAt = () => new Date(Date.parse(NOW) - 1000);

beforeEach(() => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function parity(slug: string) {
  const pod = createDemoPod({ root: DEMO_ROOT, seed: await buildDemoSeed(Date.parse(NOW)) });
  const session = { fetch: pod.fetch, webId: DEMO_WEBID };
  const client = createAgentClient({
    fetch: pod.fetch,
    storage: DEMO_ROOT,
    workspace: `${DEMO_ROOT}agent/`,
  });
  await setupApprovalKey(session);
  const h = harness();
  // The owner of the pod issued the mandate, and it asks first for this send.
  h.state.mandate = {
    ...(h.state.mandate as NonNullable<typeof h.state.mandate>),
    issuer: DEMO_WEBID,
  };
  h.needsApproval();
  const entry = await h.enqueue(client.paths.resolveSlug("proposals", slug));
  await client.create(entry.proposal.id, await recordToTurtle(entry.proposal));
  /** The proposal exactly as the approvals screen reads it from the pod. */
  const shown = async () => {
    const found = loadedRecords(await readProposals(client)).find(
      (row) => row.id === entry.proposal.id,
    );
    if (!found) throw new Error("The approvals screen cannot read the proposal");
    return found;
  };
  const approvals: ApprovalStore = {
    async findVerified({ proposal, termsDigest, ownerWebId, now }) {
      const verified = [];
      for (const member of await client.list(client.paths.approvals)) {
        if (member.container) continue;
        const result = await verifyApproval(await (await pod.fetch(member.url)).text(), {
          id: member.url,
          ownerWebId,
          proposal,
          termsDigest,
          webIdKeyResolver: createWebIdKeyResolver({ fetch: pod.fetch }),
          now: () => now,
        });
        if (result.valid) verified.push(result.approval);
      }
      return verified;
    },
  };
  const controls: ControlStore = {
    ...h.controls,
    async listVerified(owner) {
      return loadedRecords(await readControl(client, createAgentVerifier(session, at)))
        .filter((row) => row.verification === "verified" && row.attributedTo === owner)
        .map(({ verification: _verification, ...claims }) => ({
          ...claims,
          type: "control-statement" as const,
        }));
    },
  };
  const executor = createExecutor({ ...h.options, ownerWebId: DEMO_WEBID, approvals, controls });
  const signer = createAgentSigner(session, client, signedAt);
  return { h, entry, shown, signer, executor, client };
}

describe("UI-signed decisions through the real executor", () => {
  it("shows the executor's exact preview and terms, and an approval of them sends once", async () => {
    const { h, entry, shown, signer, executor } = await parity("parity-approve");
    const proposal = await shown();
    expect(proposal.renderedPreview).toBe(entry.proposal.renderedPreview);
    expect(proposal.intent).toEqual(entry.proposal.intent);
    expect(proposal.validUntil).toBe(entry.proposal.validUntil);
    expect(await executor.transmit(entry.proposal.id)).toEqual({
      status: "awaiting-approval",
      reason: "approval-required",
    });
    const approval = await signer.signApproval(proposal, "approve");
    expect(await executor.transmit(entry.proposal.id)).toMatchObject({ status: "sent" });
    expect(h.binding.send.transmit).toHaveBeenCalledTimes(1);
    expect(h.records.get(entry.proposal.id)).toMatchObject({
      status: "sent",
      underApproval: approval.id,
      termsDigest: proposal.intent.termsDigest,
    });
  });

  it("does not let an approval carry over to changed terms", async () => {
    const { h, entry, shown, signer, executor, client } = await parity("parity-changed");
    await signer.signApproval(await shown(), "approve");
    // The agent changes the terms after the owner approved; the old approval names the old digest.
    entry.proposal.intent.parameters = { ...entry.proposal.intent.parameters, changed: true };
    seal(entry);
    const before = await client.graph(entry.proposal.id);
    await client.replace(
      entry.proposal.id,
      await recordToTurtle(entry.proposal),
      before.etag as string,
    );
    const changed = await shown();
    expect(changed.intent.termsDigest).toBe(entry.proposal.intent.termsDigest);
    expect(await executor.transmit(entry.proposal.id)).toEqual({
      status: "awaiting-approval",
      reason: "approval-required",
    });
    expect(h.binding.send.transmit).not.toHaveBeenCalled();
    // A new approval of the changed terms is what lets it send.
    await signer.signApproval(changed, "approve");
    expect(await executor.transmit(entry.proposal.id)).toMatchObject({ status: "sent" });
    expect(h.binding.send.transmit).toHaveBeenCalledTimes(1);
  });

  it("refuses a denied proposal without transmitting", async () => {
    const { h, entry, shown, signer, executor } = await parity("parity-deny");
    await signer.signApproval(await shown(), "deny");
    expect(await executor.transmit(entry.proposal.id)).toEqual({
      status: "refused",
      reason: "approval-denied",
    });
    expect(h.binding.send.transmit).not.toHaveBeenCalled();
    expect(h.records.get(entry.proposal.id)).toBeUndefined();
  });

  it("refuses an approved proposal once the owner signs a Halt", async () => {
    const { h, entry, shown, signer, executor } = await parity("parity-halt");
    await signer.signApproval(await shown(), "approve");
    await signer.signControl("Halt");
    expect(await executor.transmit(entry.proposal.id)).toEqual({
      status: "refused",
      reason: "halted",
    });
    expect(h.binding.send.transmit).not.toHaveBeenCalled();
    expect(h.records.get(entry.proposal.id)).toBeUndefined();
  });
});
