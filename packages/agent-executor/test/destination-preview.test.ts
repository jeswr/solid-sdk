// AUTHORED-BY Claude Opus 5.5 (sst-1ihp)
import { createMatrixSend } from "@jeswr/agent-channels/matrix/send";
import { DESTINATION_HEADING } from "@jeswr/agent-channels/provider/send";
import { RecordingTokenProvider } from "@jeswr/agent-channels/testing";
import { expect, it, vi } from "vitest";
import { MATRIX_CONTENT } from "../../agent-channels/src/profiles.js";
import { signed, verifyMessage } from "../../agent-channels/test/fixtures/signed.js";
import { approvalPreview, composeApprovalPreview, createExecutor } from "../src/index.js";
import type { OutboxEntry, SendBinding } from "../src/types.js";
import { harness, NOW, seal, summarize } from "./helpers.js";

const ROOM = "!dm:example.org";

/** A real native Matrix send half (the wire names the room) inside the executor harness. */
async function matrixEntry(h: ReturnType<typeof harness>, entry: OutboxEntry) {
  const send = createMatrixSend({
    account: { id: "urn:account:synthetic" },
    homeserver: "https://matrix.example",
    userId: "@owner:example.org",
    recipients: new Map([["urn:recipient", ROOM]]),
    tokens: new RecordingTokenProvider(),
    verify: verifyMessage,
    verifyApproval: async () => true,
    now: () => Date.parse(NOW),
  });
  const renderable = signed({ ...entry.renderable.message, to: { actor: "urn:recipient" } });
  const wire = await send.render(renderable, MATRIX_CONTENT);
  Object.assign(entry, { wire, wireDigest: wire.digest, renderable });
  const binding: SendBinding = {
    id: "matrix",
    carriage: MATRIX_CONTENT,
    send: {
      ...h.binding.send,
      render: send.render,
      preview: vi.fn(send.preview),
      validate: (value, context) => send.validate(value, context.renderable),
    },
  };
  return { binding, wirePreview: await send.preview(wire) };
}

it("shows the Matrix room first and refuses an entry queued under the pre-destination preview", async () => {
  const h = harness("matrix");
  const entry = await h.enqueue();
  const { binding, wirePreview } = await matrixEntry(h, entry);
  const destination = `${DESTINATION_HEADING}\nMatrix room: ${ROOM}\nMatrix transaction ID: ${entry.renderable.message.id}\n\n`;
  expect(wirePreview.startsWith(destination)).toBe(true);
  const current = await approvalPreview(
    summarize(entry.renderable),
    binding,
    entry.wire,
    entry.renderable,
  );
  expect(current).toBe(composeApprovalPreview(summarize(entry.renderable), wirePreview));

  // What a proposer built before the destination section existed: same wire, same gate
  // summary, the channel preview without the room. The owner approved that digest.
  entry.proposal.renderedPreview = composeApprovalPreview(
    summarize(entry.renderable),
    wirePreview.slice(destination.length),
  );
  seal(entry);
  h.needsApproval();
  h.confirm(entry);
  const approvals = vi.spyOn(h.options.approvals, "findVerified");
  const executor = createExecutor({ ...h.options, bindings: { matrix: binding } });
  expect(await executor.transmit(entry.proposal.id)).toEqual({
    status: "refused",
    reason: "preview-mismatch",
  });
  // Refused before mandate, approval, credential or provider work: never sent under a
  // digest the owner did not sign, and no transmission record to reconcile.
  expect(h.binding.send.transmit).not.toHaveBeenCalled();
  expect(h.options.tokens.send).not.toHaveBeenCalled();
  expect(h.options.mandates.load).not.toHaveBeenCalled();
  expect(approvals).not.toHaveBeenCalled();
  expect(h.records.size).toBe(0);
  expect(h.auditRecords).toEqual([
    { type: "tamper-suspected", proposal: entry.proposal.id, at: NOW, outcome: "preview-mismatch" },
    { type: "decision", proposal: entry.proposal.id, at: NOW, outcome: "preview-mismatch" },
  ]);
  // The refusal is final for that proposal id: the old approval cannot be reused.
  expect(await executor.transmit(entry.proposal.id)).toEqual({
    status: "refused",
    reason: "preview-mismatch",
  });

  // Re-proposing: a new proposal id with the current preview and a fresh approval is sent.
  const replacement = await h.enqueue("urn:proposal:replacement");
  Object.assign(replacement, {
    wire: entry.wire,
    wireDigest: entry.wireDigest,
    renderable: entry.renderable,
  });
  replacement.proposal.renderedPreview = current;
  seal(replacement);
  h.confirm(replacement);
  expect(await executor.transmit(replacement.proposal.id)).toMatchObject({ status: "sent" });
  expect(h.binding.send.transmit).toHaveBeenCalledOnce();
});

it("refuses an approved preview after the room changes, even with a resealed digest", async () => {
  const h = harness("matrix");
  const entry = await h.enqueue();
  const { binding, wirePreview } = await matrixEntry(h, entry);
  entry.proposal.renderedPreview = composeApprovalPreview(
    summarize(entry.renderable),
    wirePreview.replace(`Matrix room: ${ROOM}`, "Matrix room: !elsewhere:example.org"),
  );
  seal(entry);
  h.needsApproval();
  h.confirm(entry);
  const executor = createExecutor({ ...h.options, bindings: { matrix: binding } });
  expect(await executor.transmit(entry.proposal.id)).toEqual({
    status: "refused",
    reason: "preview-mismatch",
  });
  expect(h.binding.send.transmit).not.toHaveBeenCalled();
});

it.each([
  ["no destination lines", (payload: string) => `${DESTINATION_HEADING}\n\n${payload}`],
  ["a blank first line", (payload: string) => `${DESTINATION_HEADING}\n\nRoom: x\n\n${payload}`],
  ["no blank line after it", (payload: string) => `${DESTINATION_HEADING}\nRoom: x\n${payload}`],
  ["no end", () => `${DESTINATION_HEADING}\nRoom: x`],
  ["a substituted message after it", () => `${DESTINATION_HEADING}\nRoom: x\n\n{}`],
])("refuses an envelope preview whose destination section has %s", async (_label, build) => {
  const h = harness();
  const entry = await h.enqueue();
  const payload = await h.binding.send.preview(entry.wire);
  vi.mocked(h.binding.send.preview).mockResolvedValue(build(payload));
  entry.proposal.renderedPreview = composeApprovalPreview(
    summarize(entry.renderable),
    build(payload),
  );
  seal(entry);
  expect(await h.executor.transmit(entry.proposal.id)).toEqual({
    status: "refused",
    reason: "preview-mismatch",
  });
  expect(h.binding.send.transmit).not.toHaveBeenCalled();
});

it("accepts an envelope preview with a well-formed destination section", async () => {
  const h = harness();
  const entry = await h.enqueue();
  const payload = await h.binding.send.preview(entry.wire);
  const preview = `${DESTINATION_HEADING}\nRoom: x\nChat: y\n\n${payload}`;
  vi.mocked(h.binding.send.preview).mockResolvedValue(preview);
  entry.proposal.renderedPreview = composeApprovalPreview(summarize(entry.renderable), preview);
  seal(entry);
  expect(await h.executor.transmit(entry.proposal.id)).toMatchObject({ status: "sent" });
});
