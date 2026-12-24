// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from "vitest";
import { createExecutor } from "../src/index.js";
import type { OutboxEntry } from "../src/types.js";
import { harness, seal, summarize } from "./helpers.js";

type Harness = ReturnType<typeof harness>;
async function projected() {
  const h = harness();
  const entry = structuredClone(await h.enqueue());
  const release = { renderable: entry.renderable, preview: summarize(entry.renderable) };
  return { h, entry, release };
}

it("accepts exactly the entry a send accepts, without writing or sending anything", async () => {
  const { h, entry, release } = await projected();
  expect(await h.executor.checkEntry(entry, release)).toEqual({ ok: true });
  expect(h.auditRecords).toEqual([]);
  expect(h.dispositions.size).toBe(0);
  expect(h.options.tokens.send).not.toHaveBeenCalled();
  expect(await h.executor.transmit(entry.proposal.id)).toMatchObject({ status: "sent" });
});

it.each<[string, string, (entry: OutboxEntry, h: Harness) => void]>([
  [
    "another binding's preview",
    "preview-mismatch",
    (_entry, h) => vi.mocked(h.binding.send.preview).mockResolvedValue("Something else"),
  ],
  [
    "an edited preview",
    "preview-mismatch",
    (entry) => {
      entry.proposal.renderedPreview += " ";
      seal(entry);
    },
  ],
  [
    "an unknown binding",
    "wire-mismatch",
    (entry) => {
      entry.proposal.intent.binding = "matrix";
      seal(entry);
    },
  ],
  [
    "an edited wire",
    "wire-mismatch",
    (entry) => {
      Object.assign(entry.wire, { bytes: `${entry.wire.bytes} ` });
      seal(entry);
    },
  ],
  [
    "an account the binding does not accept",
    "wire-mismatch",
    (_entry, h) =>
      vi.mocked(h.binding.send.validate).mockResolvedValue({ ok: false, reason: "account" }),
  ],
  [
    "a stale terms digest",
    "wire-mismatch",
    (entry) => {
      entry.proposal.intent.termsDigest = "stale";
    },
  ],
])("refuses an entry with %s, as a send does", async (_case, reason, change) => {
  const { h, entry, release } = await projected();
  change(entry, h);
  expect(await h.executor.checkEntry(entry, release)).toEqual({ ok: false, reason });
  h.entries.set(entry.proposal.id, entry);
  expect(await h.executor.transmit(entry.proposal.id)).toEqual({ status: "refused", reason });
});

it("refuses a released envelope or summary other than the entry's", async () => {
  const { h, entry, release } = await projected();
  const renderable = { ...release.renderable, approvalRule: "urn:rule:other" };
  expect(await h.executor.checkEntry(entry, { ...release, renderable })).toEqual({
    ok: false,
    reason: "wire-mismatch",
  });
  expect(await h.executor.checkEntry(entry, { ...release, preview: "Other" })).toEqual({
    ok: false,
    reason: "preview-mismatch",
  });
  // A value with no canonical form can never match.
  const cyclic = Object.assign(structuredClone(entry), { self: {} });
  cyclic.self = cyclic;
  expect(await h.executor.checkEntry(cyclic, release)).toEqual({
    ok: false,
    reason: "wire-mismatch",
  });
});

it("refuses an account with no fitting owner record, and rejects when it can't be read", async () => {
  const { h, entry, release } = await projected();
  const accountRecord = vi.fn(h.options.accountRecord);
  const executor = createExecutor({ ...h.options, accountRecord });
  accountRecord.mockResolvedValueOnce(undefined);
  const refusal = { ok: false, reason: "account-record-unavailable" };
  expect(await executor.checkEntry(entry, release)).toEqual(refusal);
  expect(accountRecord).toHaveBeenCalledWith({ id: entry.account.id }, "gmail");
  accountRecord.mockImplementationOnce((account) => h.options.accountRecord(account, "matrix"));
  expect(await executor.checkEntry(entry, release)).toEqual(refusal);
  accountRecord.mockRejectedValueOnce(new Error("pod unavailable"));
  await expect(executor.checkEntry(entry, release)).rejects.toThrow("pod unavailable");
  expect(await executor.checkEntry(entry, release)).toEqual({ ok: true });
});
