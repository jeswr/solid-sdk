// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80f)
// AUTHORED-BY Claude Opus 5.5 (sst-1ihp)
import { createEmailRenderer } from "@jeswr/agent-channels/email-mime/send";
import { createInMemoryDirectBinding } from "@jeswr/agent-channels/testing";
import { canonicalJson } from "@jeswr/agent-model";
import { expect, it, vi } from "vitest";
import { parseMime } from "../../agent-channels/src/email/mime.js";
import { EMAIL_MIME } from "../../agent-channels/src/profiles.js";
import { options, signed, verifyMessage } from "../../agent-channels/test/fixtures/signed.js";
import { assertPreviewableText, composeApprovalPreview, createExecutor } from "../src/index.js";
import type { LookupResult, SendResult } from "../src/types.js";
import { harness, NOW, seal, summarize } from "./helpers.js";

it.each([
  "matching",
  "one-character",
  "html",
  "empty",
  "throwing",
])("checks the approved %s email preview before mandate, approvals, credentials or transport", async (kind) => {
  const h = harness();
  const entry = await h.enqueue();
  const message = { ...entry.renderable.message, to: { actor: "urn:recipient" } };
  const renderable = signed(message);
  const send = createEmailRenderer({
    from: "sender@example.test",
    recipients: new Map([["urn:recipient", "recipient@example.test"]]),
    verify: verifyMessage,
    now: () => Date.parse(NOW),
  });
  const wire = await send.render(renderable, EMAIL_MIME);
  Object.assign(entry, { wire, wireDigest: wire.digest, renderable });
  const expected = `What the gate decided:\n${summarize(renderable)}\n\n${await send.preview(wire)}`;
  const tree = parseMime(wire.bytes);
  if (!tree.ok) throw new Error("Expected rendered MIME");
  const html = tree.root.children?.[0]?.children?.[1]?.text;
  if (typeof html !== "string") throw new Error("Expected HTML part");
  entry.proposal.renderedPreview =
    kind === "one-character"
      ? `${expected.slice(0, -1)}!`
      : kind === "html"
        ? html
        : kind === "empty"
          ? ""
          : expected;
  seal(entry);
  h.needsApproval();
  h.confirm(entry);
  const preview = vi.fn(
    kind === "throwing"
      ? async () => {
          throw new Error("private parser detail");
        }
      : send.preview,
  );
  const binding = {
    ...h.binding,
    carriage: EMAIL_MIME,
    send: {
      ...h.binding.send,
      render: send.render,
      preview,
      validate: (wire: typeof entry.wire, context: { renderable: typeof renderable }) =>
        send.validate(wire, context.renderable),
    },
  };
  const approval = vi.spyOn(h.options.approvals, "findVerified");
  const executor = createExecutor({
    ...h.options,
    bindings: { gmail: binding },
  });
  const result = await executor.transmit(entry.proposal.id);
  if (kind === "matching") {
    expect(result).toMatchObject({ status: "sent" });
    expect(h.binding.send.transmit).toHaveBeenCalledOnce();
    expect(h.options.tokens.send).toHaveBeenCalledOnce();
  } else {
    expect(result).toEqual({ status: "refused", reason: "preview-mismatch" });
    expect(h.dispositions.get(entry.proposal.id)).toEqual(result);
    expect(h.binding.send.transmit).not.toHaveBeenCalled();
    expect(h.options.tokens.send).not.toHaveBeenCalled();
    expect(h.options.mandates.load).not.toHaveBeenCalled();
    expect(approval).not.toHaveBeenCalled();
    expect(h.records.size).toBe(0);
    expect(h.settlements.size).toBe(0);
    expect(h.auditRecords).toEqual([
      {
        type: "tamper-suspected",
        proposal: entry.proposal.id,
        at: NOW,
        outcome: "preview-mismatch",
      },
      { type: "decision", proposal: entry.proposal.id, at: NOW, outcome: "preview-mismatch" },
    ]);
    expect(JSON.stringify(h.auditRecords)).not.toContain("private parser detail");
  }
});

it.each(["halt", "wire"])("preserves the %s gate before preview parsing", async (stage) => {
  const h = harness();
  const entry = await h.enqueue();
  vi.mocked(h.binding.send.preview).mockClear();
  if (stage === "halt") h.state.haltFile = true;
  else vi.mocked(h.binding.send.validate).mockResolvedValue({ ok: false, reason: "malformed" });
  expect(await h.executor.transmit(entry.proposal.id)).toEqual({
    status: "refused",
    reason: stage === "halt" ? "halted" : "wire-mismatch",
  });
  expect(h.binding.send.preview).not.toHaveBeenCalled();
});

it.each([
  "retry",
  "final-absence",
  "a2a-resend",
])("rechecks the preview before a %s without consuming a new attempt", async (kind) => {
  const h = harness(kind === "a2a-resend" ? "a2a" : "gmail");
  const entry = await h.enqueue();
  const wirePreview = await h.binding.send.preview(entry.wire);
  const send = vi.mocked(h.binding.send.transmit);
  if (kind === "retry") send.mockResolvedValueOnce({ outcome: "rejected", detail: "refused" });
  else send.mockRejectedValueOnce(new Error("ambiguous send"));
  Object.assign(
    h.binding.send,
    kind === "final-absence"
      ? {
          finalAbsence: true,
          lookup: vi.fn(async (): Promise<LookupResult> => ({ outcome: "absent" })),
        }
      : kind === "a2a-resend"
        ? { idempotentResend: true }
        : {},
  );
  expect(await h.executor.transmit(entry.proposal.id)).toMatchObject({
    status: kind === "retry" ? "not-sent" : "uncertain",
  });
  const previous = structuredClone(h.records.get(entry.proposal.id));
  send.mockClear();
  vi.mocked(h.options.tokens.send).mockClear();
  vi.mocked(h.options.mandates.load).mockClear();
  vi.mocked(h.binding.send.preview).mockClear().mockResolvedValue("changed parser projection");
  expect(await h.executor.transmit(entry.proposal.id)).toEqual({
    status: "refused",
    reason: "preview-mismatch",
  });
  expect(h.binding.send.preview).toHaveBeenCalledExactlyOnceWith(entry.wire);
  expect(send).not.toHaveBeenCalled();
  expect(h.options.tokens.send).not.toHaveBeenCalled();
  expect(h.options.mandates.load).not.toHaveBeenCalled();
  expect(h.records.get(entry.proposal.id)).toEqual(previous);
  // The same approved wire can still pass a fresh parse and use the existing retry rules.
  vi.mocked(h.binding.send.preview).mockResolvedValue(wirePreview);
  send.mockResolvedValue({ outcome: "accepted", providerRef: "test:retry" } satisfies SendResult);
  expect(await h.executor.transmit(entry.proposal.id)).toMatchObject({ status: "sent" });
  expect(send).toHaveBeenCalledOnce();
  expect(h.records.get(entry.proposal.id)?.attempts).toBe(2);
});

it("rechecks after a lookup await and before retry dispatch", async () => {
  const h = harness();
  const entry = await h.enqueue();
  h.prior(entry);
  Object.assign(h.binding.send, {
    finalAbsence: true,
    lookup: async () => {
      vi.mocked(h.binding.send.preview).mockResolvedValue("changed while looking up");
      return { outcome: "absent" };
    },
  });
  expect(await h.executor.transmit(entry.proposal.id)).toMatchObject({ status: "not-sent" });
  expect(h.auditRecords).toContainEqual(
    expect.objectContaining({ type: "tamper-suspected", outcome: "preview-mismatch" }),
  );
  expect(h.binding.send.transmit).not.toHaveBeenCalled();
  expect(h.options.tokens.send).not.toHaveBeenCalled();
});

it.each([
  "wire-only",
  "composed",
])("refuses a substituted signed payload under the %s preview format", async (format) => {
  const h = harness("direct");
  const entry = await h.enqueue();
  const renderable = signed();
  const substituted = signed({ ...renderable.message, id: "urn:example:substituted" });
  const direct = createInMemoryDirectBinding(options());
  const wire = await direct.send.render(substituted, direct.carriage);
  Object.assign(entry, { wire, wireDigest: wire.digest, renderable });
  const wirePreview = await direct.send.preview(wire);
  entry.proposal.renderedPreview =
    format === "wire-only"
      ? wirePreview
      : `What the gate decided:\n${summarize(renderable)}\n\n${wirePreview}`;
  seal(entry);
  h.needsApproval();
  h.confirm(entry);

  const executor = createExecutor({
    ...h.options,
    bindings: {
      direct: {
        id: "direct",
        carriage: direct.carriage,
        send: { ...h.binding.send, render: async () => wire, preview: direct.send.preview },
      },
    },
  });
  expect(await executor.transmit(entry.proposal.id)).toEqual({
    status: "refused",
    reason: "preview-mismatch",
  });
  expect(h.auditRecords).toContainEqual(
    expect.objectContaining({ type: "tamper-suspected", outcome: "preview-mismatch" }),
  );
  expect(h.binding.send.transmit).not.toHaveBeenCalled();
});

it.each([
  "gate",
  "wire",
] as const)("refuses an edit to the approved %s section", async (section) => {
  const h = harness();
  const entry = await h.enqueue();
  const wirePreview = await h.binding.send.preview(entry.wire);
  h.needsApproval();
  h.confirm(entry);
  entry.proposal.renderedPreview =
    section === "gate"
      ? composeApprovalPreview("Changed decision", wirePreview)
      : `${entry.proposal.renderedPreview} unapproved`;

  expect(await h.executor.transmit(entry.proposal.id)).toEqual({
    status: "refused",
    reason: "preview-mismatch",
  });
  expect(h.binding.send.transmit).not.toHaveBeenCalled();
});

it("refuses a changed signed payload in the native harness even when its preview is approved", async () => {
  const h = harness();
  const entry = await h.enqueue();
  const differentPreview = canonicalJson({
    ...entry.renderable.message,
    id: "urn:fixture:other-message",
  });
  vi.mocked(h.binding.send.preview).mockResolvedValue(differentPreview);
  entry.proposal.renderedPreview = composeApprovalPreview(
    h.options.summarize(entry.renderable),
    differentPreview,
  );
  seal(entry);
  h.needsApproval();
  h.confirm(entry);

  expect(await h.executor.transmit(entry.proposal.id)).toEqual({
    status: "refused",
    reason: "preview-mismatch",
  });
  expect(h.binding.send.transmit).not.toHaveBeenCalled();
});

it("rebuilds the gate summary when the renderable message id changes", async () => {
  const h = harness();
  const entry = await h.enqueue();
  const oldSummary = h.options.summarize(entry.renderable);
  const renderable = signed({ ...entry.renderable.message, id: "urn:fixture:other-message" });
  const wire = await h.binding.send.render(renderable, h.binding.carriage, {
    proposalId: entry.proposal.id,
    conversation: entry.proposal.intent.conversation,
  });
  Object.assign(entry, { renderable, wire, wireDigest: wire.digest });
  entry.proposal.renderedPreview = composeApprovalPreview(
    oldSummary,
    await h.binding.send.preview(wire),
  );
  seal(entry);
  h.needsApproval();
  h.confirm(entry);

  expect(await h.executor.transmit(entry.proposal.id)).toEqual({
    status: "refused",
    reason: "preview-mismatch",
  });
  expect(h.binding.send.transmit).not.toHaveBeenCalled();
});

it("preserves a legacy attempting record and requires a new proposal id and approval", async () => {
  const h = harness();
  const entry = await h.enqueue();
  const composed = entry.proposal.renderedPreview;
  entry.proposal.renderedPreview = await h.binding.send.preview(entry.wire);
  seal(entry);
  const prior = structuredClone(h.prior(entry, "attempting"));
  const lookup = vi.fn(
    async (): Promise<LookupResult> => ({ outcome: "found", providerRef: "test:1" }),
  );
  Object.assign(h.binding.send, { lookup });
  h.needsApproval();
  h.confirm(entry);

  expect(await h.executor.transmit(entry.proposal.id)).toEqual({
    status: "refused",
    reason: "preview-mismatch",
  });
  entry.proposal.renderedPreview = composed;
  seal(entry);
  h.confirm(entry);
  expect(await h.executor.transmit(entry.proposal.id)).toEqual({
    status: "refused",
    reason: "wire-mismatch",
  });
  expect(h.records.get(entry.proposal.id)).toEqual(prior);
  expect(lookup).not.toHaveBeenCalled();
  expect(h.binding.send.transmit).not.toHaveBeenCalled();

  const replacement = await h.enqueue("urn:proposal:replacement");
  expect(await h.executor.transmit(replacement.proposal.id)).toMatchObject({
    status: "awaiting-approval",
  });
  h.confirm(replacement);
  expect(await h.executor.transmit(replacement.proposal.id)).toMatchObject({ status: "sent" });
  expect(h.binding.send.transmit).toHaveBeenCalledOnce();
  expect(h.records.get(entry.proposal.id)).toEqual(prior);
});

it.each([
  ["a NUL", "Tuesday\u0000 works."],
  ["a carriage return", "Tuesday\r works."],
  ["a line separator", "Tuesday\u2028works."],
  ["a zero-width character", "Tuesday\u200b works."],
  ["the human-text heading", "Fine.\nWhat the recipient sees:\nSomething else"],
  ["the signed-message heading", "Signed message sent to the recipient's agent:"],
  ["the gate heading", "What the gate decided:"],
  ["the destination heading", "Fine.\nWhere it is sent:\nMatrix room: !other:example.org"],
  ["a lone surrogate", "Tuesday \ud800"],
])("rejects raw free text with %s before any escaping", (_label, text) => {
  expect(() => assertPreviewableText(text)).toThrow("preview-mismatch");
});

it("accepts plain free text with line breaks and tabs", () => {
  expect(() =>
    assertPreviewableText("Tuesday at 10:00 works.\n\tI booked the room. 👍"),
  ).not.toThrow();
});
