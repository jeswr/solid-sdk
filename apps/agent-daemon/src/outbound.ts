// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80b)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80f)
import type { ProposalContext } from "@jeswr/agent-channels";
import {
  assertPreviewableText,
  composeApprovalPreview,
  createOutboxProjector,
  GATE_DECISION_HEADING,
  type ProposalRelease,
  type RenderableProposal,
} from "@jeswr/agent-executor";
import {
  type ActionProposal,
  type AnyMessage,
  canonicalJson,
  digestBytes,
  digestOf,
  validateMessage,
} from "@jeswr/agent-model";
import type { AgentRuntime, OperationHandler, OutboundMessage } from "@jeswr/agent-reference";
import { digestContent } from "@jeswr/agent-reference/core/canonical";
import type {
  FollowUpPlan,
  OutboundPlan,
  ReplyPlan,
} from "@jeswr/agent-reference/runtime/operations";
import { decodeJws } from "@jeswr/agent-reference/wire/inspect";
import { readdir } from "fs/promises";
import { join } from "path";
import { z } from "zod";
import { readPrivate, writePrivate } from "./local.js";

/**
 * A free-text answer to one admitted peer request (UNS-13a). The gate builds the content
 * part, its digest, the deliver body and the intent; the host never supplies them.
 */
export interface ProseReply {
  /** ID of the peer request the gate admitted in the proposal's conversation. */
  readonly inReplyTo: string;
  /** The exact UTF-8 text the owner approves and the peer receives. */
  readonly text: string;
  /** The reference action the gate mandate evaluates, for example "use". */
  readonly action: string;
  /** When given, it must be the conversation's pinned peer party. */
  readonly recipient?: string;
}

/** Host code maps a draft to an installed operation and binds its exact action and recipient. */
export interface OutboundMapping {
  readonly handlers: readonly OperationHandler[];
  plan(proposal: ActionProposal): { conversation: string; plan: OutboundPlan } | undefined;
  /**
   * The explicit free-text reply operation. Only drafts this returns a reply for, and that
   * `plan` does not map, can become a prose delivery. The answered operation's content profile
   * must set `proseReply`.
   */
  reply?(proposal: ActionProposal): ProseReply | undefined;
}

/** The protocol bound on prose (the reference runtime's own limit). */
export const MAX_PROSE_REPLY_BYTES = 32_768;
/** The proposal record's approval preview limit (agent-channels MAX_PREVIEW_LENGTH). */
export const APPROVAL_PREVIEW_LIMIT = 16_384;
/**
 * Room the approval preview keeps for everything but the reply text: the channel's destination
 * section, the signed envelope's other fields, the carriage headings and the gate summary's
 * other fields.
 */
const PREVIEW_RESERVE = 4_096;
type Admission = { readonly digest: string; readonly conversation: string };

/** Project using the same summary the daemon gate issues with each release. */
export function createDaemonOutboxProjector(
  options: Omit<Parameters<typeof createOutboxProjector>[0], "summarize">,
) {
  return createOutboxProjector({ ...options, summarize: summarizeGateDecision });
}

const digest = z.string().regex(/^sha-256:[a-f0-9]{64}$/);
const receiptSchema = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("checking"), proposal: digest }),
  z.strictObject({
    state: z.literal("refused"),
    proposal: digest,
    reason: z.string().min(1).max(1024),
  }),
  z.strictObject({
    state: z.literal("released"),
    proposal: digest,
    id: z.string(),
    conversation: z.string(),
    wire: digest,
    approvalRule: z.string().optional(),
    // Older receipts can be read, but cannot authorize a release.
    mandate: digest.optional(),
  }),
]);
type Receipt = z.infer<typeof receiptSchema>;
type Released = Extract<Receipt, { state: "released" }>;
type Runtime = Pick<
  AgentRuntime,
  "activeMandateDigest" | "sendMessage" | "outboundVerifier" | "outboxMessages"
> &
  // Only a prose reply reads the conversation peer and its pin; without them it is refused.
  Partial<Pick<AgentRuntime, "conversation" | "isPinnedActor">>;

function refused(reason: string): Extract<ProposalRelease, { ok: false }> {
  return { ok: false, reason };
}

function receiptName(proposalId: string): string {
  return `release-${digestOf(proposalId).slice(8)}.json`;
}

export async function createOutboundGate(
  rt: Runtime,
  directory: string,
  mapping: OutboundMapping,
  admission: (messageId: string) => Admission | undefined = () => undefined,
) {
  const receipts = new Map<string, Receipt>();
  for (const name of await readdir(directory)) {
    if (!/^release-[a-f0-9]{64}\.json$/.test(name)) continue;
    const text = await readPrivate(join(directory, name));
    if (text === undefined) throw new Error("Missing gate release receipt");
    const receipt = receiptSchema.parse(JSON.parse(text));
    receipts.set(name, receipt);
  }

  function findMessage(receipt: Released): OutboundMessage {
    const retained = rt.outboxMessages(receipt.conversation).find(({ id }) => id === receipt.id);
    if (
      retained?.wire.format !== "awp-jws-compact/0.1" ||
      digestBytes(retained.wire.jws) !== receipt.wire
    )
      throw new Error("Released envelope is missing from the gate outbox");
    return retained;
  }

  async function verifyOwn(
    compactJws: string,
    expected: ProposalContext | undefined,
  ): Promise<AnyMessage> {
    const signed = await rt.outboundVerifier().verifyOwnEnvelope(compactJws);
    if (!signed.ok) throw new Error("Invalid gate envelope signature");
    const receipt = expected && receipts.get(receiptName(expected.proposalId));
    if (
      receipt?.state !== "released" ||
      receipt.conversation !== expected?.conversation ||
      receipt.id !== signed.messageId ||
      receipt.wire !== digestBytes(compactJws) ||
      receipt.mandate === undefined ||
      receipt.mandate !== rt.activeMandateDigest()
    )
      throw new Error(
        "Envelope was not released for this proposal and conversation under the active mandate",
      );
    const retained = findMessage(receipt);
    if (retained.wire.format !== "awp-jws-compact/0.1" || retained.wire.jws !== compactJws)
      throw new Error("Envelope does not match gate release");
    const checked = releasedMessage(retained.message);
    if (!checked.ok || checked.message.conversation !== receipt.conversation)
      throw new Error("Unsupported suite message or mismatched conversation");
    if (checked.reply) {
      // A sealed prose reply goes only to the peer the operator pins now, not at signing.
      const peer = rt.conversation?.(receipt.conversation)?.peer;
      const to = checked.message.to;
      if (
        !peer?.actor ||
        !peer.party ||
        rt.isPinnedActor?.(peer.actor) !== true ||
        to?.actor !== peer.actor ||
        to.party !== peer.party
      )
        throw new Error("Prose reply audience is not the conversation's pinned peer");
    }
    return checked.message;
  }

  async function writeReceipt(
    name: string,
    receipt: Receipt,
    prepare?: (digest: string) => Promise<void> | undefined,
    authorize?: (digest: string) => Promise<void> | undefined,
  ) {
    const text = canonicalJson(receipt);
    await prepare?.(digestBytes(text));
    await writePrivate(directory, name, text);
    // The receipt is durable. Recovery finalizes only an authorized receipt, and this process
    // honours it only after the authorization record is written.
    await authorize?.(digestBytes(text));
    receipts.set(name, receipt);
  }

  /**
   * Build the prose delivery from trusted state only: the recipient is the conversation's
   * pinned peer party and the digest is the one the gate recorded when it admitted the request.
   */
  function replyPlan(
    proposal: ActionProposal,
    prose: ProseReply,
  ): { conversation: string; plan: ReplyPlan } | { reason: string } {
    const { inReplyTo, text, action, recipient } = prose;
    if (
      typeof inReplyTo !== "string" ||
      typeof text !== "string" ||
      typeof action !== "string" ||
      !action ||
      !text ||
      /[\uD800-\uDFFF]/u.test(text) ||
      (recipient !== undefined && typeof recipient !== "string")
    )
      return { reason: "malformed" };
    if (Buffer.byteLength(text) > MAX_PROSE_REPLY_BYTES) return { reason: "bounds-exceeded" };
    const conversation = proposal.intent.conversation;
    const peer = rt.conversation?.(conversation)?.peer;
    if (
      !peer?.actor ||
      !peer.party ||
      rt.isPinnedActor?.(peer.actor) !== true ||
      (recipient !== undefined && recipient !== peer.party)
    )
      return { reason: "not-authorised" };
    const admitted = admission(inReplyTo);
    if (!admitted || admitted.conversation !== conversation)
      return { reason: "protocol-violation" };
    // The approval preview carries the text in the gate summary, in the signed payload and
    // possibly as human text. Check its characters and worst-case length before anything is
    // signed, so a rejected draft leaves the request answerable.
    const summary = canonicalJson({
      kind: "deliver",
      recipient: peer.actor,
      onBehalfOf: peer.party,
      purpose: proposal.intent.purpose,
      contentDigests: [digestContent(text)],
      inReplyTo,
      text,
    });
    try {
      // The raw text, before JSON escaping, as the strictest human-text carriage shows it.
      assertPreviewableText(text);
      composeApprovalPreview(summary, "");
    } catch {
      return { reason: "malformed" };
    }
    if (
      GATE_DECISION_HEADING.length + summary.length + 2 * canonicalJson(text).length >
      APPROVAL_PREVIEW_LIMIT - PREVIEW_RESERVE
    )
      return { reason: "bounds-exceeded" };
    return {
      conversation,
      plan: {
        kind: "reply",
        inReplyTo,
        digest: admitted.digest,
        text,
        intent: {
          action,
          operation: proposal.intent.operation,
          target: proposal.intent.target,
          purpose: proposal.intent.purpose,
          recipient: peer.party,
          conversation,
          parameters: { inReplyTo, contentDigest: digestContent(text) },
        },
      },
    };
  }

  return {
    verifyOwn,
    async release(
      proposal: ActionProposal,
      prepare?: (result: ProposalRelease, name: string, digest: string) => Promise<void>,
      begin?: () => Promise<void>,
      authorize?: (result: ProposalRelease, name: string, digest: string) => Promise<void>,
    ): Promise<ProposalRelease> {
      const mapped = mapping.plan(proposal);
      const prose = mapping.reply?.(proposal);
      // A draft both operations claim is ambiguous: refuse rather than pick one.
      if (mapped && prose) return refused("unsupported-operation");
      let conversation: string;
      let plan: FollowUpPlan;
      if (prose) {
        const built = replyPlan(proposal, structuredClone(prose));
        if (!("plan" in built)) return refused(built.reason);
        ({ conversation, plan } = built);
      } else if (!mapped) {
        return refused("unsupported-operation");
      } else {
        conversation = mapped.conversation;
        const { intent, ...messagePlan } = structuredClone(mapped.plan);
        if (!intent) return refused("unsupported-operation");
        const structured = { ...messagePlan, intent };
        plan = structured;
        if (
          conversation !== proposal.intent.conversation ||
          intent.conversation !== conversation ||
          intent.operation !== proposal.intent.operation ||
          intent.target !== proposal.intent.target ||
          intent.purpose !== proposal.intent.purpose ||
          !intent.recipient ||
          (structured.body.purpose !== undefined && structured.body.purpose !== intent.purpose) ||
          (structured.kind !== "receipt" &&
            canonicalJson(structured.body.operation ?? null) !==
              canonicalJson({
                id: proposal.intent.operation,
                version: proposal.intent.operationVersion,
              }))
        )
          return refused("terms-digest-mismatch");
      }

      // The projector replaces only the preview and terms digest. They are not draft identity.
      const { termsDigest: _digest, ...draftIntent } = proposal.intent;
      const { renderedPreview: _preview, ...draft } = proposal;
      const proposalDigest = digestOf({ ...draft, intent: draftIntent, plan });
      const name = receiptName(proposal.id);
      const previous = receipts.get(name);
      if (previous) {
        if (previous.proposal !== proposalDigest) return refused("proposal-conflict");
        if (previous.state === "checking") return refused("result-uncertain");
        if (previous.state === "refused") return refused(previous.reason);
        if (previous.mandate !== undefined && previous.mandate === rt.activeMandateDigest())
          return render(findMessage(previous), previous.approvalRule);
        return refused("mandate-invalid");
      }

      // An interrupted or indeterminate release cannot cause a second signature on retry.
      await writeReceipt(name, { state: "checking", proposal: proposalDigest });
      await begin?.();
      const mandate = rt.activeMandateDigest();
      const step = await rt.sendMessage(conversation, plan, { compactJws: true });
      async function recordRefusal(reason: string) {
        const result = refused(reason);
        await writeReceipt(
          name,
          { state: "refused", proposal: proposalDigest, reason },
          (digest) => prepare?.(result, name, digest),
          (digest) => authorize?.(result, name, digest),
        );
        return result;
      }
      const [out] = step.outbound;
      if (step.disposition !== "local" || step.outbound.length !== 1 || !out)
        return recordRefusal(
          step.disposition === "pending-approval"
            ? "ask-principal"
            : (step.reason ?? step.decisions.at(-1)?.reason ?? "indeterminate"),
        );
      if (mandate === undefined || mandate !== rt.activeMandateDigest())
        return recordRefusal("mandate-invalid");
      const decision = step.decisions.at(-1);
      const approvalRule = decision?.basis === "owner-approval" ? decision.matchedRule : undefined;
      const result = render(out, approvalRule);
      if (!result.ok) return recordRefusal(result.reason);
      await writeReceipt(
        name,
        {
          state: "released",
          proposal: proposalDigest,
          conversation: out.conversation,
          id: out.id,
          wire: digestBytes(result.renderable.compactJws),
          ...(approvalRule === undefined ? {} : { approvalRule }),
          mandate,
        },
        (digest) => prepare?.(result, name, digest),
        (digest) => authorize?.(result, name, digest),
      );
      return result;
    },
  };
}

function render(out: OutboundMessage, approvalRule: string | undefined): ProposalRelease {
  if (out.wire.format !== "awp-jws-compact/0.1") return refused("unsupported-configuration");
  const checked = releasedMessage(out.message);
  if (!checked.ok) return refused(checked.reason);
  const renderable: RenderableProposal = {
    message: checked.message,
    compactJws: out.wire.jws,
    ...(approvalRule === undefined ? {} : { approvalRule }),
  };
  let preview: string;
  try {
    preview = summarizeGateDecision(renderable);
  } catch {
    // The owner can only approve a summary of the signed bytes; without one, nothing is released.
    return refused("malformed");
  }
  return { ok: true, renderable, preview };
}

const signedContent = z.object({
  content: z
    .array(z.object({ digest: z.string().max(128) }))
    .max(16)
    .optional(),
});

const proseFields = z.strictObject({
  content: z.tuple([
    z.strictObject({
      id: z.string().min(1).max(2048),
      mediaType: z.literal("text/plain"),
      digest,
      bytes: z.string().min(1).max(MAX_PROSE_REPLY_BYTES),
    }),
  ]),
  authorship: z.strictObject({ method: z.literal("model-output"), onBehalfOf: z.string() }),
});

type CheckedRelease =
  | { ok: true; message: AnyMessage; reply?: { inReplyTo: string; text: string } }
  | { ok: false; reason: string };

/**
 * Validate a released reference message as a suite message. The suite schema has no content
 * parts, so a prose delivery (UNS-13a) is checked here: one text/plain part bound by digest,
 * named by the deliver output, authored by the agent for its own party, answering `inReplyTo`.
 * Any other content or authorship is refused.
 */
function releasedMessage(value: unknown): CheckedRelease {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return { ok: false, reason: "malformed" };
  const { content, authorship, ...fields } = value as Record<string, unknown>;
  if (content === undefined && authorship === undefined) return validateMessage(value);
  const checked = validateMessage(fields);
  if (!checked.ok) return checked;
  const prose = proseFields.safeParse({ content, authorship });
  const message = checked.message;
  if (!prose.success || message.kind !== "deliver" || !message.inReplyTo)
    return { ok: false, reason: "unsupported-term" };
  const [part] = prose.data.content;
  if (
    digestContent(part.bytes) !== part.digest ||
    Buffer.byteLength(part.bytes) > MAX_PROSE_REPLY_BYTES ||
    canonicalJson(message.body.output) !== canonicalJson({ reply: part.id }) ||
    prose.data.authorship.onBehalfOf !== message.from.onBehalfOf
  )
    return { ok: false, reason: "unsupported-term" };
  return {
    ok: true,
    // The exact signed payload: a content-capable binding renders and compares all of it.
    message: { ...message, content, authorship } as AnyMessage,
    reply: { inReplyTo: message.inReplyTo, text: part.bytes },
  };
}

/**
 * Summarize the signed release and the gate's approval rule for the owner.
 * Every message field comes from the compact JWS payload, never from the unsigned copy.
 * A prose reply's summary carries the exact signed text, so every carriage shows it.
 * Throws when the payload is not a suite message.
 */
export function summarizeGateDecision({ compactJws, approvalRule }: RenderableProposal): string {
  const payload = decodeJws(compactJws).payload;
  // The reference payload can contain content parts outside the suite message type.
  const { content } = signedContent.parse(payload);
  let signed: CheckedRelease;
  if (payload && "authorship" in payload) {
    signed = releasedMessage(payload);
  } else {
    const { content: _content, ...fields } = payload ?? {};
    signed = validateMessage(fields);
  }
  if (!signed.ok) throw new Error("Signed release is not a suite message");
  const { body, to } = signed.message;
  return canonicalJson({
    kind: signed.message.kind,
    ...("operation" in body && { operation: body.operation.id }),
    ...(to && { recipient: to.actor }),
    ...(to?.party !== undefined && to.party !== to.actor && { onBehalfOf: to.party }),
    ...("purpose" in body && body.purpose !== undefined && { purpose: body.purpose }),
    ...(content !== undefined && { contentDigests: content.map(({ digest }) => digest) }),
    ...(signed.reply && { inReplyTo: signed.reply.inReplyTo, text: signed.reply.text }),
    ...(approvalRule === undefined ? {} : { approvalRule }),
  });
}
