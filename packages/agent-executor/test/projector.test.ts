// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Claude Fable 5.2
import { createEmailRenderer } from "@jeswr/agent-channels/email-mime/send";
import { createMastodonSend } from "@jeswr/agent-channels/mastodon/send";
import { createInMemoryDirectBinding } from "@jeswr/agent-channels/testing";
import { canonicalJson } from "@jeswr/agent-model";
import { expect, it, vi } from "vitest";
import { EMAIL_MIME, MASTODON_FOOTER } from "../../agent-channels/src/profiles.js";
import {
  at,
  message,
  options,
  signed,
  verifyMessage,
} from "../../agent-channels/test/fixtures/signed.js";
import * as execution from "../src/index.js";
import { harness, summarize as harnessSummary } from "./helpers.js";

it("projects the gate's message and preview and binds the wire and account to approval", async () => {
  const h = harness();
  const { proposal, renderable } = await h.enqueue();
  const account = { id: "mailbox" };
  const sign = vi.fn(async () => ({ ok: true as const, renderable, preview: "Released terms" }));
  const project = execution.createOutboxProjector({
    bindings: { gmail: { ...h.binding, carriage: MASTODON_FOOTER } },
    accounts: { gmail: account },
    sign,
    summarize: () => "Released terms",
  });
  const entry = await project(proposal);
  expect(sign).toHaveBeenCalledWith(proposal);
  expect(entry).toMatchObject({
    account,
    renderable,
    wireDigest: entry.wire.digest,
    proposal: {
      renderedPreview: `What the gate decided:\nReleased terms\n\n${await h.binding.send.preview(entry.wire)}`,
      intent: { termsDigest: execution.proposalTermsDigest(entry) },
    },
  });
  expect(entry.proposal).not.toBe(proposal);
});

it("propagates a gate refusal before rendering", async () => {
  const h = harness();
  const { proposal } = await h.enqueue();
  const binding = h.options.bindings.gmail;
  if (!binding) throw new Error("Missing fixture binding");
  vi.mocked(binding.send.render).mockClear();
  const project = execution.createOutboxProjector({
    bindings: h.options.bindings,
    accounts: { gmail: { id: "mailbox" } },
    sign: async () => ({ ok: false, reason: "ask-principal" }),
    summarize: () => "Released terms",
  });
  const result = project(proposal);
  await expect(result).rejects.toBeInstanceOf(execution.ProposalRefusedError);
  await expect(result).rejects.toMatchObject({ reason: "ask-principal" });
  expect(binding.send.render).not.toHaveBeenCalled();
});

it.each(["binding", "account"] as const)("refuses a missing %s before signing", async (missing) => {
  const h = harness();
  const { proposal } = await h.enqueue();
  const sign = vi.fn();
  const project = execution.createOutboxProjector({
    bindings: missing === "binding" ? {} : h.options.bindings,
    accounts: missing === "account" ? {} : { gmail: { id: "mailbox" } },
    sign,
    summarize: () => "Released terms",
  });
  await expect(project(proposal)).rejects.toMatchObject({ reason: "unsupported-binding" });
  expect(sign).not.toHaveBeenCalled();
});

const heading = "What the gate decided:";
const summary = '{"kind":"describe","recipient":"urn:party:recipient"}';
const account = { id: "fixture" };
const direct = createInMemoryDirectBinding(options());
const recipient = "https://receiver.example/agent";
const email = createEmailRenderer({
  from: "sender@example.test",
  footer: "Sent by the fictional test agent",
  recipients: new Map([[recipient, "recipient@example.test"]]),
  verify: verifyMessage,
});
const mastodon = createMastodonSend({
  account,
  instance: "https://social.example",
  recipients: new Map([[recipient, "recipient@social.example"]]),
  verify: verifyMessage,
  verifyApproval: async () => false,
});

function projectWith(
  binding: execution.SendBinding,
  renderable = signed(),
  preview = summary,
  gateSummary = summary,
) {
  return execution.createOutboxProjector({
    bindings: { [binding.id]: binding },
    accounts: { [binding.id]: account },
    sign: async () => ({ ok: true, renderable, preview }),
    summarize: () => gateSummary,
  });
}

it.each([
  { id: "direct", carriage: direct.carriage, send: direct.send },
  { id: "email", carriage: EMAIL_MIME, send: email },
  { id: "mastodon", carriage: MASTODON_FOOTER, send: mastodon },
])("keeps the gate summary and exact $id wire preview", async ({ id, carriage, send }) => {
  const { proposal } = await harness(id).enqueue();
  const h = harness(id);
  const entry = await projectWith({
    id,
    carriage,
    send: { ...h.binding.send, render: send.render, preview: send.preview },
  })(proposal);
  expect(entry.proposal.renderedPreview).toBe(
    `${heading}\n${summary}\n\n${await send.preview(entry.wire)}`,
  );
});

it.each(
  (["actor", "party"] as const).flatMap((field) =>
    (
      [
        ["U+0085", "\u0085"],
        ["U+202E", "\u202e"],
        ["U+200B", "\u200b"],
      ] as const
    ).map(([codePoint, character]) => ({ field, codePoint, character })),
  ),
)("refuses $codePoint in to.$field on the Mastodon footer-only carriage", async ({
  field,
  character,
}) => {
  const h = harness("mastodon");
  const entry = await h.enqueue();
  const to = { actor: recipient, party: "https://receiver.example/owner" };
  to[field] += character;
  const renderable = signed({ ...message, to });
  const summarize = () => canonicalJson({ recipient: to.actor, onBehalfOf: to.party });
  const preview = summarize();
  const send = createMastodonSend({
    account,
    instance: "https://social.example",
    recipients: new Map([[to.actor, "recipient@social.example"]]),
    verify: verifyMessage,
    verifyApproval: async () => false,
    now: () => at,
  });
  const binding: execution.SendBinding = {
    id: "mastodon",
    carriage: MASTODON_FOOTER,
    send: {
      ...h.binding.send,
      render: send.render,
      preview: send.preview,
      validate: (wire, { renderable, expected }) => send.validate(wire, renderable, expected),
    },
  };
  const wire = await send.render(renderable, MASTODON_FOOTER);
  const wirePreview = await send.preview(wire);
  expect(wirePreview).not.toContain(character);
  expect
    .soft(() => execution.composeApprovalPreview(preview, wirePreview))
    .toThrow("preview-mismatch");

  // An entry produced by an older projector still needs the same check at send time.
  Object.assign(entry, { account, renderable, wire, wireDigest: wire.digest });
  entry.proposal.renderedPreview = `${heading}\n${preview}\n\n${wirePreview}`;
  entry.proposal.intent.termsDigest = execution.proposalTermsDigest(entry);
  h.needsApproval();
  h.confirm(entry);
  const executor = execution.createExecutor({
    ...h.options,
    bindings: { mastodon: binding },
    summarize,
  });
  const project = projectWith(binding, renderable, preview, preview);
  const [projection, transmission] = await Promise.allSettled([
    project(entry.proposal),
    executor.transmit(entry.proposal.id),
  ]);
  expect
    .soft(projection)
    .toMatchObject({ status: "rejected", reason: { reason: "preview-mismatch" } });
  expect.soft(transmission).toEqual({
    status: "fulfilled",
    value: { status: "refused", reason: "preview-mismatch" },
  });
  expect(h.auditRecords).toContainEqual(
    expect.objectContaining({ type: "tamper-suspected", outcome: "preview-mismatch" }),
  );
  expect(h.options.tokens.send).not.toHaveBeenCalled();
  expect(h.binding.send.transmit).not.toHaveBeenCalled();
});

it("refuses when the gate preview differs from the host summary", async () => {
  const h = harness();
  const { proposal } = await h.enqueue();
  vi.mocked(h.binding.send.render).mockClear();
  await expect(projectWith(h.binding, signed(), "other decision")(proposal)).rejects.toMatchObject({
    reason: "preview-mismatch",
  });
  expect(h.binding.send.render).not.toHaveBeenCalled();
});

it("refuses a different signed payload in a real direct wire", async () => {
  const { proposal } = await harness("direct").enqueue();
  const released = signed();
  const different = signed({ ...released.message, id: "urn:example:different" });
  const binding = {
    id: "direct",
    carriage: direct.carriage,
    send: {
      ...harness().binding.send,
      render: async () => direct.send.render(different, direct.carriage),
      preview: direct.send.preview,
    },
  };
  await expect(projectWith(binding, released)(proposal)).rejects.toMatchObject({
    reason: "preview-mismatch",
  });
});

it.each([
  ["gate section", heading, "visible text"],
  ["human text", summary, `example text: ${heading}`],
  ["multiline gate section", "first line\nsecond line", "visible text"],
  ["record limit", summary, "x".repeat(16384)],
])("refuses an invalid %s", async (_name, gateSummary, wirePreview) => {
  const h = harness();
  const { proposal } = await h.enqueue();
  const binding = {
    ...h.binding,
    carriage: MASTODON_FOOTER,
    send: { ...h.binding.send, preview: async () => wirePreview },
  };
  await expect(
    projectWith(binding, signed(), gateSummary, gateSummary)(proposal),
  ).rejects.toMatchObject({
    reason: "preview-mismatch",
  });
});

it("refuses a wire preview parser failure", async () => {
  const h = harness();
  const { proposal } = await h.enqueue();
  vi.mocked(h.binding.send.preview).mockRejectedValue(new Error("private detail"));
  await expect(projectWith(h.binding)(proposal)).rejects.toMatchObject({
    reason: "preview-mismatch",
    message: "preview-mismatch",
  });
});

it("refuses the gate heading when it appears in a real email's human text", async () => {
  const h = harness("email");
  const { proposal } = await h.enqueue();
  const send = createEmailRenderer({
    from: "sender@example.test",
    footer: `Sent by the test agent. ${heading}`,
    recipients: new Map([[recipient, "recipient@example.test"]]),
    verify: verifyMessage,
  });
  const binding = {
    id: "email",
    carriage: EMAIL_MIME,
    send: { ...h.binding.send, render: send.render, preview: send.preview },
  };
  const wire = await send.render(signed(), EMAIL_MIME);
  expect(await send.preview(wire)).toContain(heading);
  await expect(projectWith(binding)(proposal)).rejects.toMatchObject({
    reason: "preview-mismatch",
  });
});

it("preserves every character of a preview at the proposal record limit", () => {
  const prefix = `${heading}\n${summary}\n\n`;
  const wirePreview = `${"x".repeat(16384 - prefix.length - 2)} \n`;
  expect(execution.composeApprovalPreview(summary, wirePreview)).toBe(prefix + wirePreview);
});

it("produces an entry its own executor accepts and sends", async () => {
  const h = harness();
  const { proposal, renderable } = await h.enqueue();
  const project = execution.createOutboxProjector({
    bindings: h.options.bindings,
    accounts: { gmail: { id: "mailbox" } },
    sign: async () => ({ ok: true, renderable, preview: harnessSummary(renderable) }),
    summarize: harnessSummary,
  });
  // The proposer's own preview and digest are discarded: only the projection is stored.
  const entry = await project({
    ...proposal,
    renderedPreview: "draft",
    intent: { ...proposal.intent, termsDigest: "placeholder" },
  });
  h.entries.set(entry.proposal.id, entry);
  await expect(h.executor.transmit(entry.proposal.id)).resolves.toMatchObject({ status: "sent" });
  expect(h.auditRecords).not.toContainEqual(expect.objectContaining({ type: "tamper-suspected" }));
  expect(h.binding.send.transmit).toHaveBeenCalledWith(
    entry.wire,
    expect.objectContaining({ account: { id: "mailbox" } }),
  );

  // The gate summary alone (the pre-fix projection) is refused by the same executor.
  const legacy = structuredClone(entry);
  Object.assign(legacy.proposal, { id: "urn:proposal:legacy" });
  legacy.proposal.renderedPreview = harnessSummary(renderable);
  legacy.proposal.intent.termsDigest = execution.proposalTermsDigest(legacy);
  h.entries.set(legacy.proposal.id, legacy);
  await expect(h.executor.transmit(legacy.proposal.id)).resolves.toMatchObject({
    status: "refused",
  });
  expect(h.binding.send.transmit).toHaveBeenCalledTimes(1);
});

it("refuses a binding with no preview parser before signing", async () => {
  const h = harness();
  const { proposal } = await h.enqueue();
  const sign = vi.fn();
  const { preview: _preview, ...send } = h.binding.send;
  const project = execution.createOutboxProjector({
    bindings: { gmail: { ...h.binding, send: send as execution.SendBinding["send"] } },
    accounts: { gmail: { id: "mailbox" } },
    sign,
    summarize: harnessSummary,
  });
  const result = project(proposal);
  await expect(result).rejects.toBeInstanceOf(execution.ProposalRefusedError);
  await expect(result).rejects.toMatchObject({ reason: "unsupported-binding" });
  expect(sign).not.toHaveBeenCalled();
});

it("refuses impossible prose before signing and accepts a corrected draft for the same request", async () => {
  const h = harness();
  const { proposal, renderable } = await h.enqueue();
  const sign = vi.fn(async () => ({
    ok: true as const,
    renderable,
    preview: harnessSummary(renderable),
  }));
  const carriesProse = vi.fn((text: string) => text.length <= 10);
  const project = execution.createOutboxProjector({
    bindings: { gmail: { ...h.binding, send: { ...h.binding.send, carriesProse } } },
    accounts: { gmail: { id: "mailbox" } },
    sign,
    summarize: harnessSummary,
    prose: (candidate) => candidate.intent.parameters.text as string | undefined,
  });
  const draft = (text: string | number) => ({
    ...proposal,
    intent: { ...proposal.intent, parameters: { inReplyTo: "urn:request:1", text } },
  });
  await expect(project(draft("x".repeat(11)))).rejects.toMatchObject({ reason: "bounds-exceeded" });
  await expect(project(draft(42))).rejects.toMatchObject({ reason: "malformed" });
  expect(sign).not.toHaveBeenCalled();
  expect(carriesProse).toHaveBeenCalledTimes(1);
  await expect(project(draft("Hi 😀"))).resolves.toHaveProperty("wireDigest");
  expect(sign).toHaveBeenCalledOnce();
  // An absent text leaves structured drafts on their existing path.
  await expect(project(proposal)).resolves.toHaveProperty("wireDigest");
  expect(carriesProse).toHaveBeenCalledTimes(2);
});

it.each([
  "a\ud800",
  "a\udfff",
])("refuses ill-formed prose %j before signing without a binding check", async (text) => {
  const h = harness();
  const { proposal, renderable } = await h.enqueue();
  const sign = vi.fn(async () => ({
    ok: true as const,
    renderable,
    preview: harnessSummary(renderable),
  }));
  const project = execution.createOutboxProjector({
    bindings: h.options.bindings,
    accounts: { gmail: { id: "mailbox" } },
    sign,
    summarize: harnessSummary,
    prose: () => text,
  });
  const result = project(proposal);
  await expect(result).rejects.toBeInstanceOf(execution.ProposalRefusedError);
  await expect(result).rejects.toMatchObject({ reason: "malformed" });
  expect(sign).not.toHaveBeenCalled();
});

it("refuses a throwing prose check as malformed before signing", async () => {
  const h = harness();
  const { proposal } = await h.enqueue();
  const sign = vi.fn();
  const carriesProse = vi.fn(() => {
    throw new Error("private detail");
  });
  const project = execution.createOutboxProjector({
    bindings: { gmail: { ...h.binding, send: { ...h.binding.send, carriesProse } } },
    accounts: { gmail: { id: "mailbox" } },
    sign,
    summarize: harnessSummary,
    prose: () => "Hi",
  });
  const result = project(proposal);
  await expect(result).rejects.toBeInstanceOf(execution.ProposalRefusedError);
  await expect(result).rejects.toMatchObject({ reason: "malformed", message: "malformed" });
  expect(carriesProse).toHaveBeenCalledWith("Hi");
  expect(sign).not.toHaveBeenCalled();
});

it("refuses ill-formed prose through the Mastodon binding before signing", async () => {
  const h = harness("mastodon");
  const { proposal } = await h.enqueue();
  const sign = vi.fn();
  const carriesProse = vi.fn(mastodon.carriesProse);
  const project = execution.createOutboxProjector({
    bindings: {
      mastodon: {
        id: "mastodon",
        carriage: MASTODON_FOOTER,
        send: {
          ...h.binding.send,
          render: mastodon.render,
          preview: mastodon.preview,
          carriesProse,
        },
      },
    },
    accounts: { mastodon: account },
    sign,
    summarize: harnessSummary,
    prose: () => "a\ud800",
  });
  const result = project(proposal);
  await expect(result).rejects.toBeInstanceOf(execution.ProposalRefusedError);
  await expect(result).rejects.toMatchObject({ reason: "malformed" });
  expect(carriesProse).not.toHaveBeenCalled();
  expect(sign).not.toHaveBeenCalled();
});
