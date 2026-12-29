// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2
import type { ActionProposal } from "@jeswr/agent-model";
import { approvalPreview, proposalTermsDigest } from "./executor.js";
import type { AccountRef, OutboxEntry, RenderableProposal, SendBinding } from "./types.js";

export type ProposalRelease =
  | { readonly ok: true; readonly renderable: RenderableProposal; readonly preview: string }
  | { readonly ok: false; readonly reason: string };

export class ProposalRefusedError extends Error {
  constructor(readonly reason: string) {
    super(reason);
    this.name = "ProposalRefusedError";
  }
}

/** Prepare an executor entry without writing to the outbox or requesting approval. */
export function createOutboxProjector(options: {
  readonly bindings: Readonly<Record<string, SendBinding>>;
  /** Trusted outbound account selection, keyed by binding. */
  readonly accounts: Readonly<Record<string, AccountRef>>;
  readonly sign: (proposal: ActionProposal) => Promise<ProposalRelease>;
  /** Pure, trusted summary of the gate release. Use the same function in the executor. */
  readonly summarize: (renderable: RenderableProposal) => string;
  /** Pure draft-to-prose mapping, checked against the binding before signing. */
  readonly prose?: (proposal: ActionProposal) => string | undefined;
}): (proposal: ActionProposal) => Promise<OutboxEntry> {
  const bindings = new Map(Object.entries(options.bindings));
  const accounts = new Map(Object.entries(options.accounts));
  return async (proposal) => {
    const id = proposal.intent.binding;
    const binding = bindings.get(id);
    const account = accounts.get(id);
    // A binding that cannot preview its wire can never be approved: refuse before signing.
    if (binding?.id !== id || !account || typeof binding.send?.preview !== "function")
      throw new ProposalRefusedError("unsupported-binding");

    const text = options.prose?.(proposal);
    if (text !== undefined) {
      if (typeof text !== "string" || /[\uD800-\uDFFF]/u.test(text))
        throw new ProposalRefusedError("malformed");
      let carriesProse: boolean | undefined;
      try {
        carriesProse = binding.send.carriesProse?.(text);
      } catch {
        throw new ProposalRefusedError("malformed");
      }
      if (carriesProse === false) throw new ProposalRefusedError("bounds-exceeded");
    }

    const expected = { proposalId: proposal.id, conversation: proposal.intent.conversation };
    const release = await options.sign(proposal);
    if (!release.ok) throw new ProposalRefusedError(release.reason);
    const { renderable, preview } = release;
    try {
      if (options.summarize(renderable) !== preview) throw new Error("Invalid gate summary");
    } catch {
      throw new ProposalRefusedError("preview-mismatch");
    }
    const wire = await binding.send.render(renderable, binding.carriage, expected);
    let renderedPreview: string;
    try {
      renderedPreview = await approvalPreview(preview, binding, wire, renderable);
    } catch {
      throw new ProposalRefusedError("preview-mismatch");
    }
    const entry = {
      proposal: { ...proposal, renderedPreview, intent: { ...proposal.intent } },
      renderable,
      account,
      wire,
      wireDigest: wire.digest,
    };
    entry.proposal.intent.termsDigest = proposalTermsDigest(entry);
    return entry;
  };
}
