// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80f)

import { type Approval, issueApproval, verifyApproval } from "@jeswr/agent-mandate";
import type { RememberProposal } from "@jeswr/agent-memory";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "fs/promises";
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
  const real = h.memory.approveRemember.bind(h.memory);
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
    real,
    async record() {
      const [name] = await readdir(directory);
      if (!name) throw new Error("Missing record");
      return JSON.parse(await readFile(join(directory, name), "utf8"));
    },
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
  const id = await f.sign(
    proposal,
    {},
    { ...foreign, verificationMethod: "https://example.org/mallory#key" },
  );
  const document = f.documents.get(id) ?? "";
  // A faulty store that reports the foreign-signed, well-formed document as verified: the
  // daemon pairs it, and memory's own verification refuses it before anything is written.
  const faulty = [
    {
      id,
      approves: proposal.id,
      termsDigest: proposal.termsDigest,
      expires: EXPIRES,
      decision: "approve" as const,
      document,
    },
  ];
  // Both lookups of the settlement (choice, then the pre-write re-check) see it.
  vi.mocked(f.store.findVerified).mockResolvedValueOnce(faulty).mockResolvedValueOnce(faulty);
  expect(await f.approvals.settle()).toEqual([
    { proposal: proposal.id, status: "failed", reason: "approval-refused" },
  ]);
  expect(f.approve).toHaveBeenCalledTimes(1);
  expect(await f.stored()).toEqual([]);
  // The verifying store itself drops the document, so it is never offered again.
  expect(await f.approvals.settle()).toEqual([{ proposal: proposal.id, status: "pending" }]);
  expect(f.approve).toHaveBeenCalledTimes(1);
  expect(await f.approvals.pending()).toHaveLength(1);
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
  const skipped = [{ ...unsigned, document: "<urn:x> <urn:y> <urn:z> ." }];
  vi.mocked(f.store.findVerified).mockResolvedValueOnce(skipped).mockResolvedValueOnce(skipped);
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

it("uses up no approval on a proposal the owner refused under other words", async () => {
  const f = await fixture();
  const proposal = await f.h.memory.proposeRemember(claim);
  const approval = await f.sign(proposal);
  const refused = new Set([proposal.id]);
  expect(await f.approvals.settle({ refused })).toEqual([
    { proposal: proposal.id, status: "pending" },
  ]);
  expect(f.approve).not.toHaveBeenCalled();
  expect((await f.record()).consumed).toBeUndefined();
  // A refusal that couldn't be checked can go away again, and then the approval still counts.
  expect(await f.approvals.settle({ refused: new Set() })).toEqual([
    { proposal: proposal.id, status: "approved", target: proposal.target, approval },
  ]);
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

it("quarantines a tampered record and still settles the others", async () => {
  const f = await fixture();
  const tampered = await f.h.memory.proposeRemember(claim);
  const [name] = await readdir(directory);
  if (!name) throw new Error("Missing pending record");
  const path = join(directory, name);
  const record = JSON.parse(await readFile(path, "utf8"));
  await writeFile(path, JSON.stringify({ ...record, proposal: `${CONTAINER}pending/x.trig` }), {
    mode: 0o600,
  });
  const valid = await f.h.memory.proposeRemember({
    ...claim,
    fact: { ...claim.fact, value: { ...claim.fact.value, value: "Evening meetings" } },
  });
  await f.sign(tampered);
  const approval = await f.sign(valid);
  expect(await f.approvals.pending()).toEqual([
    { proposal: valid.id, target: valid.target, termsDigest: valid.termsDigest },
  ]);
  const outcomes = await f.approvals.settle();
  expect(outcomes).toHaveLength(2);
  expect(outcomes).toEqual(
    expect.arrayContaining([
      { record: name, status: "invalid" },
      { proposal: valid.id, status: "approved", target: valid.target, approval },
    ]),
  );
  // The tampered record never reaches memory; it stays quarantined on every pass.
  expect(f.approve.mock.calls.map(([url]) => url)).toEqual([valid.id]);
  expect(await f.stored()).toEqual([valid.target, `${valid.target}.approval.json`]);
  expect(await f.approvals.settle()).toEqual([{ record: name, status: "invalid" }]);
});

it("lets a verified denial win over an approval consumed by a failed attempt", async () => {
  const f = await fixture();
  const proposal = await f.h.memory.proposeRemember(claim);
  const approval = await f.sign(proposal);
  f.approve.mockRejectedValueOnce(new Error("pod returned 503"));
  expect(await f.approvals.settle()).toEqual([
    { proposal: proposal.id, status: "failed", reason: "memory-write-failed" },
  ]);
  // The owner changes their mind between attempts.
  const denial = await f.sign(proposal, { decision: "deny" });
  expect(await f.open().settle()).toEqual([
    { proposal: proposal.id, status: "denied", approval: denial },
  ]);
  expect(f.approve).toHaveBeenCalledTimes(1);
  expect(await f.stored()).toEqual([]);
  expect(await f.approvals.pending()).toEqual([]);
  // The consumption record survives the denial: both approvals stay consumed.
  const record = await f.record();
  expect(record.state).toBe("denied");
  expect(record.consumed.map(({ approval: id }: { approval: string }) => id)).toEqual([
    approval,
    denial,
  ]);
  expect(await f.approvals.settle()).toEqual([]);
});

it("stops before writing when the agent is halted during approval lookup", async () => {
  const f = await fixture();
  const proposal = await f.h.memory.proposeRemember(claim);
  const approval = await f.sign(proposal);
  let halted = false;
  const lookup = f.store.findVerified;
  const store: RememberApprovalStore = {
    findVerified: async (context) => {
      const found = await lookup(context);
      halted = true; // A Halt lands while approvals are being fetched and verified.
      return found;
    },
  };
  const proceed = vi.fn(() => !halted);
  expect(await f.open({ approvals: store }).settle({ proceed })).toEqual([
    { proposal: proposal.id, status: "failed", reason: "stopped" },
  ]);
  expect(proceed).toHaveBeenCalledTimes(1);
  expect(f.approve).not.toHaveBeenCalled();
  expect(await f.stored()).toEqual([]);
  // A throwing fence also stops the write.
  expect(
    await f.approvals.settle({
      proceed: () => {
        throw new Error("status unavailable");
      },
    }),
  ).toEqual([{ proposal: proposal.id, status: "failed", reason: "stopped" }]);
  expect(f.approve).not.toHaveBeenCalled();
  // Resumed, the same consumed approval completes the write.
  halted = false;
  expect(await f.open().settle({ proceed })).toEqual([
    { proposal: proposal.id, status: "approved", target: proposal.target, approval },
  ]);
});

const LATER = new Date("2026-11-01T14:00:00Z");
// Each durable step of a promotion: the target, its approval evidence, the pending delete, and
// the local commit after memory returned.
const steps = ["create", "write", "delete", "commit"] as const;

async function interrupted(step: (typeof steps)[number]) {
  const f = await fixture();
  const proposal = await f.h.memory.proposeRemember(claim);
  const approval = await f.sign(proposal);
  if (step === "commit")
    f.approve.mockImplementationOnce(async (url, signed) => {
      await f.real(url, signed);
      throw new Error("connection reset");
    });
  else {
    const storage = f.h.storage as unknown as Record<string, (...args: unknown[]) => unknown>;
    const original = storage[step]?.bind(f.h.storage);
    if (!original) throw new Error(`Missing storage ${step}`);
    vi.spyOn(storage, step).mockImplementationOnce(async (...args: unknown[]) => {
      await original(...args);
      throw new Error("connection reset");
    });
  }
  expect(await f.approvals.settle()).toEqual([
    { proposal: proposal.id, status: "failed", reason: "memory-write-failed" },
  ]);
  expect((await f.record()).state).toBe("settling");
  return { f, proposal, approval };
}

it.each(
  steps,
)("completes a promotion interrupted after %s under the same approval", async (step) => {
  const { f, proposal, approval } = await interrupted(step);
  expect(await f.open().settle()).toEqual([
    { proposal: proposal.id, status: "approved", target: proposal.target, approval },
  ]);
  expect(await f.stored()).toEqual([proposal.target, `${proposal.target}.approval.json`]);
  expect(await f.readText(proposal.target)).toBe(proposal.trig);
  expect(await f.approvals.pending()).toEqual([]);
});

it.each(
  steps,
)("reconciles a promotion interrupted after %s with fresh authority once the approval expired", async (step) => {
  const { f, proposal, approval } = await interrupted(step);
  const later = f.open({ now: () => LATER });
  // The consumed approval has expired; nothing is written until a fresh approval exists.
  expect(await later.settle()).toEqual([{ proposal: proposal.id, status: "pending" }]);
  expect(f.approve).toHaveBeenCalledTimes(1);
  const fresh = await f.sign(proposal, { expires: "2026-11-01T15:00:00Z" });
  expect(await later.settle()).toEqual([
    { proposal: proposal.id, status: "approved", target: proposal.target, approval: fresh },
  ]);
  expect(f.approve.mock.calls.map(([, signed]) => signed.id)).toEqual([approval, fresh]);
  expect(await f.stored()).toEqual([proposal.target, `${proposal.target}.approval.json`]);
  expect(await f.readText(proposal.target)).toBe(proposal.trig);
  expect(JSON.parse(await f.readText(`${proposal.target}.approval.json`)).id).toBe(fresh);
  // Both approvals stay consumed; neither can settle anything again.
  const record = await f.record();
  expect(record.consumed.map(({ approval: id }: { approval: string }) => id)).toEqual([
    approval,
    fresh,
  ]);
  expect(await later.settle()).toEqual([]);
});

it.each(
  steps,
)("never brings back a memory the owner forgot after a promotion interrupted at %s", async (step) => {
  const { f, proposal, approval } = await interrupted(step);
  // What Forget in the owner's app deletes: any request left over, the approval, the memory and
  // its evidence.
  for (const url of [proposal.id, proposal.target, `${proposal.target}.approval.json`])
    try {
      const { etag } = await f.h.storage.head(url);
      await f.h.storage.delete(url, { ifMatch: etag as string });
    } catch {
      // Already gone at this step.
    }
  f.documents.delete(approval);
  for (const approvals of [f.approvals, f.open()]) {
    expect(await approvals.settle()).toEqual([{ proposal: proposal.id, status: "pending" }]);
    expect(await f.stored()).toEqual([]);
  }
  // Even an approval that comes back, say from a backup, finds no words to keep.
  await f.sign(proposal);
  expect(await f.open().settle()).toMatchObject([{ status: "failed" }]);
  expect(await f.stored()).toEqual([]);
  expect(await f.h.memory.recall(QUERY)).toEqual([]);
});

it("never promotes after a verified denial, even when recording it failed and it disappears", async () => {
  const f = await fixture();
  const proposal = await f.h.memory.proposeRemember(claim);
  await f.sign(proposal);
  const denial = await f.sign(proposal, { decision: "deny" });
  const [name] = await readdir(directory);
  if (!name) throw new Error("Missing pending record");
  const path = join(directory, name);
  const saved = await readFile(path, "utf8");
  const lookup = f.store.findVerified;
  vi.mocked(lookup).mockImplementationOnce(async (context) => {
    const found = await vi.mocked(lookup).getMockImplementation()?.(context);
    // The local `denied` write will fail: a non-empty directory now holds the record's name.
    await rm(path);
    await mkdir(path, { mode: 0o700 });
    await writeFile(join(path, "block"), "", { mode: 0o600 });
    return found ?? [];
  });
  expect(await f.approvals.settle()).toEqual([
    { proposal: proposal.id, status: "failed", reason: "state-write-failed" },
  ]);
  // The record comes back as it was, and the owner's denial is no longer visible.
  await rm(path, { recursive: true });
  await writeFile(path, saved, { mode: 0o600 });
  f.documents.delete(denial);
  expect(await f.approvals.settle()).toEqual([
    { proposal: proposal.id, status: "denied", approval: denial },
  ]);
  expect(f.approve).not.toHaveBeenCalled();
  expect(await f.stored()).toEqual([]);
  expect((await f.record()).state).toBe("denied");
});

it("re-checks for a denial immediately before writing memory", async () => {
  const f = await fixture();
  const proposal = await f.h.memory.proposeRemember(claim);
  const approval = await f.sign(proposal);
  const lookup = f.store.findVerified;
  let denial: string | undefined;
  const store: RememberApprovalStore = {
    findVerified: async (context) => {
      const found = await lookup(context);
      // The owner denies while the first lookup is still being verified.
      denial ??= await f.sign(proposal, { decision: "deny" });
      return found;
    },
  };
  const proceed = vi.fn(() => true);
  const outcomes = await f.open({ approvals: store }).settle({ proceed });
  expect(outcomes).toEqual([{ proposal: proposal.id, status: "denied", approval: denial }]);
  expect(f.approve).not.toHaveBeenCalled();
  expect(proceed).not.toHaveBeenCalled();
  expect(await f.stored()).toEqual([]);
  const record = await f.record();
  expect(record.consumed.map(({ approval: id }: { approval: string }) => id)).toEqual([
    approval,
    denial,
  ]);
});

it("keeps a verified denial the second lookup returned, even if it expired meanwhile", async () => {
  const f = await fixture();
  const proposal = await f.h.memory.proposeRemember(claim);
  await f.sign(proposal);
  const lookup = f.store.findVerified;
  let calls = 0;
  let denial: string | undefined;
  const store: RememberApprovalStore = {
    findVerified: async (context) => {
      calls += 1;
      if (calls === 1) return lookup(context);
      denial = await f.sign(proposal, { decision: "deny" });
      const found = await lookup(context);
      // The denial verified at the lookup's clock but expired before the lookup returned.
      return found.map((a) =>
        a.decision === "deny" ? { ...a, expires: new Date(0).toISOString() } : a,
      );
    },
  };
  const proceed = vi.fn(() => true);
  const outcomes = await f.open({ approvals: store }).settle({ proceed });
  expect(outcomes).toEqual([{ proposal: proposal.id, status: "denied", approval: denial }]);
  expect(f.approve).not.toHaveBeenCalled();
  expect(proceed).not.toHaveBeenCalled();
  expect(await f.stored()).toEqual([]);
});

it("does not promote when the second lookup no longer returns the chosen approval", async () => {
  const f = await fixture();
  const proposal = await f.h.memory.proposeRemember(claim);
  await f.sign(proposal);
  const lookup = f.store.findVerified;
  let calls = 0;
  const store: RememberApprovalStore = {
    findVerified: async (context) => {
      calls += 1;
      return calls === 1 ? lookup(context) : [];
    },
  };
  const proceed = vi.fn(() => true);
  const outcomes = await f.open({ approvals: store }).settle({ proceed });
  expect(outcomes).toEqual([
    { proposal: proposal.id, status: "failed", reason: "approval-unavailable" },
  ]);
  expect(f.approve).not.toHaveBeenCalled();
  expect(proceed).not.toHaveBeenCalled();
  expect(await f.stored()).toEqual([]);
});

it("accepts no replacement approval once a record's approval history is full", async () => {
  const f = await fixture();
  const proposal = await f.h.memory.proposeRemember(claim);
  const record = await f.record();
  const consumed = Array.from({ length: 64 }, (_, i) => ({
    approval: `${ROOT}approvals/old-${i}.trig`,
    document: `sha-256:${i.toString(16).padStart(64, "0")}`,
  }));
  const [name] = await readdir(directory);
  if (!name) throw new Error("Missing pending record");
  await writeFile(join(directory, name), JSON.stringify({ ...record, consumed }), { mode: 0o600 });
  await f.sign(proposal);
  expect(await f.approvals.settle()).toEqual([
    { proposal: proposal.id, status: "failed", reason: "approval-history-full" },
  ]);
  expect(f.approve).not.toHaveBeenCalled();
  expect(await f.stored()).toEqual([]);
  // A denial is still recorded after the last approval.
  const denial = await f.sign(proposal, { decision: "deny" });
  expect(await f.approvals.settle()).toEqual([
    { proposal: proposal.id, status: "denied", approval: denial },
  ]);
  expect((await f.record()).consumed).toHaveLength(65);
});
