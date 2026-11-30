// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80f)

import { type Approval, issueApproval, verifyApproval } from "@jeswr/agent-mandate";
import type { RememberProposal } from "@jeswr/agent-memory";
import { mkdtemp, readdir, readFile, rm, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  approvalKey,
  CONTAINER,
  claim,
  harness,
  NOW,
  OWNER,
  QUERY,
  ROOT,
} from "../../../packages/agent-memory/test/helpers.js";
import { createRememberApprovals, type RememberApprovalStore } from "../src/remember.js";

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "brief-60-80f-remember-"));
});
afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

const EXPIRES = "2026-11-01T13:00:00Z";

/** The owner writes signed approval documents; the store returns only verified ones. */
async function fixture() {
  const documents = new Map<string, string>();
  let approvals = undefined as unknown as ReturnType<typeof createRememberApprovals>;
  const h = await harness({ queueApproval: (proposal) => approvals.queueApproval(proposal) });
  const store: RememberApprovalStore = {
    findVerified: vi.fn(async (context) => {
      const verified = [];
      for (const [id, document] of documents) {
        const result = await verifyApproval(document, {
          id,
          ownerWebId: context.ownerWebId,
          proposal: context.proposal,
          termsDigest: context.termsDigest,
          webIdKeyResolver: h.options.webIdKeyResolver,
          now: () => context.now,
        });
        if (result.valid) verified.push({ ...result.approval, document });
      }
      return verified;
    }),
  };
  const open = (overrides: Partial<Parameters<typeof createRememberApprovals>[0]> = {}) => {
    approvals = createRememberApprovals({
      directory,
      ownerWebId: OWNER,
      approvals: store,
      memory: h.memory,
      now: () => NOW,
      ...overrides,
    });
    return approvals;
  };
  open();
  const approve = vi.spyOn(h.memory, "approveRemember");
  async function sign(
    proposal: RememberProposal,
    changes: Partial<Approval> = {},
    key = h.key,
  ): Promise<string> {
    const approval: Approval = {
      id: `${ROOT}approvals/${documents.size}.trig`,
      approves: proposal.id,
      termsDigest: proposal.termsDigest,
      expires: EXPIRES,
      decision: "approve",
      ...changes,
    };
    documents.set(approval.id, await issueApproval(approval, key, NOW));
    return approval.id;
  }
  async function stored(): Promise<string[]> {
    const listed = [];
    for await (const entry of h.storage.listAll(CONTAINER, { revalidate: true }))
      if (entry.kind === "resource") listed.push(entry.url);
    return listed.sort();
  }
  async function readText(url: string) {
    const response = await h.storage.read(url);
    return response.text();
  }
  return {
    h,
    store,
    documents,
    approve,
    sign,
    stored,
    readText,
    open,
    get approvals() {
      return approvals;
    },
  };
}

it("writes exactly the staged fact once a verified owner approval names its digest", async () => {
  const f = await fixture();
  const proposal = await f.h.memory.proposeRemember(claim);
  expect(await f.approvals.pending()).toEqual([
    { proposal: proposal.id, target: proposal.target, termsDigest: proposal.termsDigest },
  ]);
  expect(await f.approvals.settle()).toEqual([{ proposal: proposal.id, status: "pending" }]);
  expect(f.approve).not.toHaveBeenCalled();

  const approval = await f.sign(proposal);
  expect(await f.approvals.settle()).toEqual([
    { proposal: proposal.id, status: "approved", target: proposal.target, approval },
  ]);
  expect(f.approve).toHaveBeenCalledTimes(1);
  expect(await f.stored()).toEqual([proposal.target, `${proposal.target}.approval.json`]);
  expect(await f.readText(proposal.target)).toBe(proposal.trig);
  expect(await f.approvals.pending()).toEqual([]);
  const recalled = await f.h.memory.recall(QUERY);
  expect(recalled.map(({ resource }) => resource)).toEqual([proposal.target]);

  // The settled proposal is not offered to memory again, even with its approval still present.
  expect(await f.approvals.settle()).toEqual([]);
  expect(f.approve).toHaveBeenCalledTimes(1);
});

it.each([
  ["a different digest", { termsDigest: `sha-256:${"0".repeat(64)}` }],
  ["another proposal", { approves: `${CONTAINER}pending/other.trig` }],
  ["an expired approval", { expires: "2026-11-01T11:59:59Z" }],
] as const)("writes nothing for %s", async (_label, changes) => {
  const f = await fixture();
  const proposal = await f.h.memory.proposeRemember(claim);
  await f.sign(proposal, changes);
  expect(await f.approvals.settle()).toEqual([{ proposal: proposal.id, status: "pending" }]);
  expect(f.approve).not.toHaveBeenCalled();
  expect(await f.stored()).toEqual([]);
  expect(await f.approvals.pending()).toHaveLength(1);
});

it("writes nothing for an approval signed by a key the owner does not control", async () => {
  const f = await fixture();
  const proposal = await f.h.memory.proposeRemember(claim);
  const foreign = await approvalKey();
  await f.sign(proposal, {}, { ...foreign, verificationMethod: "https://example.org/mallory#key" });
  expect(await f.approvals.settle()).toEqual([{ proposal: proposal.id, status: "pending" }]);
  expect(f.approve).not.toHaveBeenCalled();
  expect(await f.stored()).toEqual([]);
});

it("writes nothing when the approval store returns an unsigned or mismatched approval", async () => {
  const f = await fixture();
  const proposal = await f.h.memory.proposeRemember(claim);
  const unsigned = {
    id: `${ROOT}approvals/unsigned.trig`,
    approves: proposal.id,
    termsDigest: proposal.termsDigest,
    expires: EXPIRES,
    decision: "approve" as const,
  };
  // A store that skips verification cannot grant authority: memory verifies the signature itself.
  vi.mocked(f.store.findVerified).mockResolvedValueOnce([
    { ...unsigned, document: "<urn:x> <urn:y> <urn:z> ." },
  ]);
  expect(await f.approvals.settle()).toEqual([
    { proposal: proposal.id, status: "failed", reason: "approval-refused" },
  ]);
  // A store result for another digest or proposal is never paired with this proposal.
  for (const changed of [
    { termsDigest: `sha-256:${"1".repeat(64)}` },
    { approves: `${CONTAINER}pending/other.trig` },
    { expires: "2026-11-01T12:00:00Z" },
  ]) {
    vi.mocked(f.store.findVerified).mockResolvedValueOnce([
      { ...unsigned, ...changed, document: "" },
    ]);
    expect(await f.approvals.settle()).toEqual([{ proposal: proposal.id, status: "pending" }]);
  }
  expect(f.approve).toHaveBeenCalledTimes(1);
  expect(await f.stored()).toEqual([]);
  expect(await f.approvals.pending()).toHaveLength(1);
});

it("writes nothing and keeps the proposal pending when the approval store is unavailable", async () => {
  const f = await fixture();
  const proposal = await f.h.memory.proposeRemember(claim);
  await f.sign(proposal);
  vi.mocked(f.store.findVerified).mockRejectedValueOnce(new Error("pod unavailable"));
  expect(await f.approvals.settle()).toEqual([
    { proposal: proposal.id, status: "failed", reason: "approval-unavailable" },
  ]);
  expect(f.approve).not.toHaveBeenCalled();
  expect(await f.approvals.settle()).toMatchObject([{ status: "approved" }]);
});

it("never reuses a consumed approval for another proposal", async () => {
  const f = await fixture();
  const first = await f.h.memory.proposeRemember(claim);
  const approval = await f.sign(first);
  expect(await f.approvals.settle()).toMatchObject([{ status: "approved", approval }]);
  const second = await f.h.memory.proposeRemember({
    ...claim,
    fact: { ...claim.fact, value: { ...claim.fact.value, value: "Evening meetings" } },
  });
  // A store that returns the consumed approval again (a replay) cannot settle the new proposal.
  const document = f.documents.get(approval) ?? "";
  vi.mocked(f.store.findVerified).mockResolvedValueOnce([
    {
      id: approval,
      approves: second.id,
      termsDigest: second.termsDigest,
      expires: EXPIRES,
      decision: "approve",
      document,
    },
  ]);
  expect(await f.approvals.settle()).toEqual([
    { proposal: second.id, status: "failed", reason: "approval-replayed" },
  ]);
  expect(f.approve).toHaveBeenCalledTimes(1);
  expect(await f.stored()).toEqual([first.target, `${first.target}.approval.json`]);
  expect(await f.approvals.pending()).toEqual([
    { proposal: second.id, target: second.target, termsDigest: second.termsDigest },
  ]);
});

it("records a verified denial and never writes the denied fact", async () => {
  const f = await fixture();
  const proposal = await f.h.memory.proposeRemember(claim);
  const denial = await f.sign(proposal, { decision: "deny" });
  await f.sign(proposal);
  expect(await f.approvals.settle()).toEqual([
    { proposal: proposal.id, status: "denied", approval: denial },
  ]);
  expect(f.approve).not.toHaveBeenCalled();
  expect(await f.approvals.pending()).toEqual([]);
  expect(await f.approvals.settle()).toEqual([]);
  expect(await f.stored()).toEqual([]);
});

it("keeps pending proposals across a restart and settles them afterwards", async () => {
  const f = await fixture();
  const proposal = await f.h.memory.proposeRemember(claim);
  const files = await readdir(directory);
  expect(files).toHaveLength(1);
  const reopened = f.open();
  expect(await reopened.pending()).toEqual([
    { proposal: proposal.id, target: proposal.target, termsDigest: proposal.termsDigest },
  ]);
  const approval = await f.sign(proposal);
  expect(await reopened.settle()).toMatchObject([{ status: "approved", approval }]);
  expect(await f.open().pending()).toEqual([]);
  expect(await f.open().settle()).toEqual([]);
});

it("finishes an interrupted settlement with the same approval only", async () => {
  const f = await fixture();
  const proposal = await f.h.memory.proposeRemember(claim);
  const approval = await f.sign(proposal);
  f.approve.mockRejectedValueOnce(new Error("storage unavailable"));
  expect(await f.approvals.settle()).toEqual([
    { proposal: proposal.id, status: "failed", reason: "memory-write-failed" },
  ]);
  // A second, different approval for the same proposal cannot take over the settlement.
  const other = await f.sign(proposal);
  const reopened = f.open();
  expect(await reopened.settle()).toEqual([
    { proposal: proposal.id, status: "approved", target: proposal.target, approval },
  ]);
  expect(f.approve.mock.calls.map(([, signed]) => signed.id)).toEqual([approval, approval]);
  expect(other).not.toBe(approval);
});

it("refuses to requeue a proposal under different terms", async () => {
  const f = await fixture();
  const proposal = await f.h.memory.proposeRemember(claim);
  await f.approvals.queueApproval(proposal);
  await expect(
    f.approvals.queueApproval({ ...proposal, termsDigest: `sha-256:${"2".repeat(64)}` }),
  ).rejects.toThrow(/conflict/i);
  await expect(
    f.approvals.queueApproval({ ...proposal, target: `${CONTAINER}elsewhere.trig` }),
  ).rejects.toThrow();
  await expect(
    f.approvals.queueApproval({ ...proposal, termsDigest: "not-a-digest" }),
  ).rejects.toThrow();
  expect(await f.approvals.pending()).toHaveLength(1);
});

it("fails closed on tampered local state", async () => {
  const f = await fixture();
  await f.h.memory.proposeRemember(claim);
  const [name] = await readdir(directory);
  if (!name) throw new Error("Missing pending record");
  const path = join(directory, name);
  const record = JSON.parse(await readFile(path, "utf8"));
  await writeFile(path, JSON.stringify({ ...record, proposal: `${CONTAINER}pending/x.trig` }), {
    mode: 0o600,
  });
  await expect(f.approvals.pending()).rejects.toThrow();
  await expect(f.approvals.settle()).rejects.toThrow();
  expect(f.approve).not.toHaveBeenCalled();
});
