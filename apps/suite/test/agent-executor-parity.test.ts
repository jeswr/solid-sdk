// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
/**
 * Parity between the approvals screen and the real executor. The e2e specs drive a daemon double;
 * here the Suite's own signer writes approvals and controls to the demo pod, and the real
 * `createExecutor` (with its in-memory testing stores and a fake send binding) decides on them.
 * Approvals reach the executor only through agent-mandate's `verifyApproval` against the
 * executor's own terms, as the daemon's verified approval store does.
 */
import { createRequire } from "node:module";
import {
  type AccountingMandate,
  type ApprovalStore,
  type ControlStore,
  composeApprovalPreview,
  createExecutor,
  type OutboxEntry,
  proposalTermsDigest,
  type RenderableProposal,
  type SendBinding,
} from "@jeswr/agent-executor";
import { createMemoryStores } from "@jeswr/agent-executor/testing";
import { AGENT, solidOdrlEngine } from "@jeswr/agent-mandate";
import { verifyApproval } from "@jeswr/agent-mandate/approval";
import { canonicalJson, digestBytes, recordToTurtle } from "@jeswr/agent-model";
import { createWebIdKeyResolver } from "@jeswr/solid-vc";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
const NOW = "2026-10-31T12:00:00.000Z";
const UNTIL = "2026-12-31T12:00:00.000Z";
const AGENT_ID = "https://agent.example/profile#me";
const at = () => new Date(NOW);
const summarize = ({ message }: RenderableProposal) => message.id;
const base64url = (text: string) => Buffer.from(text).toString("base64url");

/** A fake send binding: the wire is the canonical signed carrier, and nothing leaves the test. */
function fakeBinding(): SendBinding {
  return {
    id: "gmail",
    carriage: { id: "test/1", structured: "native", footer: "none", maxBytes: 65536 },
    send: {
      // The executor checks the preview shows the carrier's canonical payload.
      preview: vi.fn(async (wire) => {
        const { compactJws } = JSON.parse(wire.bytes) as RenderableProposal;
        return canonicalJson(
          JSON.parse(Buffer.from(compactJws.split(".")[1] as string, "base64url").toString()),
        );
      }),
      render: vi.fn(async (renderable) => {
        const bytes = canonicalJson(renderable);
        return { bytes, mediaType: "application/json", digest: digestBytes(bytes) };
      }),
      validate: vi.fn(async () => ({ ok: true as const })),
      transmit: vi.fn(async (_wire, io) => {
        if (io.dryRun) return { outcome: "rejected" as const, detail: "dry-run" };
        await io.tokens.send(io.account);
        io.assertAuthority();
        return { outcome: "accepted" as const, providerRef: "fake:1" };
      }),
    },
  };
}
/** An agent-prepared send, sealed with the executor's own terms digest. */
async function outboxEntry(id: string, binding: SendBinding): Promise<OutboxEntry> {
  const message = {
    profile: "urn:test:profile",
    configuration: "urn:test:config",
    id,
    conversation: "urn:conversation:1",
    kind: "invoke",
    from: { actor: AGENT_ID },
    createdAt: NOW,
    expiresAt: UNTIL,
    body: {
      operation: { id: "urn:operation:send", version: "1" },
      input: {},
      basis: { kind: "public" },
    },
  } as unknown as RenderableProposal["message"];
  const renderable = {
    message,
    compactJws: `${base64url('{"alg":"EdDSA"}')}.${base64url(canonicalJson(message))}.${base64url("fake-signature")}`,
  };
  const bytes = canonicalJson(renderable);
  const wire = { bytes, mediaType: "application/json", digest: digestBytes(bytes) };
  const entry: OutboxEntry = {
    proposal: {
      type: "action-proposal",
      id,
      intent: {
        operation: "urn:operation:send",
        operationVersion: "1",
        action: `${AGENT}SendMessage`,
        target: "urn:target:1",
        binding: binding.id,
        recipientHash: "sha256:synthetic-recipient",
        amount: { value: 0, currency: "GBP" },
        purpose: "urn:purpose:reply",
        termsDigest: "unsealed",
        parameters: {},
        conversation: "urn:conversation:1",
      },
      renderedPreview: composeApprovalPreview(
        summarize(renderable),
        await binding.send.preview(wire),
      ),
      wasGeneratedBy: "urn:proposer:1",
      createdAt: NOW,
      validUntil: UNTIL,
      state: "proposed",
    },
    renderable,
    account: { id: "urn:account:synthetic" },
    wire,
    wireDigest: wire.digest,
  };
  seal(entry);
  return entry;
}
function seal(entry: OutboxEntry) {
  entry.proposal.intent.termsDigest = proposalTermsDigest(entry);
}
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
  const stores = createMemoryStores(NOW);
  const binding = fakeBinding();
  // The owner of the pod issued the mandate, and it asks first for this send.
  const mandate: AccountingMandate = {
    id: `${DEMO_ROOT}agent/mandates/current`,
    issuer: DEMO_WEBID,
    subject: AGENT_ID,
    validFrom: "2026-01-01T00:00:00.000Z",
    validUntil: UNTIL,
    autonomous: { id: "urn:autonomous", permissions: [] },
    withApproval: { id: "urn:approval", permissions: [] },
    prohibitions: [],
    limits: [],
    currency: "GBP",
  };
  const entry = await outboxEntry(client.paths.resolveSlug("proposals", slug), binding);
  stores.entries.set(entry.proposal.id, entry);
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
    ...stores.controls,
    async listVerified(owner) {
      return loadedRecords(await readControl(client, createAgentVerifier(session, at)))
        .filter((row) => row.verification === "verified" && row.attributedTo === owner)
        .map(({ verification: _verification, ...claims }) => ({
          ...claims,
          type: "control-statement" as const,
        }));
    },
  };
  const executor = createExecutor({
    ownerWebId: DEMO_WEBID,
    agentWebId: AGENT_ID,
    summarize,
    proposals: stores.proposals,
    approvals,
    mandates: { load: async () => mandate },
    policy: solidOdrlEngine,
    controls,
    // The host maps its one account to the owner's record, as `awp` hosts do.
    accountRecord: async () => ({
      ...(await stores.accountRecord({ id: "gmail" }, binding.id)),
      id: client.paths.resolveSlug("accounts", "gmail"),
    }),
    clock: stores.clock,
    tokens: { send: async () => ({ access: "send" as const, accessToken: "synthetic-send-only" }) },
    bindings: { [binding.id]: binding },
    transmissions: stores.transmissions,
    audit: stores.audit,
    dryRun: false,
  });
  const signer = createAgentSigner(session, client, signedAt);
  return { h: { ...stores, binding }, entry, shown, signer, executor, client };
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

  it("does not let an approval of another text send, although the terms digest is the same", async () => {
    const { h, entry, shown, signer, executor } = await parity("parity-text");
    const proposal = await shown();
    const other = { ...proposal, renderedPreview: "To: a friend\n\nSee you at eight." };
    const approval = await signer.signApproval(other, "approve");
    expect(approval.termsDigest).toBe(proposal.intent.termsDigest);
    expect(await executor.transmit(entry.proposal.id)).toEqual({
      status: "awaiting-approval",
      reason: "approval-of-other-text",
    });
    expect(h.binding.send.transmit).not.toHaveBeenCalled();
    // A denial counts whatever the text said.
    await signer.signApproval(other, "deny");
    expect(await executor.transmit(entry.proposal.id)).toEqual({
      status: "refused",
      reason: "approval-denied",
    });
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

  it("sends nothing from an account the owner disconnected, a day and a month later", async () => {
    const { h, entry, shown, signer, executor, client } = await parity("parity-disconnect");
    await signer.signApproval(await shown(), "approve");
    const disconnect = await signer.signControl("SetBindingState", {
      target: client.paths.resolveSlug("accounts", "gmail"),
      binding: h.binding.id,
      bindingState: "disabled",
    });
    for (const days of [0, 1, 31]) {
      h.state.at = new Date(Date.parse(NOW) + days * 86_400_000).toISOString();
      expect(await executor.transmit(entry.proposal.id)).toEqual({
        status: "refused",
        reason: "account-send-off",
      });
    }
    expect(h.binding.send.transmit).not.toHaveBeenCalled();
    expect(await executor.appliedControls()).toEqual([disconnect.id]);
  });
});
